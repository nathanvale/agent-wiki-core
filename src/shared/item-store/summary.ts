import type { Database } from "bun:sqlite";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import type { StoreSummaryLatestPush } from "../../ingestion/summary/rules.ts";
import {
  readingStore,
  refuseStoreLayout,
  storeFormatVersionOf,
  optionalStoreReadOutcome,
} from "./database.ts";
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
  partyKeyItemsIn,
  readRecordMarksInStore,
} from "./read.ts";
import type { StoredPartyKeyItem, StoredRecordMark } from "./read.ts";
import { readHighestArrival, readStoreEpoch } from "./retractions.ts";

type StoredSummaryCoverage = {
  readonly source: string;
  readonly record: string;
  readonly coveredTo: string;
  readonly coverageGaps: readonly {
    readonly from: string;
    readonly through: string;
  }[];
};

type StoredSummarySourcePartyKeys = {
  readonly source: string;
  readonly partyKeys: readonly PartyKey[];
};

type StoredItemStoreSummary = {
  readonly formatVersion: number;
  readonly storeEpoch: StoreEpoch;
  readonly counts: {
    readonly items: number;
    readonly itemRevisions: number;
    readonly retractions: number;
    readonly pushReceipts: number;
  };
  readonly readThrough: number;
  readonly latestPush: StoreSummaryLatestPush | null;
  readonly recordMarks: readonly StoredRecordMark[];
  readonly coverage: readonly StoredSummaryCoverage[];
  readonly partyKeyItems: readonly StoredPartyKeyItem[];
  readonly partyKeysBySource: readonly StoredSummarySourcePartyKeys[];
};

type ItemStoreSummaryOutcome =
  | { readonly kind: "summary"; readonly summary: StoredItemStoreSummary }
  | { readonly kind: "no-store"; readonly storeEpoch: StoreEpoch }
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

function readLatestPush(
  database: Database,
  formatVersion: number,
): StoreSummaryLatestPush | null {
  const selectColumns =
    formatVersion >= 6
      ? "arrived_at, batch_fingerprint, added, revised, unchanged, retracted, retractions_unchanged"
      : formatVersion >= 4
        ? "arrived_at, batch_fingerprint, added, revised, unchanged, 0 AS retracted, 0 AS retractions_unchanged"
        : "NULL AS arrived_at, batch_fingerprint, added, revised, unchanged, 0 AS retracted, 0 AS retractions_unchanged";
  const receipt = database
    .query<
      {
        arrived_at: string | null;
        batch_fingerprint: string | null;
        added: number | null;
        revised: number | null;
        unchanged: number | null;
        retracted: number | null;
        retractions_unchanged: number | null;
      },
      []
    >(`SELECT ${selectColumns} FROM receipts ORDER BY sequence DESC LIMIT 1`)
    .get();
  if (receipt === null) return null;
  const arrivedAt =
    receipt.arrived_at === null
      ? null
      : formatUtcIso(instantMilliseconds(receipt.arrived_at));
  const clearedFields = [
    receipt.batch_fingerprint,
    receipt.added,
    receipt.revised,
    receipt.unchanged,
    receipt.retracted,
    receipt.retractions_unchanged,
  ];
  if (clearedFields.every((value) => value === null)) {
    return { kind: "cleared", arrivedAt };
  }
  if (
    receipt.batch_fingerprint === null ||
    receipt.added === null ||
    receipt.revised === null ||
    receipt.unchanged === null ||
    receipt.retracted === null ||
    receipt.retractions_unchanged === null
  ) {
    refuseStoreLayout(
      'the store table "receipts" holds a partially cleared receipt',
    );
  }
  return {
    kind: "recorded",
    arrivedAt,
    added: receipt.added,
    revised: receipt.revised,
    unchanged: receipt.unchanged,
  };
}

function collectPartyKeysBySource(
  claims: ReturnType<typeof coverageClaimsIn>,
  partyKeyItems: readonly StoredPartyKeyItem[],
): readonly StoredSummarySourcePartyKeys[] {
  const bySource = new Map<string, Set<PartyKey>>();
  for (const claim of claims) {
    if (claim.subject.kind !== "party") continue;
    const keys = bySource.get(claim.source) ?? new Set<PartyKey>();
    keys.add(claim.subject.party);
    bySource.set(claim.source, keys);
  }
  for (const item of partyKeyItems) {
    const keys = bySource.get(item.source) ?? new Set<PartyKey>();
    keys.add(item.subject.party);
    bySource.set(item.source, keys);
  }
  return [...bySource.entries()]
    .toSorted(([left], [right]) => textOrder(left, right))
    .map(([source, keys]) => ({ source, partyKeys: [...keys] }));
}

function readCoverageSummary(
  claims: ReturnType<typeof coverageClaimsIn>,
): readonly StoredSummaryCoverage[] {
  const pairs = new Map<
    string,
    { readonly source: string; readonly record: string }
  >();
  for (const claim of claims) {
    if (claim.subject.kind !== "record") continue;
    const key = `${claim.source}\0${claim.subject.record}`;
    if (!pairs.has(key)) {
      pairs.set(key, { source: claim.source, record: claim.subject.record });
    }
  }
  const sortedPairs = [...pairs.values()].toSorted(
    (left, right) =>
      textOrder(left.source, right.source) ||
      textOrder(left.record, right.record),
  );
  const entries: StoredSummaryCoverage[] = [];
  for (const pair of sortedPairs) {
    const spans = coveredSpans(claims, pair.source, {
      kind: "record",
      record: pair.record,
    });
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
        const storeEpoch = readStoreEpoch(database, formatVersion);
        const items = querySingleCount(
          database,
          "SELECT COUNT(*) AS count FROM (SELECT 1 FROM revisions GROUP BY source, id)",
        );
        const itemRevisions = querySingleCount(
          database,
          "SELECT COUNT(*) AS count FROM revisions",
        );
        const retractions =
          formatVersion < 6
            ? 0
            : querySingleCount(
                database,
                "SELECT COUNT(*) AS count FROM retractions",
              );
        const pushReceipts = querySingleCount(
          database,
          "SELECT COUNT(*) AS count FROM receipts",
        );
        const readThrough = readHighestArrival(database, formatVersion);
        options.afterReadThrough?.();
        const claims = coverageClaimsIn(database, formatVersion);
        const partyKeyItems = partyKeyItemsIn(database, formatVersion);
        return {
          kind: "summary",
          summary: {
            formatVersion,
            storeEpoch,
            counts: { items, itemRevisions, retractions, pushReceipts },
            readThrough,
            latestPush: readLatestPush(database, formatVersion),
            recordMarks,
            coverage: readCoverageSummary(claims),
            partyKeyItems,
            partyKeysBySource: collectPartyKeysBySource(claims, partyKeyItems),
          },
        };
      });
      return readSummary.deferred();
    },
  );
  return optionalStoreReadOutcome(outcome);
}
