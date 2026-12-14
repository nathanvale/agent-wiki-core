import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkBatch, originKey } from "agent-wiki-core/ingestion";
import type { BatchV1, IngestionDeclarations } from "agent-wiki-core/ingestion";
import { batchJsonSchemaFile } from "../scripts/generate-batch-json-schema.ts";
import { assertIngestionDeclarations } from "../src/ingestion/rules.ts";
import { itemFingerprint } from "../src/shared/item-store/fingerprints.ts";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  positionsAndKinds,
  schemaNarrowings,
} from "./support/ingestion.ts";
import { parseJsonRecord } from "./support/json.ts";
import { root } from "./support/wiki.ts";

const committedSchemaText = readFileSync(
  join(root, batchJsonSchemaFile),
  "utf8",
);
const committedSchema = parseJsonRecord(
  committedSchemaText,
  batchJsonSchemaFile,
);

const secret32 = new Uint8Array(32).fill(0x5a);
const samplePartyKey = `pk1_${"b".repeat(64)}`;

const undatedDeclarations: IngestionDeclarations = {
  ...exampleDeclarationsOracle,
  sources: {
    ...exampleDeclarationsOracle.sources,
    reminders: { channels: [] },
  },
  kinds: {
    ...exampleDeclarationsOracle.kinds,
    followup: { text: false, undated: true },
  },
};

function remindersBatch(
  items: readonly Readonly<Record<string, unknown>>[],
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    version: 1,
    source: "reminders",
    window: {
      from: "2026-11-01T00:00:00Z",
      through: "2026-11-08T00:00:00Z",
    },
    records: ["person_ada_example"],
    items,
    ...overrides,
  };
}

function undatedFollowupItem(
  id: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    id,
    kind: "followup",
    record: "person_ada_example",
    locator: `reminders:${id}`,
    ...overrides,
  };
}

function cloneSchema(): Record<string, unknown> {
  return parseJsonRecord(committedSchemaText, batchJsonSchemaFile);
}

function objectAt(value: unknown, keys: readonly (string | number)[]): object {
  let current: unknown = value;
  for (const key of keys) {
    if (typeof current !== "object" || current === null) break;
    current = Reflect.get(current, key);
  }
  if (typeof current !== "object" || current === null) {
    throw new Error(`Expected object at ${keys.join(".")}.`);
  }
  return current;
}

