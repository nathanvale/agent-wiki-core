import type { Database } from "bun:sqlite";
import { blockEntriesIn, pendingPublicationsIn } from "./blocks.ts";
import type { StoredBlockEntry, StoredPendingPublication } from "./blocks.ts";
import {
  readingStore,
  refuseStoreLayout,
  storeFormatVersionOf,
} from "./database.ts";
import type { StoreOutcome, StoreRefusalReason } from "./database.ts";
import type { ItemStoreSelection } from "./identity.ts";
import { equalItemSubjects, itemSubjectFromColumns } from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import { parsePartyKey } from "../../ingestion/party-key/rules.ts";
import type { PeopleListRow } from "./people-list.ts";

type StoredItemRevision = {
  readonly arrival: number;
  readonly source: string;
  readonly id: string;
  readonly fingerprint: string;
  readonly kind: string;
  readonly subject: ItemSubject;
  readonly locator: string;
  readonly occurred: string;
  readonly occurredMilliseconds: number;
  readonly channel: string | null;
  readonly text: string | null;
  readonly refersTo: { readonly from: string; readonly through: string } | null;
  readonly arrivedAt: string;
  readonly operationId: string;
};

export type StoredCoverageClaim = {
  readonly operationId: string;
  readonly source: string;
  readonly subject: ItemSubject;
  readonly from: string;
  readonly through: string;
  readonly fromMilliseconds: number;
  readonly throughMilliseconds: number;
};

export type StoredPartyKeyItem = {
  readonly source: string;
  readonly id: string;
  readonly subject: { readonly kind: "party"; readonly party: PartyKey };
  readonly occurredMilliseconds: number;
};

type CurrentItemRevision = StoredItemRevision & {
  readonly late: boolean;
  readonly revisionCount: number;
};

type CoverageSpan = {
  readonly fromMilliseconds: number;
  readonly throughMilliseconds: number;
};

export type RecordMark = "filed" | "unfiled";

export type StoredRecordMark = {
  readonly record: string;
  readonly mark: RecordMark;
  readonly itemCount: number;
};

export type RecordMarksOutcome =
  | { readonly kind: "marks"; readonly marks: readonly StoredRecordMark[] }
  | { readonly kind: "no-store" }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

export type ItemStoreContents = {
  readonly formatVersion: number;
  readonly revisions: readonly StoredItemRevision[];
  readonly coverage: readonly StoredCoverageClaim[];
  readonly recordMarks: Readonly<Record<string, string>>;
  readonly receiptCount: number;
  readonly receipts: readonly {
    readonly operationId: string;
    readonly sequence: number;
  }[];
  readonly readThrough: number;
  readonly items: readonly CurrentItemRevision[];
  readonly blockEntries: readonly StoredBlockEntry[];
  readonly pendingPublications: readonly StoredPendingPublication[];
};

type RevisionRow = {
  readonly arrival: number;
  readonly source: string;
  readonly id: string;
  readonly fingerprint: string;
  readonly kind: string;
  readonly record: string | null;
  readonly party: string | null;
  readonly locator: string;
  readonly occurred: string;
  readonly occurred_ms: number;
  readonly channel: string | null;
  readonly text: string | null;
  readonly refers_to_from: string | null;
  readonly refers_to_through: string | null;
  readonly arrived_at: string;
  readonly operation_id: string;
};

type CoverageRow = {
  readonly operation_id: string;
  readonly source: string;
  readonly record: string | null;
  readonly party: string | null;
  readonly from_instant: string;
  readonly through_instant: string;
  readonly from_ms: number;
  readonly through_ms: number;
};

function requireSubject(
  record: string | null,
  party: string | null,
  table: "revisions" | "coverage",
): ItemSubject {
  const subject = itemSubjectFromColumns(record, party);
  if (subject === null) {
    refuseStoreLayout(
      `the store table "${table}" holds an invalid item subject`,
    );
  }
  return subject;
}

function revisionsIn(
  database: Database,
  formatVersion: number,
): StoredItemRevision[] {
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  return database
    .query<RevisionRow, []>(
      `SELECT arrival, source, id, fingerprint, kind, ${subjectColumns}, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id FROM revisions ORDER BY arrival`,
    )
    .all()
    .map((row) => ({
      arrival: row.arrival,
      source: row.source,
      id: row.id,
      fingerprint: row.fingerprint,
      kind: row.kind,
      subject: requireSubject(row.record, row.party, "revisions"),
      locator: row.locator,
      occurred: row.occurred,
      occurredMilliseconds: row.occurred_ms,
      channel: row.channel,
      text: row.text,
      refersTo:
        row.refers_to_from !== null && row.refers_to_through !== null
          ? { from: row.refers_to_from, through: row.refers_to_through }
          : null,
      arrivedAt: row.arrived_at,
      operationId: row.operation_id,
    }));
}

