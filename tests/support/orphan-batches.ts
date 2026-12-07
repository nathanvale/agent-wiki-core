import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import type { fixtureWiki } from "../fixtures/consumer.ts";
import type { ObservedFinding } from "./family-wiki.ts";
import { compareCodeUnits } from "./files.ts";
import { chatBatch, chatItem } from "./ingestion.ts";
import {
  parseProcessEnvelope,
  personNote,
  pushArguments,
} from "./ingestion-wiki.ts";
import type { runFixtureProcess } from "./ingestion-wiki.ts";
import { readObject, readString } from "./json.ts";

type BulkRecordEntry = {
  readonly recordId: string;
  readonly relativePath: string;
  readonly title: string;
};

export const primaryBulkRecords: readonly [
  BulkRecordEntry,
  BulkRecordEntry,
  BulkRecordEntry,
] = [
  {
    recordId: "person_ada_example",
    relativePath: "wiki/people/ada-example.md",
    title: "Ada Example",
  },
  {
    recordId: "person_ben_example",
    relativePath: "wiki/people/ben-example.md",
    title: "Ben Example",
  },
  {
    recordId: "person_cara_example",
    relativePath: "wiki/people/cara-example.md",
    title: "Cara Example",
  },
];

const ruleMarkerNotePath = "wiki/people/rule-marker-example.md";

export const expectedFixtureRuleFinding: ObservedFinding = {
  path: ruleMarkerNotePath,
  check: "wiki-rule",
  kind: "fixture-note-rule",
  detail: "Marker found in family=person baseTag=example-wiki.",
};

function ruleMarkerPersonNote(): string {
  return `${personNote("person_rule_marker_example", "Rule Marker Example")}\nWIKI_RULE_MARKER\n`;
}

export function notesForBulkRecords(
  records: readonly BulkRecordEntry[],
  options: { readonly includeRuleMarkerNote?: boolean } = {},
): Record<string, string> {
  const notes: Record<string, string> = {};
  for (const entry of records) {
    notes[entry.relativePath] = personNote(entry.recordId, entry.title);
  }
  if (options.includeRuleMarkerNote === true) {
    notes[ruleMarkerNotePath] = ruleMarkerPersonNote();
  }
  return notes;
}

type SeededRandom = () => number;

