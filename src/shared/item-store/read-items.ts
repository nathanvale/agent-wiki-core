import type { Database } from "bun:sqlite";
import { initialStoreEpoch } from "../../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { StoredCoverageClaim } from "./coverage.ts";
import {
  optionalStoreReadOutcome,
  readingStore,
  storeFormatVersionOf,
} from "./database.ts";
import type { ItemStoreSelection } from "./identity.ts";
import {
  equalItemSubjects,
  itemKeyOf,
  requireStoredItemSubject,
} from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";
import {
  coverageClaimFromRow,
  revisionFromRow,
  revisionSelectColumnsFor,
  revisionsIn,
} from "./read.ts";
import type { CoverageRow, RevisionRow, StoredItemRevision } from "./read.ts";
import {
  itemEligibleStateOf,
  readHighestArrival,
  readStoreEpoch,
  retractionKeysOf,
  retractionsIn,
} from "./retractions.ts";
import type { ItemEligibleState } from "./retractions.ts";
import type { StoreRefusalReason } from "./rules.ts";

type StoredItemSnapshot = Omit<
  StoredItemRevision,
  "fingerprint" | "operationId"
> & {
  readonly eligibility: ItemEligibleState;
  readonly revisionCount: number;
};

type ReadStoredItemsSnapshotOutcome =
  | {
      readonly kind: "items";
      readonly formatVersion: number;
      readonly storeEpoch: StoreEpoch;
      readonly readThrough: number;
      readonly items: readonly StoredItemSnapshot[];
    }
  | { readonly kind: "no-store"; readonly storeEpoch: StoreEpoch }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

type StoredInstantSpanMilliseconds = {
  readonly fromMilliseconds: number | null;
  readonly throughMilliseconds: number | null;
};

type StoredOccurredSpan = StoredInstantSpanMilliseconds & {
  readonly undated: "exclude" | "include";
};

type StoredItemReadRequest = {
  readonly sources: readonly [string, ...string[]] | null;
  readonly kinds: readonly [string, ...string[]] | null;
  readonly subject: ItemSubject | null;
  readonly occurred: StoredOccurredSpan | null;
  readonly coverage: StoredInstantSpanMilliseconds | null;
  readonly eligibility: "eligible" | "all";
};

export type StoredItemWithHistory = {
  readonly current: StoredItemRevision;
  readonly eligibility: ItemEligibleState;
  readonly revisions: readonly [StoredItemRevision, ...StoredItemRevision[]];
};

type ReadStoredItemsStoreOutcome =
  | {
      readonly kind: "items";
      readonly storeEpoch: StoreEpoch;
      readonly readThrough: number;
      readonly items: readonly StoredItemWithHistory[];
      readonly coverage: readonly StoredCoverageClaim[];
    }
  | { readonly kind: "no-store"; readonly storeEpoch: StoreEpoch }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

type ReadSelectStatement = {
  readonly text: string;
  readonly bindings: readonly (string | number)[];
};

type ClausePart = {
  readonly clauses: readonly string[];
  readonly bindings: readonly (string | number)[];
};

type RetractionKeyRow = {
  readonly source: string;
  readonly id: string;
  readonly record: string | null;
  readonly party: string | null;
};

type MutableRevisionHistory = {
  readonly firstArrival: number;
  current: StoredItemRevision;
  readonly revisions: [StoredItemRevision, ...StoredItemRevision[]];
};

function sourceFilterClause(sources: readonly [string, ...string[]]): {
  readonly clause: string;
  readonly bindings: readonly string[];
} {
  if (sources.length === 1) {
    return { clause: "source = ?", bindings: [sources[0]] };
  }
  const placeholders = sources.map(() => "?").join(", ");
  return { clause: `source IN (${placeholders})`, bindings: [...sources] };
}

function coverageSubjectPart(
  formatVersion: number,
  subject: ItemSubject | null,
): ClausePart {
  if (subject === null) return { clauses: [], bindings: [] };
  if (formatVersion < 5) {
    return subject.kind === "record"
      ? { clauses: ["record = ?"], bindings: [subject.record] }
      : { clauses: [], bindings: [] };
  }
  switch (subject.kind) {
    case "record":
      return {
        clauses: ["COALESCE(record, '') = ?", "COALESCE(party, '') = ?"],
        bindings: [subject.record, ""],
      };
    case "party":
      return {
        clauses: ["COALESCE(record, '') = ?", "COALESCE(party, '') = ?"],
        bindings: ["", subject.party],
      };
    default: {
      const unhandled: never = subject;
      return unhandled;
    }
  }
}

function coverageSpanPart(
  coverage: StoredInstantSpanMilliseconds | null,
): ClausePart {
  if (coverage === null) return { clauses: [], bindings: [] };
  const clauses: string[] = [];
  const bindings: number[] = [];
  if (coverage.throughMilliseconds !== null) {
    clauses.push("from_ms < ?");
    bindings.push(coverage.throughMilliseconds);
  }
  if (coverage.fromMilliseconds !== null) {
    clauses.push("through_ms > ?");
    bindings.push(coverage.fromMilliseconds);
  }
  return { clauses, bindings };
}

