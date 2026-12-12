import { describe, expect, test } from "bun:test";
import { checkBatch } from "agent-wiki-core/ingestion";
import type { BatchV1 } from "agent-wiki-core/ingestion";
import { batchFingerprint } from "../src/shared/item-store/fingerprints.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fictionalEmail,
  fictionalPhone,
  positionsAndKinds,
} from "./support/ingestion.ts";

const samplePartyKey = `pk1_${"a".repeat(64)}`;
const secondPartyKey = `pk1_${"b".repeat(64)}`;
const priorBatchFingerprintOracle =
  "f96c643f28d6b72a114b51a9f3c9ab88350fc344654dd5a5b3cd727c0857de2f";
const contractSeed = 297_001;

function nextInteger(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1_664_525) + 1_013_904_223) >>> 0;
  return state.value;
}

describe("spec G check 1: batch contract", () => {
  test("accepts valid retractions by record and by party, and valid storeEpoch", () => {
    const batch = chatBatch([chatItem("m-1")], {
      records: ["person_ada_example"],
      parties: [samplePartyKey],
      retractions: [
        { id: "r-1", record: "person_ada_example" },
        { id: "r-2", party: samplePartyKey },
      ],
      storeEpoch: 0,
    });
    const checked = checkBatch(batch, exampleDeclarationsOracle);
    expect(checked.ok).toBe(true);
    if (checked.ok) {
      expect(Number(checked.value.storeEpoch)).toBe(0);
      expect(checked.value.retractions).toEqual([
        { id: "r-1", record: "person_ada_example" },
        { id: "r-2", party: samplePartyKey },
      ]);
    }

    const higherEpoch = checkBatch(
      chatBatch([], {
        retractions: [{ id: "r-3", record: "person_ada_example" }],
        storeEpoch: 42,
      }),
      exampleDeclarationsOracle,
    );
    expect(higherEpoch.ok).toBe(true);
  });

  test("negative control: batch omitting both retractions and storeEpoch produces zero findings", () => {
    const checked = checkBatch(
      chatBatch([chatItem("m-1")]),
      exampleDeclarationsOracle,
    );
    expect(checked.ok).toBe(true);
  });

  test("refuses combined items + retractions above 5,000 at position retractions and accepts exactly 5,000", () => {
    const items = Array.from({ length: 3000 }, (_, index) =>
      chatItem(`item-${String(index)}`),
    );
    const exactRetractions = Array.from({ length: 2000 }, (_, index) => ({
      id: `ret-${String(index)}`,
      record: "person_ada_example",
    }));
    const exact = checkBatch(
      chatBatch(items, { retractions: exactRetractions }),
      exampleDeclarationsOracle,
    );
    expect(exact.ok).toBe(true);

    const overflow = checkBatch(
      chatBatch(items, {
        retractions: [
          ...exactRetractions,
          { id: "ret-2000", record: "person_ada_example" },
        ],
      }),
      exampleDeclarationsOracle,
    );
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) {
      expect(positionsAndKinds(overflow.findings)).toEqual([
        "retractions too-many-items",
      ]);
    }
  });

  test("refuses duplicate ID across items and retractions, and across retractions", () => {
    const across = checkBatch(
      chatBatch([chatItem("shared-id")], {
        retractions: [{ id: "shared-id", record: "person_ada_example" }],
      }),
      exampleDeclarationsOracle,
    );
    expect(across.ok).toBe(false);
    if (!across.ok) {
      expect(positionsAndKinds(across.findings)).toEqual([
        "retractions.0.id duplicate-id",
      ]);
    }

    const within = checkBatch(
      chatBatch([], {
        retractions: [
          { id: "dup-ret", record: "person_ada_example" },
          { id: "dup-ret", record: "person_ada_example" },
        ],
      }),
      exampleDeclarationsOracle,
    );
    expect(within.ok).toBe(false);
    if (!within.ok) {
      expect(positionsAndKinds(within.findings)).toEqual([
        "retractions.1.id duplicate-id",
      ]);
    }
  });

  test("refuses retraction with both record and party, or neither, using item-subject", () => {
    const both = checkBatch(
      chatBatch([], {
        records: ["person_ada_example"],
        parties: [samplePartyKey],
        retractions: [
          { id: "r-both", record: "person_ada_example", party: samplePartyKey },
        ],
      }),
      exampleDeclarationsOracle,
    );
    expect(both.ok).toBe(false);
    if (!both.ok) {
      expect(positionsAndKinds(both.findings)).toEqual([
        "retractions.0 item-subject",
      ]);
    }

    const neither = checkBatch(
      chatBatch([], {
        retractions: [{ id: "r-neither" }],
      }),
      exampleDeclarationsOracle,
    );
    expect(neither.ok).toBe(false);
    if (!neither.ok) {
      expect(positionsAndKinds(neither.findings)).toEqual([
        "retractions.0 item-subject",
      ]);
    }
  });

  test("refuses unknown keys on a retraction object", () => {
    for (const [key, value] of [
      ["locator", "chat:r-1"],
      ["text", "unsent"],
      ["reason", "deleted"],
      ["kind", "interaction"],
      ["occurred", "2026-11-02T09:00:00+11:00"],
    ] as const) {
      const checked = checkBatch(
        chatBatch([], {
          retractions: [
            { id: "r-1", record: "person_ada_example", [key]: value },
          ],
        }),
        exampleDeclarationsOracle,
      );
      expect(checked.ok).toBe(false);
      if (!checked.ok) {
        expect(positionsAndKinds(checked.findings)).toEqual([
          "retractions.0 unknown-key",
        ]);
      }
    }
  });

  test("refuses retraction naming an unlisted record or unlisted party", () => {
    const unlistedRecord = checkBatch(
      chatBatch([], {
        records: ["person_ada_example"],
        retractions: [{ id: "r-1", record: "person_ben_example" }],
      }),
      exampleDeclarationsOracle,
    );
    expect(unlistedRecord.ok).toBe(false);
    if (!unlistedRecord.ok) {
      expect(positionsAndKinds(unlistedRecord.findings)).toEqual([
        "retractions.0.record record-not-listed",
      ]);
    }

    const unlistedParty = checkBatch(
      chatBatch([], {
        records: ["person_ada_example"],
        parties: [samplePartyKey],
        retractions: [{ id: "r-2", party: secondPartyKey }],
      }),
      exampleDeclarationsOracle,
    );
    expect(unlistedParty.ok).toBe(false);
    if (!unlistedParty.ok) {
      expect(positionsAndKinds(unlistedParty.findings)).toEqual([
        "retractions.0.party party-not-listed",
      ]);
    }
  });

  test("refuses negative, non-integer, and non-numeric storeEpoch", () => {
    for (const badEpoch of [-1, 1.5, "0", Number.MAX_SAFE_INTEGER + 1]) {
      const checked = checkBatch(
        chatBatch([], { storeEpoch: badEpoch }),
        exampleDeclarationsOracle,
      );
      expect(checked.ok).toBe(false);
      if (!checked.ok) {
        expect(positionsAndKinds(checked.findings)).toEqual([
          "storeEpoch shape",
        ]);
      }
    }
  });

  test("refuses contact value in retraction id with zero echoed value", () => {
    const unspacedPhone = fictionalPhone.replaceAll(" ", "");
    for (const secret of [unspacedPhone, fictionalEmail]) {
      const checked = checkBatch(
        chatBatch([], {
          retractions: [{ id: secret, record: "person_ada_example" }],
        }),
        exampleDeclarationsOracle,
      );
      expect(checked.ok).toBe(false);
      if (!checked.ok) {
        expect(positionsAndKinds(checked.findings)).toEqual([
          "retractions.0.id contact-value",
        ]);
        expect(JSON.stringify(checked)).not.toContain(secret);
      }
    }
  });

  test("batchFingerprint preserves exact prior hash when both omitted, hashes explicit retractions: [] or storeEpoch: 0, and is order-independent on retractions", () => {
    const baseChecked = checkBatch(
      chatBatch([chatItem("m-1")]),
      exampleDeclarationsOracle,
    );
    expect(baseChecked.ok).toBe(true);
    if (!baseChecked.ok) return;
    const baseHash = batchFingerprint(baseChecked.value);
    expect(baseHash).toBe(priorBatchFingerprintOracle);

    const emptyRetractions = checkBatch(
      chatBatch([chatItem("m-1")], { retractions: [] }),
      exampleDeclarationsOracle,
    );
    expect(emptyRetractions.ok).toBe(true);
    if (!emptyRetractions.ok) return;
    const emptyRetractionsHash = batchFingerprint(emptyRetractions.value);

    const zeroEpoch = checkBatch(
      chatBatch([chatItem("m-1")], { storeEpoch: 0 }),
      exampleDeclarationsOracle,
    );
    expect(zeroEpoch.ok).toBe(true);
    if (!zeroEpoch.ok) return;
    const zeroEpochHash = batchFingerprint(zeroEpoch.value);
    expect(new Set([baseHash, emptyRetractionsHash, zeroEpochHash]).size).toBe(
      3,
    );

    const orderedA = checkBatch(
      chatBatch([], {
        records: ["person_ada_example"],
        parties: [samplePartyKey],
        retractions: [
          { id: "r-a", record: "person_ada_example" },
          { id: "r-b", party: samplePartyKey },
        ],
        storeEpoch: 3,
      }),
      exampleDeclarationsOracle,
    );
    const orderedB = checkBatch(
      chatBatch([], {
        records: ["person_ada_example"],
        parties: [samplePartyKey],
        retractions: [
          { id: "r-b", party: samplePartyKey },
          { id: "r-a", record: "person_ada_example" },
        ],
        storeEpoch: 3,
      }),
      exampleDeclarationsOracle,
    );
    expect(orderedA).toMatchObject({ ok: true });
    expect(orderedB).toMatchObject({ ok: true });
    if (!orderedA.ok || !orderedB.ok) return;
    const hashA = batchFingerprint(orderedA.value satisfies BatchV1);
    const hashB = batchFingerprint(orderedB.value satisfies BatchV1);
    expect(hashA).toBe(hashB);
  });

  test(`generated retraction and storeEpoch contract class (seed ${String(contractSeed)}): valid generated batches pass and single-fault mutations fail at expected positions`, () => {
    const rng = { value: contractSeed };
    for (let trial = 0; trial < 20; trial += 1) {
      const epoch = nextInteger(rng) % 500;
      const itemCount = nextInteger(rng) % 4;
      const retractionCount = 1 + (nextInteger(rng) % 4);
      const items = Array.from({ length: itemCount }, (_, index) =>
        chatItem(`gen-item-${String(trial)}-${String(index)}`),
      );
      const retractions = Array.from({ length: retractionCount }, (_, index) =>
        index % 2 === 0
          ? {
              id: `gen-ret-${String(trial)}-${String(index)}`,
              record: "person_ada_example",
            }
          : {
              id: `gen-ret-${String(trial)}-${String(index)}`,
              party: samplePartyKey,
            },
      );
      const validBatch = chatBatch(items, {
        records: ["person_ada_example"],
        parties: [samplePartyKey],
        retractions,
        storeEpoch: epoch,
      });
      expect(checkBatch(validBatch, exampleDeclarationsOracle).ok).toBe(true);

      const negativeEpoch = checkBatch(
        { ...validBatch, storeEpoch: -(1 + (nextInteger(rng) % 50)) },
        exampleDeclarationsOracle,
      );
      expect(negativeEpoch.ok).toBe(false);
      if (!negativeEpoch.ok) {
        expect(positionsAndKinds(negativeEpoch.findings)).toEqual([
          "storeEpoch shape",
        ]);
      }

      const duplicateRetraction = checkBatch(
        {
          ...validBatch,
          retractions: [
            ...retractions,
            {
              id: retractions[0]?.id ?? "gen-ret",
              record: "person_ada_example",
            },
          ],
        },
        exampleDeclarationsOracle,
      );
      expect(duplicateRetraction.ok).toBe(false);
      if (!duplicateRetraction.ok) {
        expect(positionsAndKinds(duplicateRetraction.findings)).toEqual([
          `retractions.${String(retractionCount)}.id duplicate-id`,
        ]);
      }
    }
  });
});
