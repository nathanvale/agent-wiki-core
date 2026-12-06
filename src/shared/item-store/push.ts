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
import type { ItemSubject } from "./item-subject.ts";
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

export function planBatchItems(
  itemStore: Database,
  batch: BatchV1,
): BatchComparison {
  const counts: Counts = { added: 0, revised: 0, unchanged: 0 };
  const verdicts: ItemComparisonVerdict[] = [];
  for (const item of batch.items) {
    const subject = itemSubjectOf(item);
    if (subject === null) {
      refuseStoreLayout(
        "cannot store an item without exactly one item subject",
      );
    }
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
  readThrough: number,
  nowFiled: readonly string[],
): PushReplyData {
  const coverage = coverageClaimsIn(database);
  const referenceInstant = batch.window.from;
  const { records, parties } = batchCoverageData(coverage, batch);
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
