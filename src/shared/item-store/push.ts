import type { Database } from "bun:sqlite";
import { batchStoreEpoch } from "../../ingestion/batch/retractions/rules.ts";
import { batchContract } from "../../ingestion/batch/rules.ts";
import type {
  BatchV1,
  IngestedItemV1,
  StoreEpoch,
} from "../../ingestion/batch/rules.ts";
import { parsePartyKey } from "../../ingestion/party-key/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import {
  ItemStoreBatchFindings,
  refuseStoreLayout,
  writingBatchStore,
} from "./database.ts";
import type { BatchWriteOutcome, OpenItemStore } from "./database.ts";
import {
  batchFingerprint,
  formatInstantInOffset,
  instantMilliseconds,
  itemFingerprint,
} from "./fingerprints.ts";
import type { ItemStoreSelection } from "./identity.ts";
import { itemConsentColumnsOf } from "./item-consent.ts";
import { itemEventTimeColumnsOf, itemStateColumnsOf } from "./item-state.ts";
import { requireItemSubject } from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";
import { coverageClaimsIn, coverageGapsBetween, coveredSpans } from "./read.ts";
import type { StoredCoverageClaim } from "./read.ts";
import { ItemStoreEpochStale } from "./refusals.ts";
import {
  allocateArrival,
  assertHighestArrivalLimit,
  assertMatchingStoreEpoch,
  countNewRetractionsIn,
  readCaptureContextInStore,
  readHighestArrival,
  readStoreEpoch,
  retractionSubjectFindingsIn,
  storeBatchRetractions,
} from "./retractions.ts";
import type {
  OpenStoreCaptureContext,
  RetractionCounts,
} from "./retractions.ts";
export { readPushReceipt } from "./receipts.ts";

type RecordCoverageReply = {
  readonly record: string;
  readonly coveredTo: string | null;
  readonly coverageGaps: readonly {
    readonly from: string;
    readonly through: string;
  }[];
};

type PartyCoverageReply = {
  readonly party: PartyKey;
  readonly coveredTo: string | null;
  readonly coverageGaps: readonly {
    readonly from: string;
    readonly through: string;
  }[];
};

export type PushReplyData = {
  readonly added: number;
  readonly revised: number;
  readonly unchanged: number;
  readonly retracted: number;
  readonly retractionsUnchanged: number;
  readonly storeEpoch: StoreEpoch;
  readonly window: { readonly from: string; readonly through: string };
  readonly readThrough: number;
  readonly accepts: typeof batchContract;
  readonly records: readonly RecordCoverageReply[];
  readonly parties: readonly PartyCoverageReply[];
  readonly nowFiled?: readonly string[];
};

type PushRecordState = {
  readonly waitingRecords: ReadonlySet<string>;
  readonly nowFiled: readonly string[];
};

const defaultPushRecordState: PushRecordState = {
  waitingRecords: new Set<string>(),
  nowFiled: [],
};

export type PushWriteOutcome = {
  readonly reply: PushReplyData;
  readonly coverageAdded: number;
};

type Counts = { added: number; revised: number; unchanged: number };

type ItemComparisonVerdict = {
  readonly item: IngestedItemV1;
  readonly subject: ItemSubject;
  readonly fingerprint: string;
  readonly status: "add" | "revise" | "unchanged";
};

type BatchComparison = {
  readonly verdicts: readonly ItemComparisonVerdict[];
  readonly counts: Counts;
};

type BatchCoverageReplies = {
  readonly records: readonly RecordCoverageReply[];
  readonly parties: readonly PartyCoverageReply[];
};

function currentFingerprint(
  database: Database,
  source: string,
  id: string,
): string | null {
  return (
    database
      .query<{ fingerprint: string }, [string, string]>(
        "SELECT fingerprint FROM revisions WHERE source = ? AND id = ? ORDER BY arrival DESC LIMIT 1",
      )
      .get(source, id)?.fingerprint ?? null
  );
}

function planBatchItems(itemStore: Database, batch: BatchV1): BatchComparison {
  const counts: Counts = { added: 0, revised: 0, unchanged: 0 };
  const verdicts: ItemComparisonVerdict[] = [];
  for (const item of batch.items) {
    const subject = requireItemSubject(item, "store an item");
    const fingerprint = itemFingerprint(item);
    const current = currentFingerprint(itemStore, batch.source, item.id);
    if (current === fingerprint) {
      counts.unchanged += 1;
      verdicts.push({ item, subject, fingerprint, status: "unchanged" });
    } else if (current === null) {
      counts.added += 1;
      verdicts.push({ item, subject, fingerprint, status: "add" });
    } else {
      counts.revised += 1;
      verdicts.push({ item, subject, fingerprint, status: "revise" });
    }
  }
  return { verdicts, counts };
}

type Push = {
  readonly database: Database;
  readonly batch: BatchV1;
  readonly operationId: string;
  readonly arrivedAt: string;
  readonly waitingRecords: ReadonlySet<string>;
};