function mulberry32(seed: number): SeededRandom {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function nextInteger(
  random: SeededRandom,
  minimum: number,
  maximum: number,
): number {
  return minimum + Math.floor(random() * (maximum - minimum + 1));
}

function isoInstant(milliseconds: number): string {
  return new Date(milliseconds).toISOString().replace(".000Z", "Z");
}

type GeneratedBulkBatches = {
  readonly batches: readonly Readonly<Record<string, unknown>>[];
  readonly countsByRecord: ReadonlyMap<string, number>;
  readonly itemIdsByRecord: ReadonlyMap<string, readonly string[]>;
  readonly totalItems: number;
  readonly sampleTexts: readonly string[];
  readonly sampleLocators: readonly string[];
};

const dayMilliseconds = 24 * 60 * 60 * 1000;
const defaultStartMilliseconds = Date.UTC(2026, 7, 1, 0, 0, 0);
const defaultDaySpan = 92;
const defaultBatchCount = 6;

type GeneratedItemOutcome = {
  readonly item: Readonly<Record<string, unknown>>;
  readonly recordId: string;
  readonly id: string;
  readonly locator: string;
  readonly text: string | null;
};

function buildGeneratedItem(input: {
  readonly random: SeededRandom;
  readonly seed: number;
  readonly recordIds: readonly string[];
  readonly itemIdPrefix: string;
  readonly sequence: number;
  readonly day: number;
}): GeneratedItemOutcome {
  const recordIndex =
    input.sequence <= input.recordIds.length
      ? input.sequence - 1
      : nextInteger(input.random, 0, input.recordIds.length - 1);
  const recordId = input.recordIds[recordIndex] ?? input.recordIds[0] ?? "";
  const id = `${input.itemIdPrefix}-${String(input.sequence).padStart(4, "0")}`;
  const locator = `chat:${id}`;
  const offsetMinutes = nextInteger(input.random, 1, 23 * 60 + 50);
  const occurredMs =
    defaultStartMilliseconds +
    input.day * dayMilliseconds +
    offsetMinutes * 60 * 1000;
  const channel = input.random() < 0.7 ? "direct" : "group";
  const isOwnWords = input.random() < 0.35;

  if (!isOwnWords) {
    return {
      item: chatItem(id, {
        kind: "interaction",
        record: recordId,
        locator,
        occurred: isoInstant(occurredMs),
        channel,
      }),
      recordId,
      id,
      locator,
      text: null,
    };
  }

  const text = `fictional-bulk-note-${String(input.seed)}-${String(input.sequence)}`;
  return {
    item: chatItem(id, {
      kind: "own-words",
      record: recordId,
      locator,
      occurred: isoInstant(occurredMs),
      channel,
      text,
    }),
    recordId,
    id,
    locator,
    text,
  };
}

type GenerationLedger = {
  readonly counts: Map<string, number>;
  readonly itemIds: Map<string, string[]>;
  readonly sampleTexts: string[];
  readonly sampleLocators: string[];
  sequence: number;
};

function recordGeneratedItem(
  ledger: GenerationLedger,
  outcome: GeneratedItemOutcome,
): void {
  ledger.counts.set(
    outcome.recordId,
    (ledger.counts.get(outcome.recordId) ?? 0) + 1,
  );
  ledger.itemIds.get(outcome.recordId)?.push(outcome.id);
  if (outcome.text !== null && ledger.sampleTexts.length < 6) {
    ledger.sampleTexts.push(outcome.text);
  }
  if (ledger.sampleLocators.length < 6) {
    ledger.sampleLocators.push(outcome.locator);
  }
}

function buildBatchForSpan(input: {
  readonly random: SeededRandom;
  readonly seed: number;
  readonly recordIds: readonly string[];
  readonly itemIdPrefix: string;
  readonly startDay: number;
  readonly endDay: number;
  readonly ledger: GenerationLedger;
}): Readonly<Record<string, unknown>> {
  const items: Readonly<Record<string, unknown>>[] = [];
  for (let day = input.startDay; day < input.endDay; day += 1) {
    const itemsOnDay = nextInteger(input.random, 1, 3);
    for (let slot = 0; slot < itemsOnDay; slot += 1) {
      input.ledger.sequence += 1;
      const outcome = buildGeneratedItem({
        random: input.random,
        seed: input.seed,
        recordIds: input.recordIds,
        itemIdPrefix: input.itemIdPrefix,
        sequence: input.ledger.sequence,
        day,
      });
      items.push(outcome.item);
      recordGeneratedItem(input.ledger, outcome);
    }
  }

  return chatBatch(items, {
    window: {
      from: isoInstant(
        defaultStartMilliseconds + input.startDay * dayMilliseconds,
      ),
      through: isoInstant(
        defaultStartMilliseconds + input.endDay * dayMilliseconds,
      ),
    },
    records: input.recordIds,
  });
}

export function generateThreeMonthBatches(options: {
  readonly seed: number;
  readonly records: readonly BulkRecordEntry[];
  readonly batchCount?: number;
  readonly daySpan?: number;
  readonly itemIdPrefix?: string;
}): GeneratedBulkBatches {
  const random = mulberry32(options.seed);
  const batchCount = options.batchCount ?? defaultBatchCount;
  const daySpan = options.daySpan ?? defaultDaySpan;
  const itemIdPrefix = options.itemIdPrefix ?? "msg";
  const recordIds = options.records.map((entry) => entry.recordId);

  const ledger: GenerationLedger = {
    counts: new Map(recordIds.map((recordId) => [recordId, 0])),
    itemIds: new Map(recordIds.map((recordId) => [recordId, []])),
    sampleTexts: [],
    sampleLocators: [],
    sequence: 0,
  };

  const batches: Readonly<Record<string, unknown>>[] = [];
  for (let batchIndex = 0; batchIndex < batchCount; batchIndex += 1) {
    const startDay = Math.floor((batchIndex * daySpan) / batchCount);
    const endDay = Math.floor(((batchIndex + 1) * daySpan) / batchCount);
    batches.push(
      buildBatchForSpan({
        random,
        seed: options.seed,
        recordIds,
        itemIdPrefix,
        startDay,
        endDay,
        ledger,
      }),
    );
  }

  return {
    batches,
    countsByRecord: ledger.counts,
    itemIdsByRecord: ledger.itemIds,
    totalItems: ledger.sequence,
    sampleTexts: ledger.sampleTexts,
    sampleLocators: ledger.sampleLocators,
  };
}

type MountedFixture = ReturnType<typeof fixtureWiki>;

export async function pushGeneratedBatches(
  mounted: MountedFixture,
  wikiRoot: string,
  batches: readonly Readonly<Record<string, unknown>>[],
): Promise<void> {
  for (const batch of batches) {
    const outcome = await mounted.inProcess(pushArguments(wikiRoot, batch));
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind === "envelope") {
      expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    }
  }
}