describe("S1: Addition 5 checkBatch rules, valid state batches, and single-condition refusals", () => {
  test("accepts valid undated, future-due, overdue-completed, timestamp-less completion, createdAt, and originKey items", () => {
    const keyOutcome = originKey({
      origin: "HTTPS://Example.ORG/item/42",
      secret: secret32,
    });
    expect(keyOutcome.ok).toBe(true);
    if (!keyOutcome.ok) return;

    const batch: BatchV1 = {
      version: 1,
      source: "reminders",
      window: {
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
      records: ["person_ada_example"],
      items: [
        {
          id: "f-future-due-day",
          kind: "followup",
          record: "person_ada_example",
          locator: "reminders:f-future-due-day",
          createdAt: "2026-10-20T09:00:00Z",
          due: { kind: "day", day: "2027-01-15" },
          completion: { kind: "open" },
          originKey: keyOutcome.key,
        },
        {
          id: "f-overdue-completed",
          kind: "followup",
          record: "person_ada_example",
          locator: "reminders:f-overdue-completed",
          due: { kind: "instant", at: "2026-10-01T08:30:00+11:00" },
          completion: { kind: "completed", at: "2026-11-05T14:00:00Z" },
        },
        {
          id: "f-completed-no-timestamp",
          kind: "followup",
          record: "person_ada_example",
          locator: "reminders:f-completed-no-timestamp",
          completion: { kind: "completed" },
        },
        {
          id: "f-dated-on-undated-kind",
          kind: "followup",
          record: "person_ada_example",
          locator: "reminders:f-dated-on-undated-kind",
          occurred: "2026-11-03T10:00:00Z",
        },
      ],
    };
    const checked = checkBatch(batch, undatedDeclarations);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.value.items.length).toBe(4);
    expect(checked.value.items[0]?.occurred).toBeUndefined();
    expect(checked.value.items[0]?.originKey).toBe(keyOutcome.key);
  });

  test("single-condition refusal: omitting occurred on a dated kind emits instant at items.0.occurred", () => {
    const datedWithoutOccurred = chatItem("missing-occurred");
    const { occurred: omitted, ...withoutOccurred } = datedWithoutOccurred;
    void omitted;
    const checked = checkBatch(
      chatBatch([withoutOccurred]),
      exampleDeclarationsOracle,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.occurred instant",
    ]);
    expect(checked.findings[0]?.id).toBe("missing-occurred");
  });

  test("single-condition refusal: omitting occurred on an undated kind with valid listed party emits undated-party", () => {
    const checked = checkBatch(
      remindersBatch(
        [
          {
            id: "undated-party-1",
            kind: "followup",
            party: samplePartyKey,
            locator: "reminders:undated-party-1",
          },
        ],
        { records: [], parties: [samplePartyKey] },
      ),
      undatedDeclarations,
    );
    expect(checked.ok).toBe(false);
    if (checked.ok) return;
    expect(positionsAndKinds(checked.findings)).toEqual([
      "items.0.occurred undated-party",
    ]);
    expect(checked.findings[0]?.id).toBe("undated-party-1");
  });

  test("malformed createdAt, due.at, due.day, completion.at emit instant; unknown keys and bad originKey emit unknown-key and shape", () => {
    const cases: readonly [
      string,
      Readonly<Record<string, unknown>>,
      readonly string[],
    ][] = [
      [
        "bad createdAt",
        undatedFollowupItem("bad-created", { createdAt: "2026-11-02" }),
        ["items.0.createdAt instant"],
      ],
      [
        "bad due.at",
        undatedFollowupItem("bad-due-at", {
          due: { kind: "instant", at: "not-an-instant" },
        }),
        ["items.0.due.at instant"],
      ],
      [
        "bad completion.at",
        undatedFollowupItem("bad-comp-at", {
          completion: { kind: "completed", at: "2026-11-02" },
        }),
        ["items.0.completion.at instant"],
      ],
      [
        "bad due.day",
        undatedFollowupItem("bad-due-day", {
          due: { kind: "day", day: "2026-02-30" },
        }),
        ["items.0.due.day instant"],
      ],
      [
        "extra key on completion open",
        undatedFollowupItem("open-with-at", {
          completion: { kind: "open", at: "2026-11-02T09:00:00Z" },
        }),
        ["items.0.completion unknown-key"],
      ],
      [
        "bad originKey",
        undatedFollowupItem("bad-origin-key", {
          originKey: "https://example.org/raw-url",
        }),
        ["items.0.originKey shape"],
      ],
      [
        "occurred outside window on undated kind when occurred is provided",
        undatedFollowupItem("dated-outside", {
          occurred: "2026-11-09T00:00:00Z",
        }),
        ["items.0.occurred outside-window"],
      ],
    ];
    for (const [label, item, expected] of cases) {
      const checked = checkBatch(remindersBatch([item]), undatedDeclarations);
      expect([
        label,
        checked.ok ? [] : positionsAndKinds(checked.findings),
      ]).toEqual([label, [...expected]]);
    }
  });

  test("invalid kind undated declaration throws Invalid ingestion declarations without echoing kind name", () => {
    const badDeclarations = {
      ...exampleDeclarationsOracle,
      kinds: {
        "secret-undated-kind": { text: false, undated: false },
      },
    };
    let message = "";
    try {
      assertIngestionDeclarations(badDeclarations);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message.startsWith("Invalid ingestion declarations:")).toBe(true);
    expect(message).not.toContain("secret-undated-kind");
  });

  test("Addition 0..4 item keeps exact SHA-256 fingerprint and state fields alter itemFingerprint", () => {
    const baseline = checkBatch(
      chatBatch([chatItem("fp-stable-1")]),
      exampleDeclarationsOracle,
    );
    expect(baseline.ok).toBe(true);
    if (!baseline.ok) return;
    const baseItem = baseline.value.items[0];
    if (baseItem === undefined) throw new Error("Expected base item.");
    expect(itemFingerprint(baseItem)).toBe(
      "790ed8e40c7a5fbf00a8638a91802ebeadf0f482819d882df877b9d118365d63",
    );

    const open = checkBatch(
      remindersBatch([
        undatedFollowupItem("fp-state", {
          due: { kind: "day", day: "2026-11-10" },
          completion: { kind: "open" },
        }),
      ]),
      undatedDeclarations,
    );
    const snoozed = checkBatch(
      remindersBatch([
        undatedFollowupItem("fp-state", {
          due: { kind: "day", day: "2026-12-01" },
          completion: { kind: "open" },
        }),
      ]),
      undatedDeclarations,
    );
    const done = checkBatch(
      remindersBatch([
        undatedFollowupItem("fp-state", {
          due: { kind: "day", day: "2026-12-01" },
          completion: { kind: "completed" },
        }),
      ]),
      undatedDeclarations,
    );
    if (!open.ok || !snoozed.ok || !done.ok) {
      throw new Error("Expected valid state batches.");
    }
    const [a, b, c] = [
      open.value.items[0],
      snoozed.value.items[0],
      done.value.items[0],
    ];
    if (a === undefined || b === undefined || c === undefined) {
      throw new Error("Expected state items.");
    }
    expect(
      new Set([itemFingerprint(a), itemFingerprint(b), itemFingerprint(c)])
        .size,
    ).toBe(3);
  });

  test("planted schemaNarrowings check catches narrowings inside due and completion oneOf branches", () => {
    const narrowedDueDay = cloneSchema();
    Reflect.set(
      objectAt(narrowedDueDay, [
        "properties",
        "items",
        "items",
        "properties",
        "due",
        "oneOf",
        0,
        "properties",
        "day",
      ]),
      "pattern",
      "^2026-11-01$",
    );
    expect(schemaNarrowings(committedSchema, narrowedDueDay)).toEqual([
      "$.items[].due.oneOf[day].day: pattern narrowed",
    ]);

    const narrowedCompletion = cloneSchema();
    Reflect.set(
      objectAt(narrowedCompletion, [
        "properties",
        "items",
        "items",
        "properties",
        "completion",
        "oneOf",
        1,
      ]),
      "required",
      ["kind", "at"],
    );
    expect(schemaNarrowings(committedSchema, narrowedCompletion)).toEqual([
      "$.items[].completion.oneOf[completed]: requires at",
    ]);

    const droppedDueBranch = cloneSchema();
    const dueNode = objectAt(droppedDueBranch, [
      "properties",
      "items",
      "items",
      "properties",
      "due",
    ]);
    const originalBranches: unknown = Reflect.get(dueNode, "oneOf");
    if (!Array.isArray(originalBranches)) throw new Error("Expected oneOf.");
    const firstBranch: unknown = originalBranches[0];
    Reflect.set(dueNode, "oneOf", [firstBranch]);
    expect(schemaNarrowings(committedSchema, droppedDueBranch)).toEqual([
      "$.items[].due.oneOf[instant]: removed",
    ]);
  });
});