export function revisionsSelectFor(
  formatVersion: number,
  sources: readonly [string, ...string[]] | null,
): ReadSelectStatement {
  const columns = revisionSelectColumnsFor(formatVersion);
  if (sources === null) {
    return {
      text: `SELECT ${columns} FROM revisions ORDER BY arrival`,
      bindings: [],
    };
  }
  const sourceFilter = sourceFilterClause(sources);
  return {
    text: `SELECT ${columns} FROM revisions WHERE ${sourceFilter.clause} ORDER BY source, id, arrival`,
    bindings: sourceFilter.bindings,
  };
}

function coverageSourcePart(
  sources: readonly [string, ...string[]] | null,
): ClausePart {
  if (sources === null) return { clauses: [], bindings: [] };
  const sourceFilter = sourceFilterClause(sources);
  return { clauses: [sourceFilter.clause], bindings: sourceFilter.bindings };
}

export function coverageSelectFor(
  formatVersion: number,
  request: StoredItemReadRequest,
): ReadSelectStatement | null {
  if (formatVersion < 5 && request.subject?.kind === "party") return null;
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  const parts = [
    coverageSourcePart(request.sources),
    coverageSubjectPart(formatVersion, request.subject),
    coverageSpanPart(request.coverage),
  ];
  const clauses = parts.flatMap((part) => part.clauses);
  const bindings = parts.flatMap((part) => part.bindings);
  const where = clauses.length === 0 ? "" : ` WHERE ${clauses.join(" AND ")}`;
  const orderBy =
    formatVersion < 5
      ? "ORDER BY source, from_ms, through_ms, record"
      : "ORDER BY source, from_ms, through_ms, COALESCE(record, ''), COALESCE(party, '')";
  return {
    text: `SELECT operation_id, source, ${subjectColumns}, from_instant, through_instant, from_ms, through_ms FROM coverage${where} ${orderBy}`,
    bindings,
  };
}

function revisionsForSources(
  database: Database,
  formatVersion: number,
  sources: readonly [string, ...string[]] | null,
): readonly StoredItemRevision[] {
  const statement = revisionsSelectFor(formatVersion, sources);
  return database
    .query<RevisionRow, (string | number)[]>(statement.text)
    .all(...statement.bindings)
    .map(revisionFromRow);
}

function retractionKeysForSources(
  database: Database,
  formatVersion: number,
  sources: readonly [string, ...string[]] | null,
): ReadonlySet<string> {
  if (formatVersion < 6) return new Set<string>();
  const rows =
    sources === null
      ? database
          .query<RetractionKeyRow, []>(
            "SELECT source, id, record, party FROM retractions ORDER BY arrival",
          )
          .all()
      : (() => {
          const sourceFilter = sourceFilterClause(sources);
          return database
            .query<RetractionKeyRow, string[]>(
              `SELECT source, id, record, party FROM retractions WHERE ${sourceFilter.clause} ORDER BY source, id`,
            )
            .all(...sourceFilter.bindings);
        })();
  const keys = new Set<string>();
  for (const row of rows) {
    requireStoredItemSubject(row.record, row.party, "retractions");
    keys.add(itemKeyOf(row.source, row.id));
  }
  return keys;
}

function coverageForRequest(
  database: Database,
  formatVersion: number,
  request: StoredItemReadRequest,
): readonly StoredCoverageClaim[] {
  const statement = coverageSelectFor(formatVersion, request);
  if (statement === null) return [];
  return database
    .query<CoverageRow, (string | number)[]>(statement.text)
    .all(...statement.bindings)
    .map(coverageClaimFromRow);
}

function matchesOccurredSpan(
  revision: StoredItemRevision,
  occurred: StoredOccurredSpan,
): boolean {
  switch (revision.eventTime.kind) {
    case "undated":
      return occurred.undated === "include";
    case "dated": {
      const occurredMilliseconds = revision.eventTime.occurredMilliseconds;
      if (
        occurred.fromMilliseconds !== null &&
        occurredMilliseconds < occurred.fromMilliseconds
      ) {
        return false;
      }
      if (
        occurred.throughMilliseconds !== null &&
        occurredMilliseconds >= occurred.throughMilliseconds
      ) {
        return false;
      }
      return true;
    }
    default: {
      const unhandled: never = revision.eventTime;
      return unhandled;
    }
  }
}

function groupRevisionsByItem(
  revisions: readonly StoredItemRevision[],
): readonly MutableRevisionHistory[] {
  const byItem = new Map<string, MutableRevisionHistory>();
  for (const revision of revisions) {
    const key = itemKeyOf(revision.source, revision.id);
    const existing = byItem.get(key);
    if (existing === undefined) {
      byItem.set(key, {
        firstArrival: revision.arrival,
        current: revision,
        revisions: [revision],
      });
    } else {
      existing.revisions.push(revision);
      existing.current = revision;
    }
  }
  return [...byItem.values()];
}

