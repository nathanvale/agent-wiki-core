import type { Database } from "bun:sqlite";
import { readingStore, storeFormatVersionOf } from "./database.ts";
import type { StoreRefusalReason } from "./database.ts";
import {
  formatInstantInOffset,
  instantMilliseconds,
  textOrder,
} from "./fingerprints.ts";
import type { ItemStoreSelection } from "./identity.ts";
import {
  coverageClaimsIn,
  coverageGapsBetween,
  coveredSpans,
  readRecordMarksInStore,
} from "./read.ts";
import type { StoredRecordMark } from "./read.ts";

type StoredSummaryLatestPush = {
  readonly arrivedAt: string | null;
  readonly added: number;
  readonly revised: number;
  readonly unchanged: number;
};

type StoredSummaryCoverage = {
  readonly source: string;
  readonly record: string;
  readonly coveredTo: string;
  readonly coverageGaps: readonly {
    readonly from: string;
    readonly through: string;
  }[];
};

type StoredItemStoreSummary = {
  readonly formatVersion: number;
  readonly counts: {
    readonly items: number;
    readonly itemRevisions: number;
    readonly pushReceipts: number;
  };
  readonly readThrough: number;
  readonly latestPush: StoredSummaryLatestPush | null;
  readonly recordMarks: readonly StoredRecordMark[];
  readonly coverage: readonly StoredSummaryCoverage[];
};

type ItemStoreSummaryOutcome =
  | { readonly kind: "summary"; readonly summary: StoredItemStoreSummary }
  | { readonly kind: "no-store" }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

function formatUtcIso(milliseconds: number): string {
  return formatInstantInOffset(milliseconds, "Z");
}

function querySingleCount(database: Database, sql: string): number {
  const row = database.query<{ count: number }, []>(sql).get();
  return row?.count ?? 0;
}

function queryReadThrough(database: Database): number {
  const row = database
    .query<{ read_through: number }, []>(
      "SELECT COALESCE(MAX(arrival), 0) AS read_through FROM revisions",
    )
    .get();
  return row?.read_through ?? 0;
}

function readLatestPush(
  database: Database,
  formatVersion: number,
): StoredSummaryLatestPush | null {
  if (formatVersion < 4) {
    const receipt = database
      .query<
        {
          added: number;
          revised: number;
          unchanged: number;
        },
        []
      >(
        "SELECT added, revised, unchanged FROM receipts ORDER BY sequence DESC LIMIT 1",
      )
      .get();
    if (receipt === null) return null;
    return {
      arrivedAt: null,
      added: receipt.added,
      revised: receipt.revised,
      unchanged: receipt.unchanged,
    };
  }
  const receipt = database
    .query<
      {
        arrived_at: string | null;
        added: number;
        revised: number;
        unchanged: number;
      },
      []
    >(
      "SELECT arrived_at, added, revised, unchanged FROM receipts ORDER BY sequence DESC LIMIT 1",
    )
    .get();
  if (receipt === null) return null;
  const arrivedAt =
    receipt.arrived_at === null
      ? null
      : formatUtcIso(instantMilliseconds(receipt.arrived_at));
  return {
    arrivedAt,
    added: receipt.added,
    revised: receipt.revised,
    unchanged: receipt.unchanged,
  };
}

function readCoverageSummary(
  database: Database,
): readonly StoredSummaryCoverage[] {
  const claims = coverageClaimsIn(database);
  const pairs = new Map<
    string,
    { readonly source: string; readonly record: string }
  >();
  for (const claim of claims) {
    const key = `${claim.source}\0${claim.record}`;
    if (!pairs.has(key)) {
      pairs.set(key, { source: claim.source, record: claim.record });
    }
  }
  const sortedPairs = [...pairs.values()].toSorted(
    (left, right) =>
      textOrder(left.source, right.source) ||
      textOrder(left.record, right.record),
  );
  const entries: StoredSummaryCoverage[] = [];
  for (const pair of sortedPairs) {
    const spans = coveredSpans(claims, pair.source, pair.record);
    const latest = spans.at(-1);
    if (latest === undefined) continue;
    entries.push({
      source: pair.source,
      record: pair.record,
      coveredTo: formatUtcIso(latest.throughMilliseconds),
      coverageGaps: coverageGapsBetween(spans).map((gap) => ({
        from: formatUtcIso(gap.fromMilliseconds),
        through: formatUtcIso(gap.throughMilliseconds),
      })),
    });
  }
  return entries;
}

type ReadItemStoreSummaryOptions = {
  readonly afterReadThrough?: () => void;
};

export function readItemStoreSummary(
  selection: ItemStoreSelection,
  options: ReadItemStoreSummaryOptions = {},
): ItemStoreSummaryOutcome {
  const outcome = readingStore<ItemStoreSummaryOutcome>(
    selection,
    (database) => {
      const readSummary = database.transaction((): ItemStoreSummaryOutcome => {
        const marksOutcome = readRecordMarksInStore(database);
        if (marksOutcome.kind === "refused") return marksOutcome;
        const recordMarks =
          marksOutcome.kind === "marks" ? marksOutcome.marks : [];
        const formatVersion = storeFormatVersionOf(database);
        const items = querySingleCount(
          database,
          "SELECT COUNT(*) AS count FROM (SELECT 1 FROM revisions GROUP BY source, id)",
        );
        const itemRevisions = querySingleCount(
          database,
          "SELECT COUNT(*) AS count FROM revisions",
        );
        const pushReceipts = querySingleCount(
          database,
          "SELECT COUNT(*) AS count FROM receipts",
        );
        const readThrough = queryReadThrough(database);
        options.afterReadThrough?.();
        return {
          kind: "summary",
          summary: {
            formatVersion,
            counts: { items, itemRevisions, pushReceipts },
            readThrough,
            latestPush: readLatestPush(database, formatVersion),
            recordMarks,
            coverage: readCoverageSummary(database),
          },
        };
      });
      return readSummary.deferred();
    },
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
