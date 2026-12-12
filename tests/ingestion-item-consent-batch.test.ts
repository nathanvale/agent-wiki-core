import { describe, expect, expectTypeOf, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { batchContract, checkBatch } from "agent-wiki-core/ingestion";
import type {
  BatchFinding,
  BatchV1,
  IngestedItemV1,
  IngestionDeclarations,
} from "agent-wiki-core/ingestion";
import {
  batchJsonSchemaFile,
  generatedBatchJsonSchema,
} from "../scripts/generate-batch-json-schema.ts";
import type { BatchFindingKind } from "../src/ingestion/batch/findings/rules.ts";
import type { ItemConsentV1 } from "../src/ingestion/batch/item-consent/rules.ts";
import { assertIngestionDeclarations } from "../src/ingestion/rules.ts";
import { itemFingerprint } from "../src/shared/item-store/fingerprints.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fictionalEmail,
  fictionalPhone,
  positionsAndKinds,
} from "./support/ingestion.ts";
import { parseJsonRecord } from "./support/json.ts";
import { root } from "./support/wiki.ts";

const committedSchema = parseJsonRecord(
  readFileSync(join(root, batchJsonSchemaFile), "utf8"),
  batchJsonSchemaFile,
);

const consentRequiredDeclarations: IngestionDeclarations = {
  ...exampleDeclarationsOracle,
  kinds: {
    ...exampleDeclarationsOracle.kinds,
    "consented-interaction": { text: false, consent: "required" },
  },
};

function hasKey(value: unknown, key: string): boolean {
  if (Array.isArray(value)) return value.some((item) => hasKey(item, key));
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(
    ([entryKey, entryValue]) => entryKey === key || hasKey(entryValue, key),
  );
}

function consentedItem(
  id: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return chatItem(id, { kind: "consented-interaction", ...extra });
}

describe("item consent contract addition 4 and fingerprint stability", () => {
  test("batchContract is version 1 addition 4 and schema $id carries addition-4", () => {
    expect(batchContract).toEqual({ version: 1, addition: 4 });
    expect(committedSchema["$id"]).toBe(
      "urn:agent-wiki-core:ingestion-batch:version-1:addition-4",
    );
  });

  test("generated and committed batch JSON Schema emit zero readOnly annotations", () => {
    expect(hasKey(generatedBatchJsonSchema(), "readOnly")).toBe(false);
    expect(hasKey(committedSchema, "readOnly")).toBe(false);
  });

  test("types include consent-missing on BatchFindingKind and optional consent on IngestedItemV1", () => {
    expectTypeOf<"consent-missing">().toExtend<BatchFindingKind>();
    expectTypeOf<"consent-missing">().toExtend<BatchFinding["kind"]>();
    expectTypeOf<
      Readonly<NonNullable<IngestedItemV1["consent"]>>
    >().toEqualTypeOf<ItemConsentV1>();
  });

  test("typed BatchV1 literal accepts plain string consent.recorded with zero casts", () => {
    const typedBatch: BatchV1 = {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "typed-consent-1",
          kind: "consented-interaction",
          record: "person_ada_example",
          locator: "chat:typed-consent-1",
          occurred: "2026-11-02T09:00:00Z",
          channel: "direct",
          consent: {
            from: "all-participants",
            recorded: "2026-11-02",
          },
        },
      ],
    };
    const checked = checkBatch(typedBatch, consentRequiredDeclarations);
    expect(checked.ok).toBe(true);
  });

  test("item without consent keeps byte-identical SHA-256 fingerprint to addition 3", () => {
    const checked = checkBatch(
      chatBatch([chatItem("fp-stable-1")]),
      exampleDeclarationsOracle,
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    const item = checked.value.items[0];
    expect(item).toBeDefined();
    if (item === undefined) return;
    expect(itemFingerprint(item)).toBe(
      "790ed8e40c7a5fbf00a8638a91802ebeadf0f482819d882df877b9d118365d63",
    );
  });

  test("adding or changing consent alters itemFingerprint", () => {
    const withoutConsent = checkBatch(
      chatBatch([chatItem("fp-consent-1")]),
      exampleDeclarationsOracle,
    );
    const withConsent = checkBatch(
      chatBatch([
        chatItem("fp-consent-1", {
          consent: { from: "all-participants", recorded: "2026-11-02" },
        }),
      ]),
      exampleDeclarationsOracle,
    );
    const withReference = checkBatch(
      chatBatch([
        chatItem("fp-consent-1", {
          consent: {
            from: "all-participants",
            recorded: "2026-11-02",
            reference: "consent-ref-01",
          },
        }),
      ]),
      exampleDeclarationsOracle,
    );
    expect(withoutConsent).toMatchObject({ ok: true });
    expect(withConsent).toMatchObject({ ok: true });
    expect(withReference).toMatchObject({ ok: true });
    if (!withoutConsent.ok || !withConsent.ok || !withReference.ok) return;
    const first = withoutConsent.value.items[0];
    const second = withConsent.value.items[0];
    const third = withReference.value.items[0];
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("Expected parsed items.");
    }
    const fingerprints = new Set([
      itemFingerprint(first),
      itemFingerprint(second),
      itemFingerprint(third),
    ]);
    expect(fingerprints.size).toBe(3);
  });
});