function insertItemRevision(push: Push, verdict: ItemComparisonVerdict): void {
  const { item, subject, fingerprint } = verdict;
  const arrival = allocateArrival(push.database);
  const eventTime = itemEventTimeColumnsOf(item.occurred);
  const state = itemStateColumnsOf(item);
  const consent = itemConsentColumnsOf(item.consent);
  push.database
    .query(
      "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, created_at, created_at_ms, due_day, due_at, due_at_ms, completion_kind, completion_at, completion_at_ms, origin_key, channel, text, refers_to_from, refers_to_through, consent_from, consent_recorded, consent_reference, arrived_at, operation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      arrival,
      push.batch.source,
      item.id,
      fingerprint,
      item.kind,
      subject.kind === "record" ? subject.record : null,
      subject.kind === "party" ? subject.party : null,
      item.locator,
      eventTime.occurred,
      eventTime.occurred_ms,
      state.created_at,
      state.created_at_ms,
      state.due_day,
      state.due_at,
      state.due_at_ms,
      state.completion_kind,
      state.completion_at,
      state.completion_at_ms,
      state.origin_key,
      item.channel ?? null,
      item.text ?? null,
      item.refersTo?.from ?? null,
      item.refersTo?.through ?? null,
      consent.consent_from,
      consent.consent_recorded,
      consent.consent_reference,
      push.arrivedAt,
      push.operationId,
    );
}

export function batchCoverageClaims(
  batch: BatchV1,
  operationId: string,
): readonly StoredCoverageClaim[] {
  const { from, through } = batch.window;
  const fromMilliseconds = instantMilliseconds(from);
  const throughMilliseconds = instantMilliseconds(through);
  const claims: StoredCoverageClaim[] = [];
  for (const record of batch.records) {
    claims.push({
      operationId,
      source: batch.source,
      subject: { kind: "record", record },
      from,
      through,
      fromMilliseconds,
      throughMilliseconds,
    });
  }
  for (const rawParty of batch.parties ?? []) {
    const party = parsePartyKey(rawParty);
    if (party === null) {
      refuseStoreLayout("cannot store coverage for an invalid party key");
    }
    claims.push({
      operationId,
      source: batch.source,
      subject: { kind: "party", party },
      from,
      through,
      fromMilliseconds,
      throughMilliseconds,
    });
  }
  return claims;
}

