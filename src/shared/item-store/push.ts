import type { Database } from "bun:sqlite";
import { batchContract } from "../../ingestion/batch/rules.ts";
import type { BatchV1, IngestedItemV1 } from "../../ingestion/batch/rules.ts";
import { parsePartyKey } from "../../ingestion/party-key/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import { readingStore, refuseStoreLayout, writingStore } from "./database.ts";
import type {
  OpenItemStore,
  StoreOutcome,
  StoreWriteOutcome,
} from "./database.ts";
import {
  batchFingerprint,
  formatInstantInOffset,
  instantMilliseconds,
  itemFingerprint,
} from "./fingerprints.ts";
import type { ItemStoreSelection } from "./identity.ts";
import { itemSubjectOf } from "./item-subject.ts";
import { coverageClaimsIn, coverageGapsBetween, coveredSpans } from "./read.ts";
import type { StoredCoverageClaim } from "./read.ts";

type PushReceipt = {
  readonly operationId: string;
  readonly sequence: number;
  readonly batchFingerprint: string;
  readonly added: number;
  readonly revised: number;
  readonly unchanged: number;
  readonly readThrough: number;
  readonly arrivedAt: string | null;
};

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

type ReceiptRow = {
  readonly operation_id: string;
  readonly sequence: number;
  readonly batch_fingerprint: string;
  readonly added: number;
  readonly revised: number;
  readonly unchanged: number;
  readonly highest_arrival: number;
  readonly arrived_at: string | null;
};

type Counts = { added: number; revised: number; unchanged: number };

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

type Push = {
  readonly database: Database;
  readonly batch: BatchV1;
  readonly operationId: string;
  readonly arrivedAt: string;
  readonly waitingRecords: ReadonlySet<string>;
};

function storeItem(push: Push, item: IngestedItemV1, counts: Counts): void {
  const subject = itemSubjectOf(item);
  if (subject === null) {
    refuseStoreLayout("cannot store an item without exactly one item subject");
  }
  const fingerprint = itemFingerprint(item);
  const current = currentFingerprint(push.database, push.batch.source, item.id);
  if (current === fingerprint) {
    counts.unchanged += 1;
    return;
  }
  if (current === null) counts.added += 1;
  else counts.revised += 1;
  push.database
    .query(
      "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) VALUES ((SELECT COALESCE(MAX(arrival), 0) + 1 FROM revisions), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      push.batch.source,
      item.id,
      fingerprint,
      item.kind,
      subject.kind === "record" ? subject.record : null,
      subject.kind === "party" ? subject.party : null,
      item.locator,
      item.occurred,
      instantMilliseconds(item.occurred),
      item.channel ?? null,
      item.text ?? null,
      item.refersTo?.from ?? null,
      item.refersTo?.through ?? null,
      push.arrivedAt,
      push.operationId,
    );
}

function storeCoverage(push: Push): number {
  const insert = push.database.query(
    "INSERT OR IGNORE INTO coverage (operation_id, source, record, party, from_instant, through_instant, from_ms, through_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );
  const { from, through } = push.batch.window;
  const fromMs = instantMilliseconds(from);
  const throughMs = instantMilliseconds(through);
  let added = 0;
  for (const record of push.batch.records) {
    const result = insert.run(
      push.operationId,
      push.batch.source,
      record,
      null,
      from,
      through,
      fromMs,
      throughMs,
    );
    added += result.changes;
  }
  for (const rawParty of push.batch.parties ?? []) {
    const party = parsePartyKey(rawParty);
    if (party === null) {
      refuseStoreLayout("cannot store coverage for an invalid party key");
    }
    const result = insert.run(
      push.operationId,
      push.batch.source,
      null,
      party,
      from,
      through,
      fromMs,
      throughMs,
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

function storeReceipt(push: Push, counts: Counts): number {
  const readThrough =
    push.database
      .query<{ read_through: number }, []>(
        "SELECT COALESCE(MAX(arrival), 0) AS read_through FROM revisions",
      )
      .get()?.read_through ?? 0;
  push.database
    .query(
      "INSERT INTO receipts (operation_id, sequence, batch_fingerprint, added, revised, unchanged, highest_arrival, arrived_at) VALUES (?, (SELECT COALESCE(MAX(sequence), 0) + 1 FROM receipts), ?, ?, ?, ?, ?, ?)",
    )
    .run(
      push.operationId,
      batchFingerprint(push.batch),
      counts.added,
      counts.revised,
      counts.unchanged,
      readThrough,
      push.arrivedAt,
    );
  return readThrough;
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

function buildReplyInTransaction(
  database: Database,
  batch: BatchV1,
  counts: Counts,
  readThrough: number,
  nowFiled: readonly string[],
): PushReplyData {
  const coverage = coverageClaimsIn(database);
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
    added: counts.added,
    revised: counts.revised,
    unchanged: counts.unchanged,
    window: {
      from: batch.window.from,
      through: formatInstantInOffset(
        instantMilliseconds(batch.window.through),
        referenceInstant,
      ),
    },
    readThrough,
    accepts: batchContract,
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
  const push: Push = {
    database,
    batch,
    operationId,
    arrivedAt,
    waitingRecords: recordState.waitingRecords,
  };
  const counts: Counts = { added: 0, revised: 0, unchanged: 0 };
  for (const item of batch.items) storeItem(push, item, counts);
  const coverageAdded = storeCoverage(push);
  storeRecordMarks(push);
  const readThrough = storeReceipt(push, counts);
  return {
    reply: buildReplyInTransaction(
      database,
      batch,
      counts,
      readThrough,
      recordState.nowFiled,
    ),
    coverageAdded,
  };
}

export function writeBatchToItemStore(
  selection: ItemStoreSelection,
  batch: BatchV1,
  operationId: string,
  arrivedAt: string,
  recordState: PushRecordState = defaultPushRecordState,
): StoreWriteOutcome<PushWriteOutcome> {
  return writingStore(selection, (database) =>
    writeBatchOnStore(database, batch, operationId, arrivedAt, recordState),
  );
}

export function writeBatchToOpenItemStore(
  store: OpenItemStore,
  batch: BatchV1,
  operationId: string,
  arrivedAt: string,
  recordState: PushRecordState = defaultPushRecordState,
): StoreWriteOutcome<PushWriteOutcome> {
  return store.commit((opened) =>
    writeBatchOnStore(opened, batch, operationId, arrivedAt, recordState),
  );
}

function receiptFrom(row: ReceiptRow): PushReceipt {
  return {
    operationId: row.operation_id,
    sequence: row.sequence,
    batchFingerprint: row.batch_fingerprint,
    added: row.added,
    revised: row.revised,
    unchanged: row.unchanged,
    readThrough: row.highest_arrival,
    arrivedAt: row.arrived_at,
  };
}

export function readPushReceipt(
  selection: ItemStoreSelection,
  operationId: string,
): StoreOutcome<PushReceipt | null> {
  return readingStore(selection, (database) => {
    const row = database
      .query<ReceiptRow, [string]>(
        "SELECT operation_id, sequence, batch_fingerprint, added, revised, unchanged, highest_arrival, arrived_at FROM receipts WHERE operation_id = ?",
      )
      .get(operationId);
    return row === null ? null : receiptFrom(row);
  });
}