describe("checkBatch item consent rules", () => {
  test("missing consent on a consent-required kind emits consent-missing at items.0.consent", () => {
    const checked = checkBatch(
      chatBatch([consentedItem("c-missing-1")]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.consent consent-missing",
    ]);
    expect(checked.findings[0]?.id).toBe("c-missing-1");
  });

  test("valid consent without reference passes on a consent-required kind", () => {
    const checked = checkBatch(
      chatBatch([
        consentedItem("c-valid-1", {
          consent: { from: "all-participants", recorded: "2026-11-02" },
        }),
      ]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.value.items[0]?.consent).toEqual({
      from: "all-participants",
      recorded: "2026-11-02",
    });
  });

  test("valid consent with reference passes on a consent-required kind", () => {
    const checked = checkBatch(
      chatBatch([
        consentedItem("c-valid-ref-1", {
          consent: {
            from: "all-participants",
            recorded: "2026-11-02",
            reference: "consent-log/v1.bref01",
          },
        }),
      ]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.value.items[0]?.consent).toEqual({
      from: "all-participants",
      recorded: "2026-11-02",
      reference: "consent-log/v1.bref01",
    });
  });

  test("valid consent on a kind that does not require consent is accepted", () => {
    const checked = checkBatch(
      chatBatch([
        chatItem("c-optional-1", {
          consent: {
            from: "all-participants",
            recorded: "2026-11-02",
            reference: "consent-optional-1",
          },
        }),
      ]),
      exampleDeclarationsOracle,
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.value.items[0]?.consent).toEqual({
      from: "all-participants",
      recorded: "2026-11-02",
      reference: "consent-optional-1",
    });
  });

  test("invalid consent.from emits shape at items.0.consent.from with zero value echoed", () => {
    const secretFrom = "only-one-participant-secret";
    const checked = checkBatch(
      chatBatch([
        consentedItem("c-bad-from", {
          consent: { from: secretFrom, recorded: "2026-11-02" },
        }),
      ]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.consent.from shape",
    ]);
    expect(JSON.stringify(checked)).not.toContain(secretFrom);
  });

  test("malformed calendar date in consent.recorded emits shape at items.0.consent.recorded", () => {
    const checked = checkBatch(
      chatBatch([
        consentedItem("c-bad-date", {
          consent: { from: "all-participants", recorded: "2026-02-30" },
        }),
      ]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.consent.recorded shape",
    ]);
    expect(JSON.stringify(checked)).not.toContain("2026-02-30");
  });

  test("timestamp with zone in consent.recorded emits shape at items.0.consent.recorded", () => {
    const stamped = "2026-11-02T09:00:00Z";
    const checked = checkBatch(
      chatBatch([
        consentedItem("c-zoned-date", {
          consent: { from: "all-participants", recorded: stamped },
        }),
      ]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.consent.recorded shape",
    ]);
    expect(JSON.stringify(checked)).not.toContain(stamped);
  });

  test("unknown key on consent emits unknown-key at items.0.consent with zero key or value echoed", () => {
    const checked = checkBatch(
      chatBatch([
        consentedItem("c-unknown-key", {
          consent: {
            from: "all-participants",
            recorded: "2026-11-02",
            secretExtraKey: "secret-extra-value",
          },
        }),
      ]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.consent unknown-key",
    ]);
    const serialized = JSON.stringify(checked);
    expect(serialized).not.toContain("secretExtraKey");
    expect(serialized).not.toContain("secret-extra-value");
  });

  test("phone number in consent.reference emits contact-value at items.0.consent.reference with zero value echoed", () => {
    const compactPhone = fictionalPhone.replaceAll(" ", "");
    const checked = checkBatch(
      chatBatch([
        consentedItem("c-phone-ref", {
          consent: {
            from: "all-participants",
            recorded: "2026-11-02",
            reference: compactPhone,
          },
        }),
      ]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.consent.reference contact-value",
    ]);
    expect(JSON.stringify(checked)).not.toContain(compactPhone);
  });

  test("email address in consent.reference emits contact-value at items.0.consent.reference with zero value echoed", () => {
    const checked = checkBatch(
      chatBatch([
        consentedItem("c-email-ref", {
          consent: {
            from: "all-participants",
            recorded: "2026-11-02",
            reference: fictionalEmail,
          },
        }),
      ]),
      consentRequiredDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.consent.reference contact-value",
    ]);
    expect(JSON.stringify(checked)).not.toContain(fictionalEmail);
  });

  test("invalid kind consent declaration throws Invalid ingestion declarations without echoing kind name", () => {
    const badDeclarations = {
      ...exampleDeclarationsOracle,
      kinds: {
        "secret-kind-name": { text: false, consent: "optional" },
      },
    };
    let message = "";
    try {
      assertIngestionDeclarations(badDeclarations);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message.startsWith("Invalid ingestion declarations:")).toBe(true);
    expect(message).not.toContain("secret-kind-name");
  });
});