function storeCoverage(push: Push): number {
  const insert = push.database.query(
    "INSERT OR IGNORE INTO coverage (operation_id, source, record, party, from_instant, through_instant, from_ms, through_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  let added = 0;
  for (const claim of batchCoverageClaims(push.batch, push.operationId)) {
    const result = insert.run(
      claim.operationId,
      claim.source,
      claim.subject.kind === "record" ? claim.subject.record : null,
      claim.subject.kind === "party" ? claim.subject.party : null,
      claim.from,
      claim.through,
      claim.fromMilliseconds,
      claim.throughMilliseconds,
    );
    added += result.changes;
  }
  return added;
}

function storeRecordMarks(push: Push): void {
  const markUnfiled = push.database.query(
    "INSERT OR IGNORE INTO record_marks (record, mark) VALUES (?, 'unfiled')",
  );
  const markFiled = push.database.query(
    "INSERT INTO record_marks (record, mark) VALUES (?, 'filed') ON CONFLICT(record) DO UPDATE SET mark = 'filed'",
  );
  for (const record of push.batch.records) {
    if (push.waitingRecords.has(record)) markUnfiled.run(record);
    else markFiled.run(record);
  }
}

function storeReceipt(
  push: Push,
  counts: Counts,
  retractions: RetractionCounts,
): { readonly readThrough: number; readonly storeEpoch: StoreEpoch } {
  const readThrough = readHighestArrival(push.database, 6);
  const storeEpoch = readStoreEpoch(push.database, 6);
  push.database
    .query(
      "INSERT INTO receipts (operation_id, sequence, batch_fingerprint, added, revised, unchanged, retracted, retractions_unchanged, highest_arrival, arrived_at, store_epoch) VALUES (?, (SELECT COALESCE(MAX(sequence), 0) + 1 FROM receipts), ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      push.operationId,
      batchFingerprint(push.batch),
      counts.added,
      counts.revised,
      counts.unchanged,
      retractions.retracted,
      retractions.retractionsUnchanged,
      readThrough,
      push.arrivedAt,
      storeEpoch,
    );
  return { readThrough, storeEpoch };
}

function subjectCoverageReply(
  coverage: readonly StoredCoverageClaim[],
  source: string,
  subject:
    | { readonly kind: "record"; readonly record: string }
    | { readonly kind: "party"; readonly party: PartyKey },
  referenceInstant: string,
) {
  const spans = coveredSpans(coverage, source, subject);
  const latest = spans.at(-1);
  return {
    coveredTo:
      latest === undefined
        ? null
        : formatInstantInOffset(latest.throughMilliseconds, referenceInstant),
    coverageGaps: coverageGapsBetween(spans).map((gap) => ({
      from: formatInstantInOffset(gap.fromMilliseconds, referenceInstant),
      through: formatInstantInOffset(gap.throughMilliseconds, referenceInstant),
    })),
  };
}

export function batchCoverageData(
  coverage: readonly StoredCoverageClaim[],
  batch: BatchV1,
): BatchCoverageReplies {
  const referenceInstant = batch.window.from;
  const parties: PartyCoverageReply[] = [];
  for (const rawParty of batch.parties ?? []) {
    const party = parsePartyKey(rawParty);
    if (party === null) continue;
    parties.push({
      party,
      ...subjectCoverageReply(
        coverage,
        batch.source,
        { kind: "party", party },
        referenceInstant,
      ),
    });
  }
  return {
    records: batch.records.map((record) => ({
      record,
      ...subjectCoverageReply(
        coverage,
        batch.source,
        { kind: "record", record },
        referenceInstant,
      ),
    })),
    parties,
  };
}

function buildReplyInTransaction(
  database: Database,
  batch: BatchV1,
  counts: Counts,
  retractions: RetractionCounts,
  readThrough: number,
  storeEpoch: StoreEpoch,
  nowFiled: readonly string[],
): PushReplyData {
  const coverage = coverageClaimsIn(database);
  const referenceInstant = batch.window.from;
  const { records, parties } = batchCoverageData(coverage, batch);
  return {
    added: counts.added,
    revised: counts.revised,
    unchanged: counts.unchanged,
    retracted: retractions.retracted,
    retractionsUnchanged: retractions.retractionsUnchanged,
    storeEpoch,
    window: {
      from: batch.window.from,
      through: formatInstantInOffset(
        instantMilliseconds(batch.window.through),
        referenceInstant,
      ),
    },
    readThrough,
    accepts: batchContract,
    records,
    parties,
    ...(nowFiled.length === 0 ? {} : { nowFiled }),
  };
}

function writeBatchOnStore(
  database: Database,
  batch: BatchV1,
  operationId: string,
  arrivedAt: string,
  recordState: PushRecordState,
): PushWriteOutcome {
  assertMatchingStoreEpoch(database, 6, batch);
  const subjectFindings = retractionSubjectFindingsIn(database, batch, 6);
  if (subjectFindings.length > 0) {
    throw new ItemStoreBatchFindings(subjectFindings);
  }
  const push: Push = {
    database,
    batch,
    operationId,
    arrivedAt,
    waitingRecords: recordState.waitingRecords,
  };
  const { verdicts, counts } = planBatchItems(database, batch);
  for (const verdict of verdicts) {
    if (verdict.status !== "unchanged") insertItemRevision(push, verdict);
  }
  const retractions = storeBatchRetractions(
    database,
    batch,
    operationId,
    arrivedAt,
  );
  const coverageAdded = storeCoverage(push);
  storeRecordMarks(push);
  const { readThrough, storeEpoch } = storeReceipt(push, counts, retractions);
  return {
    reply: buildReplyInTransaction(
      database,
      batch,
      counts,
      retractions,
      readThrough,
      storeEpoch,
      recordState.nowFiled,
    ),
    coverageAdded,
  };
}

export function checkBatchRetractionsInOpenStore(
  store: OpenItemStore,
  batch: BatchV1,
): BatchWriteOutcome<null> {
  return store.check((database, formatVersion, floorEpoch) => {
    if (database === null) {
      if (batchStoreEpoch(batch) !== floorEpoch) {
        throw new ItemStoreEpochStale(floorEpoch);
      }
      return [];
    }
    assertMatchingStoreEpoch(database, formatVersion, batch);
    const findings = retractionSubjectFindingsIn(
      database,
      batch,
      formatVersion,
    );
    if (findings.length > 0) return findings;
    if (formatVersion >= 6) {
      const { counts } = planBatchItems(database, batch);
      const neededArrivals =
        counts.added +
        counts.revised +
        countNewRetractionsIn(database, batch, formatVersion);
      assertHighestArrivalLimit(database, formatVersion, neededArrivals);
    }
    return [];
  });
}

export function writeBatchToItemStore(
  selection: ItemStoreSelection,
  batch: BatchV1,
  operationId: string,
  arrivedAt: string,
  recordState: PushRecordState = defaultPushRecordState,
): BatchWriteOutcome<PushWriteOutcome> {
  return writingBatchStore(selection, (database) =>
    writeBatchOnStore(database, batch, operationId, arrivedAt, recordState),
  );
}

export function readOpenStoreCaptureContext(
  store: OpenItemStore,
  source: string,
  itemId: string,
): BatchWriteOutcome<OpenStoreCaptureContext> {
  return store.read((database, formatVersion, floorEpoch) =>
    database === null
      ? {
          kind: "ready",
          storeEpoch: floorEpoch,
          existingItem: { kind: "none" },
        }
      : readCaptureContextInStore(database, formatVersion, source, itemId),
  );
}

export function writeBatchToOpenItemStore(
  store: OpenItemStore,
  batch: BatchV1,
  operationId: string,
  arrivedAt: string,
  recordState: PushRecordState = defaultPushRecordState,
): BatchWriteOutcome<PushWriteOutcome> {
  return store.commit((opened) =>
    writeBatchOnStore(opened, batch, operationId, arrivedAt, recordState),
  );
}
