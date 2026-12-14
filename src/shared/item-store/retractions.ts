import type { Database } from "bun:sqlite";
import {
  batchStoreEpoch,
  parseStoreEpoch,
} from "../../ingestion/batch/retractions/rules.ts";
import type {
  BatchFinding,
  BatchV1,
  StoreEpoch,
} from "../../ingestion/batch/rules.ts";
import { ItemStoreEpochStale, refuseStoreLayout } from "./refusals.ts";
import {
  equalItemSubjects,
  itemKeyOf,
  requireItemSubject,
  requireStoredItemSubject,
} from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";
import { readStoreValue } from "./store-format.ts";

export type StoredRetraction = {
  readonly source: string;
  readonly id: string;
  readonly subject: ItemSubject;
  readonly operationId: string;
  readonly arrival: number;
  readonly arrivedAt: string;
};

export type ItemEligibleState = "eligible" | "retracted";

type LocatorEligibleState = ItemEligibleState | "not-held";

export type RetractionCounts = {
  readonly retracted: number;
  readonly retractionsUnchanged: number;
};

type RetractionRow = {
  readonly source: string;
  readonly id: string;
  readonly record: string | null;
  readonly party: string | null;
  readonly operation_id: string;
  readonly arrival: number;
  readonly arrived_at: string;
};

type SubjectRow = {
  readonly record: string | null;
  readonly party: string | null;
};

const nonNegativeIntegerPattern = /^(?:0|[1-9][0-9]*)$/;