function parseObservedFindings(raw: unknown): readonly ObservedFinding[] {
  expect(Array.isArray(raw)).toBe(true);
  if (!Array.isArray(raw)) return [];
  return raw.map((entry, index) =>
    readObject(entry, `findings[${String(index)}]`, (record, path) => ({
      path: readString(record["path"], `${path}.path`),
      check: readString(record["check"], `${path}.check`),
      kind: readString(record["kind"], `${path}.kind`),
      detail: readString(record["detail"], `${path}.detail`),
    })),
  );
}

export function findingsFromInProcessCheck(
  outcome: Awaited<ReturnType<MountedFixture["inProcess"]>>,
): readonly ObservedFinding[] {
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") return [];
  expect(outcome.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  const data = outcome.envelope.result.data;
  expect(typeof data === "object" && data !== null).toBe(true);
  if (typeof data !== "object" || data === null) return [];
  return parseObservedFindings(Reflect.get(data, "findings"));
}

export function findingsFromProcessCheck(
  run: ReturnType<typeof runFixtureProcess>,
): readonly ObservedFinding[] {
  expect(run.exitCode).toBe(0);
  const envelope = parseProcessEnvelope(run);
  const result = envelope["result"];
  expect(typeof result === "object" && result !== null).toBe(true);
  if (typeof result !== "object" || result === null) return [];
  expect(Reflect.get(result, "causeCode")).toBe("SUCCESS_UNCHANGED");
  const data: unknown = Reflect.get(result, "data");
  expect(typeof data === "object" && data !== null).toBe(true);
  if (typeof data !== "object" || data === null) return [];
  return parseObservedFindings(Reflect.get(data, "findings"));
}

function expectedOrphanFinding(
  recordId: string,
  itemCount: number,
): ObservedFinding {
  const itemNoun = itemCount === 1 ? "item" : "items";
  return {
    path: "wiki/",
    check: "item-store",
    kind: "orphaned-items",
    detail: `Record "${recordId}" has ${String(itemCount)} orphaned ${itemNoun} and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record's items with ingestion-batch push --erase.`,
  };
}

export function expectedOrphanFindingsFor(
  recordIds: readonly string[],
  countsByRecord: ReadonlyMap<string, number>,
): ObservedFinding[] {
  return [...recordIds]
    .sort(compareCodeUnits)
    .map((recordId) =>
      expectedOrphanFinding(recordId, countsByRecord.get(recordId) ?? 0),
    );
}

export function assertRefilingOnlyRepair(finding: ObservedFinding): void {
  expect(finding.detail).toContain(
    "Repair: file a note with that record ID again, or erase the record's items with ingestion-batch push --erase.",
  );
  const lowerDetail = finding.detail.toLowerCase();
  expect(lowerDetail).not.toContain("accept");
}

export function readStoreBytes(storePath: string): Uint8Array {
  return new Uint8Array(readFileSync(storePath));
}

export function assertStoreBytesUnchanged(
  storePath: string,
  before: Uint8Array,
): void {
  expect(readStoreBytes(storePath)).toEqual(before);
}