export function coverageClaimsIn(
  database: Database,
  formatVersion: number = storeFormatVersionOf(database),
): StoredCoverageClaim[] {
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  return database
    .query<CoverageRow, []>(
      `SELECT operation_id, source, ${subjectColumns}, from_instant, through_instant, from_ms, through_ms FROM coverage ORDER BY claim`,
    )
    .all()
    .map((row) => ({
      operationId: row.operation_id,
      source: row.source,
      subject: requireSubject(row.record, row.party, "coverage"),
      from: row.from_instant,
      through: row.through_instant,
      fromMilliseconds: row.from_ms,
      throughMilliseconds: row.through_ms,
    }));
}

type PartyKeyItemRow = {
  readonly source: string;
  readonly id: string;
  readonly party: string;
  readonly occurred_ms: number;
};

export function partyKeyItemsIn(
  itemStore: Database,
  formatVersion: number = storeFormatVersionOf(itemStore),
): readonly StoredPartyKeyItem[] {
  if (formatVersion < 5) return [];
  return itemStore
    .query<PartyKeyItemRow, []>(
      "SELECT source, id, party, occurred_ms FROM revisions WHERE party IS NOT NULL AND arrival IN (SELECT MAX(arrival) FROM revisions GROUP BY source, id) ORDER BY source, id",
    )
    .all()
    .map((row) => {
      const party = parsePartyKey(row.party);
      if (party === null) {
        refuseStoreLayout(
          'the store table "revisions" holds an invalid item subject',
        );
      }
      return {
        source: row.source,
        id: row.id,
        subject: { kind: "party" as const, party },
        occurredMilliseconds: row.occurred_ms,
      };
    });
}

function recordMarksIn(database: Database): Record<string, string> {
  return Object.fromEntries(
    database
      .query<{ record: string; mark: string }, []>(
        "SELECT record, mark FROM record_marks ORDER BY record",
      )
      .all()
      .map((row) => [row.record, row.mark]),
  );
}

export function pushReceiptOrderIn(itemStore: Database): Map<string, number> {
  return new Map(
    itemStore
      .query<{ operation_id: string; sequence: number }, []>(
        "SELECT operation_id, sequence FROM receipts",
      )
      .all()
      .map((row) => [row.operation_id, row.sequence]),
  );
}

type FirstArrivalSubject = {
  readonly source: string;
  readonly subject: ItemSubject;
  readonly occurredMilliseconds: number;
  readonly operationId: string;
};

function covers(
  claim: StoredCoverageClaim,
  first: FirstArrivalSubject,
): boolean {
  return (
    claim.source === first.source &&
    equalItemSubjects(claim.subject, first.subject) &&
    claim.fromMilliseconds <= first.occurredMilliseconds &&
    first.occurredMilliseconds < claim.throughMilliseconds
  );
}

export function arrivedLate(
  first: FirstArrivalSubject,
  coverage: readonly StoredCoverageClaim[],
  sequences: ReadonlyMap<string, number>,
): boolean {
  const pushed = sequences.get(first.operationId);
  if (pushed === undefined) return false;
  return coverage.some((claim) => {
    const claimed = sequences.get(claim.operationId);
    return claimed !== undefined && claimed < pushed && covers(claim, first);
  });
}

function currentItemRevisions(
  revisions: readonly StoredItemRevision[],
  coverage: readonly StoredCoverageClaim[],
  sequences: ReadonlyMap<string, number>,
): CurrentItemRevision[] {
  const byItem = new Map<string, StoredItemRevision[]>();
  for (const revision of revisions) {
    const key = JSON.stringify([revision.source, revision.id]);
    byItem.set(key, [...(byItem.get(key) ?? []), revision]);
  }
  return [...byItem.values()].flatMap((history) => {
    const first = history[0];
    const current = history.at(-1);
    if (first === undefined || current === undefined) return [];
    return [
      {
        ...current,
        late: arrivedLate(first, coverage, sequences),
        revisionCount: history.length,
      },
    ];
  });
}

const invalidRecordMarkMessage =
  "The item store cannot be used: the store holds an invalid record mark. Repair: restore a clean store file or run a store upgrade from a valid store. A broken store is never read as an empty one.";

function parseRecordMark(value: string): RecordMark | null {
  if (value === "filed" || value === "unfiled") return value;
  return null;
}

function currentItemCountsByRecord(database: Database): Map<string, number> {
  return new Map(
    database
      .query<{ record: string; item_count: number }, []>(
        "SELECT record, COUNT(*) AS item_count FROM revisions WHERE record IS NOT NULL AND arrival IN (SELECT MAX(arrival) FROM revisions GROUP BY source, id) GROUP BY record",
      )
      .all()
      .map((row) => [row.record, row.item_count]),
  );
}

export function readRecordMarksInStore(
  itemStore: Database,
): RecordMarksOutcome {
  const counts = currentItemCountsByRecord(itemStore);
  const rows = itemStore
    .query<{ record: string; mark: string }, []>(
      "SELECT record, mark FROM record_marks ORDER BY record",
    )
    .all();
  const marks: StoredRecordMark[] = [];
  for (const row of rows) {
    const mark = parseRecordMark(row.mark);
    if (mark === null) {
      return {
        kind: "refused",
        reason: "corrupt",
        message: invalidRecordMarkMessage,
      };
    }
    marks.push({
      record: row.record,
      mark,
      itemCount: counts.get(row.record) ?? 0,
    });
  }
  return { kind: "marks", marks };
}