function matchesCurrentItem(
  current: StoredItemRevision,
  eligibility: ItemEligibleState,
  kindSet: ReadonlySet<string> | null,
  request: StoredItemReadRequest,
): boolean {
  if (request.eligibility === "eligible" && eligibility !== "eligible") {
    return false;
  }
  if (kindSet !== null && !kindSet.has(current.kind)) {
    return false;
  }
  if (
    request.subject !== null &&
    !equalItemSubjects(current.subject, request.subject)
  ) {
    return false;
  }
  return (
    request.occurred === null || matchesOccurredSpan(current, request.occurred)
  );
}

function groupAndFilterRevisions(
  revisions: readonly StoredItemRevision[],
  retractedKeys: ReadonlySet<string>,
  request: StoredItemReadRequest,
): readonly StoredItemWithHistory[] {
  const histories = groupRevisionsByItem(revisions);
  const kindSet = request.kinds === null ? null : new Set(request.kinds);
  const matched: (StoredItemWithHistory & { readonly firstArrival: number })[] =
    [];
  for (const entry of histories) {
    const eligibility = itemEligibleStateOf(
      entry.current.source,
      entry.current.id,
      retractedKeys,
    );
    if (!matchesCurrentItem(entry.current, eligibility, kindSet, request)) {
      continue;
    }
    matched.push({
      firstArrival: entry.firstArrival,
      current: entry.current,
      eligibility,
      revisions: entry.revisions,
    });
  }
  return matched
    .toSorted((left, right) => left.firstArrival - right.firstArrival)
    .map((entry) => ({
      current: entry.current,
      eligibility: entry.eligibility,
      revisions: entry.revisions,
    }));
}

export function readStoredItemsIn(
  selection: ItemStoreSelection,
  request: StoredItemReadRequest,
): ReadStoredItemsStoreOutcome {
  const outcome = readingStore<{
    readonly storeEpoch: StoreEpoch;
    readonly readThrough: number;
    readonly items: readonly StoredItemWithHistory[];
    readonly coverage: readonly StoredCoverageClaim[];
  }>(
    selection,
    (database) => {
      const formatVersion = storeFormatVersionOf(database);
      const storeEpoch = readStoreEpoch(database, formatVersion);
      const readThrough = readHighestArrival(database, formatVersion);
      const revisions = revisionsForSources(
        database,
        formatVersion,
        request.sources,
      );
      const retractedKeys = retractionKeysForSources(
        database,
        formatVersion,
        request.sources,
      );
      const items = groupAndFilterRevisions(revisions, retractedKeys, request);
      const coverage = coverageForRequest(database, formatVersion, request);
      return { storeEpoch, readThrough, items, coverage };
    },
    { readOnly: true },
  );
  switch (outcome.kind) {
    case "ok":
      return {
        kind: "items",
        storeEpoch: outcome.value.storeEpoch,
        readThrough: outcome.value.readThrough,
        items: outcome.value.items,
        coverage: outcome.value.coverage,
      };
    case "missing":
      return {
        kind: "no-store",
        storeEpoch: outcome.storeEpoch ?? initialStoreEpoch,
      };
    case "refused":
      return {
        kind: "refused",
        reason: outcome.reason,
        message: outcome.message,
      };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function snapshotsFromRevisions(
  revisions: readonly StoredItemRevision[],
  retractedKeys: ReadonlySet<string>,
): readonly StoredItemSnapshot[] {
  return groupRevisionsByItem(revisions).map(
    ({ current, revisions: history }) => ({
      arrival: current.arrival,
      source: current.source,
      id: current.id,
      kind: current.kind,
      subject: current.subject,
      locator: current.locator,
      eventTime: current.eventTime,
      createdAt: current.createdAt,
      due: current.due,
      completion: current.completion,
      originKey: current.originKey,
      channel: current.channel,
      text: current.text,
      refersTo: current.refersTo,
      consent: current.consent,
      arrivedAt: current.arrivedAt,
      eligibility: itemEligibleStateOf(
        current.source,
        current.id,
        retractedKeys,
      ),
      revisionCount: history.length,
    }),
  );
}

export function readStoredItemSnapshots(
  selection: ItemStoreSelection,
): ReadStoredItemsSnapshotOutcome {
  const outcome = readingStore<ReadStoredItemsSnapshotOutcome>(
    selection,
    (database) => {
      const formatVersion = storeFormatVersionOf(database);
      const revisions = revisionsIn(database, formatVersion);
      const retractions = retractionsIn(database, formatVersion);
      return {
        kind: "items",
        formatVersion,
        storeEpoch: readStoreEpoch(database, formatVersion),
        readThrough: readHighestArrival(database, formatVersion),
        items: snapshotsFromRevisions(revisions, retractionKeysOf(retractions)),
      };
    },
    { readOnly: true },
  );
  return optionalStoreReadOutcome(outcome);
}