function parseNonNegativeMetaInteger(
  database: Database,
  key: "highest_arrival" | "store_epoch",
): number {
  const raw = readStoreValue(database, key);
  if (raw === null || !nonNegativeIntegerPattern.test(raw)) {
    refuseStoreLayout(`the store meta key "${key}" is missing or invalid`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    refuseStoreLayout(`the store meta key "${key}" is missing or invalid`);
  }
  return parsed;
}

function highestStoredArrivalIn(itemStore: Database): number {
  const row = itemStore
    .query<{ floor_arrival: number }, []>(
      "SELECT MAX(max_arrival) AS floor_arrival FROM (SELECT COALESCE(MAX(arrival), 0) AS max_arrival FROM revisions UNION ALL SELECT COALESCE(MAX(arrival), 0) AS max_arrival FROM retractions)",
    )
    .get();
  return row?.floor_arrival ?? 0;
}

export function readHighestArrival(
  itemStore: Database,
  formatVersion: number,
): number {
  if (formatVersion < 6) {
    return (
      itemStore
        .query<{ read_through: number }, []>(
          "SELECT COALESCE(MAX(arrival), 0) AS read_through FROM revisions",
        )
        .get()?.read_through ?? 0
    );
  }
  const parsed = parseNonNegativeMetaInteger(itemStore, "highest_arrival");
  if (parsed < highestStoredArrivalIn(itemStore)) {
    refuseStoreLayout(
      'the store meta key "highest_arrival" is lower than stored arrivals',
    );
  }
  return parsed;
}

export function allocateArrival(itemStore: Database): number {
  const current = readHighestArrival(itemStore, 6);
  if (current >= Number.MAX_SAFE_INTEGER) {
    refuseStoreLayout(
      'the store meta key "highest_arrival" cannot advance past the safe integer limit',
    );
  }
  const next = current + 1;
  itemStore
    .query("UPDATE meta SET value = ? WHERE key = 'highest_arrival'")
    .run(String(next));
  return next;
}

export function countNewRetractionsIn(
  itemStore: Database,
  batch: BatchV1,
  formatVersion: number,
): number {
  const retractions = batch.retractions;
  if (retractions === undefined || retractions.length === 0) return 0;
  if (formatVersion < 6) return retractions.length;
  const existingQuery = itemStore.query<{ id: string }, [string, string]>(
    "SELECT id FROM retractions WHERE source = ? AND id = ?",
  );
  let count = 0;
  for (const entry of retractions) {
    if (existingQuery.get(batch.source, entry.id) === null) count += 1;
  }
  return count;
}

export function assertHighestArrivalLimit(
  itemStore: Database,
  formatVersion: number,
  neededArrivals: number,
): void {
  if (formatVersion < 6) return;
  const current = readHighestArrival(itemStore, formatVersion);
  if (
    neededArrivals > 0 &&
    current > Number.MAX_SAFE_INTEGER - neededArrivals
  ) {
    refuseStoreLayout(
      'the store meta key "highest_arrival" cannot advance past the safe integer limit',
    );
  }
}

export function readStoreEpoch(
  itemStore: Database,
  formatVersion: number,
): StoreEpoch {
  const raw =
    formatVersion < 6
      ? 0
      : parseNonNegativeMetaInteger(itemStore, "store_epoch");
  const epoch = parseStoreEpoch(raw);
  if (epoch === null) {
    refuseStoreLayout('the store meta key "store_epoch" is missing or invalid');
  }
  return epoch;
}

export function assertMatchingStoreEpoch(
  itemStore: Database,
  formatVersion: number,
  batch: BatchV1,
): StoreEpoch {
  const current = readStoreEpoch(itemStore, formatVersion);
  if (batchStoreEpoch(batch) !== current) {
    throw new ItemStoreEpochStale(current);
  }
  return current;
}

export function retractionsIn(
  itemStore: Database,
  formatVersion: number,
): readonly StoredRetraction[] {
  if (formatVersion < 6) return [];
  return itemStore
    .query<RetractionRow, []>(
      "SELECT source, id, record, party, operation_id, arrival, arrived_at FROM retractions ORDER BY arrival",
    )
    .all()
    .map((row) => ({
      source: row.source,
      id: row.id,
      subject: requireStoredItemSubject(row.record, row.party, "retractions"),
      operationId: row.operation_id,
      arrival: row.arrival,
      arrivedAt: row.arrived_at,
    }));
}

export function retractionKeysOf(
  retractions: readonly StoredRetraction[],
): ReadonlySet<string> {
  return new Set(retractions.map((row) => itemKeyOf(row.source, row.id)));
}

export function itemEligibleStateOf(
  source: string,
  id: string,
  retractionKeys: ReadonlySet<string>,
): ItemEligibleState {
  return retractionKeys.has(itemKeyOf(source, id)) ? "retracted" : "eligible";
}

export function recordLocatorStatesOf(
  items: readonly {
    readonly record: string;
    readonly locator: string;
    readonly eligibility: ItemEligibleState;
  }[],
  recordId: string,
): ReadonlyMap<string, ItemEligibleState> {
  const states = new Map<string, ItemEligibleState>();
  for (const item of items) {
    if (item.record !== recordId) continue;
    if (states.get(item.locator) === "eligible") continue;
    states.set(item.locator, item.eligibility);
  }
  return states;
}

export function locatorEligibleStateOf(
  states: ReadonlyMap<string, ItemEligibleState>,
  locator: string,
): LocatorEligibleState {
  return states.get(locator) ?? "not-held";
}

function storedItemSubjectOf(
  database: Database,
  formatVersion: number,
  source: string,
  id: string,
): ItemSubject | null {
  if (formatVersion < 1) return null;
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  const row = database
    .query<SubjectRow, [string, string]>(
      `SELECT ${subjectColumns} FROM revisions WHERE source = ? AND id = ? ORDER BY arrival DESC LIMIT 1`,
    )
    .get(source, id);
  return row === null
    ? null
    : requireStoredItemSubject(row.record, row.party, "revisions");
}

function storedRetractionSubjectOf(
  database: Database,
  formatVersion: number,
  source: string,
  id: string,
): ItemSubject | null {
  if (formatVersion < 6) return null;
  const row = database
    .query<SubjectRow, [string, string]>(
      "SELECT record, party FROM retractions WHERE source = ? AND id = ?",
    )
    .get(source, id);
  return row === null
    ? null
    : requireStoredItemSubject(row.record, row.party, "retractions");
}

export function retractionSubjectFindingsFor(
  batch: BatchV1,
  lookup: {
    readonly existingItemSubject: (id: string) => ItemSubject | null;
    readonly existingRetractionSubject: (id: string) => ItemSubject | null;
  },
): readonly BatchFinding[] {
  const retractions = batch.retractions;
  if (retractions === undefined || retractions.length === 0) return [];
  const findings: BatchFinding[] = [];
  for (let index = 0; index < retractions.length; index += 1) {
    const entry = retractions[index];
    if (entry === undefined) continue;
    const subject = requireItemSubject(entry, "use a retraction");
    const existingItem = lookup.existingItemSubject(entry.id);
    if (existingItem !== null && !equalItemSubjects(existingItem, subject)) {
      findings.push({
        position: `retractions.${String(index)}`,
        kind: "retraction-subject",
        id: entry.id,
      });
      continue;
    }
    const existingRetraction = lookup.existingRetractionSubject(entry.id);
    if (
      existingRetraction !== null &&
      !equalItemSubjects(existingRetraction, subject)
    ) {
      findings.push({
        position: `retractions.${String(index)}`,
        kind: "retraction-subject",
        id: entry.id,
      });
    }
  }
  return findings;
}

export function retractionSubjectFindingsIn(
  itemStore: Database,
  batch: BatchV1,
  formatVersion: number,
): readonly BatchFinding[] {
  if (formatVersion < 1) return [];
  return retractionSubjectFindingsFor(batch, {
    existingItemSubject: (id) =>
      storedItemSubjectOf(itemStore, formatVersion, batch.source, id),
    existingRetractionSubject: (id) =>
      storedRetractionSubjectOf(itemStore, formatVersion, batch.source, id),
  });
}

export function storeBatchRetractions(
  itemStore: Database,
  batch: BatchV1,
  operationId: string,
  arrivedAt: string,
): RetractionCounts {
  const retractions = batch.retractions;
  if (retractions === undefined || retractions.length === 0) {
    return { retracted: 0, retractionsUnchanged: 0 };
  }
  const existingQuery = itemStore.query<{ id: string }, [string, string]>(
    "SELECT id FROM retractions WHERE source = ? AND id = ?",
  );
  const insertQuery = itemStore.query(
    "INSERT INTO retractions (source, id, record, party, operation_id, arrival, arrived_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  let retracted = 0;
  let retractionsUnchanged = 0;
  for (const entry of retractions) {
    if (existingQuery.get(batch.source, entry.id) !== null) {
      retractionsUnchanged += 1;
      continue;
    }
    const subject = requireItemSubject(entry, "store a retraction");
    const arrival = allocateArrival(itemStore);
    insertQuery.run(
      batch.source,
      entry.id,
      subject.kind === "record" ? subject.record : null,
      subject.kind === "party" ? subject.party : null,
      operationId,
      arrival,
      arrivedAt,
    );
    retracted += 1;
  }
  return { retracted, retractionsUnchanged };
}

type ExistingCaptureItem =
  | { readonly kind: "none" }
  | { readonly kind: "dated"; readonly occurred: string }
  | { readonly kind: "undated" };

export type OpenStoreCaptureContext =
  | {
      readonly kind: "ready";
      readonly storeEpoch: StoreEpoch;
      readonly existingItem: ExistingCaptureItem;
    }
  | {
      readonly kind: "retracted";
      readonly storeEpoch: StoreEpoch;
    };

export function readCaptureContextInStore(
  itemStore: Database,
  formatVersion: number,
  source: string,
  itemId: string,
): OpenStoreCaptureContext {
  const storeEpoch = readStoreEpoch(itemStore, formatVersion);
  if (
    formatVersion >= 6 &&
    itemStore
      .query<{ id: string }, [string, string]>(
        "SELECT id FROM retractions WHERE source = ? AND id = ?",
      )
      .get(source, itemId) !== null
  ) {
    return { kind: "retracted", storeEpoch };
  }
  const existing = itemStore
    .query<{ occurred: string | null }, [string, string]>(
      "SELECT occurred FROM revisions WHERE source = ? AND id = ? ORDER BY arrival DESC LIMIT 1",
    )
    .get(source, itemId);
  const existingItem: ExistingCaptureItem =
    existing === null
      ? { kind: "none" }
      : existing.occurred === null
        ? { kind: "undated" }
        : { kind: "dated", occurred: existing.occurred };
  return {
    kind: "ready",
    storeEpoch,
    existingItem,
  };
}