export function readRecordMarks(
  selection: ItemStoreSelection,
): RecordMarksOutcome {
  const outcome = readingStore<RecordMarksOutcome>(selection, (itemStore) =>
    readRecordMarksInStore(itemStore),
  );
  switch (outcome.kind) {
    case "ok":
      return outcome.value;
    case "missing":
      return { kind: "no-store" };
    case "refused":
      return outcome;
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function readItemStore(
  selection: ItemStoreSelection,
): StoreOutcome<ItemStoreContents> {
  return readingStore(selection, (database) => {
    const formatVersion = storeFormatVersionOf(database);
    const revisions = revisionsIn(database, formatVersion);
    const coverage = coverageClaimsIn(database, formatVersion);
    const recordMarks = recordMarksIn(database);
    const sequences = pushReceiptOrderIn(database);
    const blockEntries = blockEntriesIn(database);
    const pendingPublications = pendingPublicationsIn(database);
    return {
      formatVersion,
      revisions,
      coverage,
      recordMarks,
      receiptCount: sequences.size,
      receipts: [...sequences]
        .map(([operationId, sequence]) => ({ operationId, sequence }))
        .toSorted((left, right) => left.sequence - right.sequence),
      readThrough: revisions.at(-1)?.arrival ?? 0,
      items: currentItemRevisions(revisions, coverage, sequences),
      blockEntries,
      pendingPublications,
    };
  });
}

function mergeCoverageSpans(rawSpans: readonly CoverageSpan[]): CoverageSpan[] {
  const ordered = rawSpans.toSorted(
    (left, right) => left.fromMilliseconds - right.fromMilliseconds,
  );
  const spans: CoverageSpan[] = [];
  for (const span of ordered) {
    const last = spans.at(-1);
    if (
      last !== undefined &&
      span.fromMilliseconds <= last.throughMilliseconds
    ) {
      spans[spans.length - 1] = {
        fromMilliseconds: last.fromMilliseconds,
        throughMilliseconds: Math.max(
          last.throughMilliseconds,
          span.throughMilliseconds,
        ),
      };
    } else {
      spans.push({
        fromMilliseconds: span.fromMilliseconds,
        throughMilliseconds: span.throughMilliseconds,
      });
    }
  }
  return spans;
}

export function coveredSpans(
  coverage: readonly StoredCoverageClaim[],
  source: string,
  subject: ItemSubject,
): CoverageSpan[] {
  return mergeCoverageSpans(
    coverage
      .filter(
        (claim) =>
          claim.source === source && equalItemSubjects(claim.subject, subject),
      )
      .map((claim) => ({
        fromMilliseconds: claim.fromMilliseconds,
        throughMilliseconds: claim.throughMilliseconds,
      })),
  );
}

function clippedPartySpans(
  claims: readonly StoredCoverageClaim[],
  row: PeopleListRow,
): CoverageSpan[] {
  const result: CoverageSpan[] = [];
  for (const claim of claims) {
    if (claim.subject.kind !== "party" || claim.subject.party !== row.party) {
      continue;
    }
    const fromMilliseconds =
      row.fromMilliseconds === null
        ? claim.fromMilliseconds
        : Math.max(claim.fromMilliseconds, row.fromMilliseconds);
    const throughMilliseconds =
      row.throughMilliseconds === null
        ? claim.throughMilliseconds
        : Math.min(claim.throughMilliseconds, row.throughMilliseconds);
    if (fromMilliseconds < throughMilliseconds) {
      result.push({ fromMilliseconds, throughMilliseconds });
    }
  }
  return result;
}

export function coveredSpansForRecord(
  coverage: readonly StoredCoverageClaim[],
  source: string,
  record: string,
  peopleListRows: readonly PeopleListRow[],
): CoverageSpan[] {
  const sourceClaims = coverage.filter((claim) => claim.source === source);
  const spans: CoverageSpan[] = [];
  for (const claim of sourceClaims) {
    if (claim.subject.kind === "record" && claim.subject.record === record) {
      spans.push({
        fromMilliseconds: claim.fromMilliseconds,
        throughMilliseconds: claim.throughMilliseconds,
      });
    }
  }
  for (const row of peopleListRows) {
    if (row.record !== record) continue;
    spans.push(...clippedPartySpans(sourceClaims, row));
  }
  return mergeCoverageSpans(spans);
}

export function coverageGapsBetween(
  spans: readonly CoverageSpan[],
): CoverageSpan[] {
  return spans.slice(1).map((span, index) => ({
    fromMilliseconds: spans[index]?.throughMilliseconds ?? 0,
    throughMilliseconds: span.fromMilliseconds,
  }));
}
