import type { Database } from "bun:sqlite";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import type { StoreSummaryLatestPush } from "../../ingestion/summary/rules.ts";
import {
  readingStore,
  storeFormatVersionOf,
  optionalStoreReadOutcome,
} from "./database.ts";
import type { StoreRefusalReason } from "./rules.ts";
import { formatInstantInOffset, instantMilliseconds } from "./fingerprints.ts";
import { textOrder } from "../text/rules.ts";
import type { ItemStoreSelection } from "./identity.ts";
import {
  coverageClaimsIn,
  coverageGapsBetween,
  coveredSpans,
  partyKeyItemsIn,
} from "./read.ts";
import type { StoredPartyKeyItem, StoredRecordMark } from "./read.ts";
import { readLatestPushReceipt } from "./receipts.ts";
import { readStoredRecordMarks } from "./record-marks.ts";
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
  readonly nonOwnWordsTextRows: number;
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

function countNonOwnWordsTextRows(input: {
  readonly database: Database;
  readonly formatVersion: number;
  readonly ownWordsSource: string | undefined;
}): number {
  const notRetracted =
    input.formatVersion < 6
      ? ""
      : " AND NOT EXISTS (SELECT 1 FROM retractions AS ret WHERE ret.source = r.source AND ret.id = r.id)";
  const baseQuery = `SELECT COUNT(*) AS count FROM revisions AS r JOIN (SELECT source, id, MAX(arrival) AS arrival FROM revisions GROUP BY source, id) AS latest ON r.source = latest.source AND r.id = latest.id AND r.arrival = latest.arrival WHERE r.text IS NOT NULL${notRetracted}`;
  if (input.ownWordsSource === undefined) {
    return (
      input.database.query<{ count: number }, []>(baseQuery).get()?.count ?? 0
    );
  }
  return (
    input.database
      .query<{ count: number }, [string]>(`${baseQuery} AND r.source != ?`)
      .get(input.ownWordsSource)?.count ?? 0
  );
}

function summaryLatestPush(
  database: Database,
  formatVersion: number,
): StoreSummaryLatestPush | null {
  const receipt = readLatestPushReceipt(database, formatVersion);
  if (receipt === null) return null;
  const arrivedAt =
    receipt.arrivedAt === null
      ? null
      : formatUtcIso(instantMilliseconds(receipt.arrivedAt));
  if (receipt.kind === "cleared") {
    return { kind: "cleared", arrivedAt };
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
  readonly ownWordsSource?: string;
  readonly readOnly?: boolean;
};

export function readItemStoreSummary(
  selection: ItemStoreSelection,
  options: ReadItemStoreSummaryOptions = {},
): ItemStoreSummaryOutcome {
  const outcome = readingStore<ItemStoreSummaryOutcome>(
    selection,
    (database) => {
      const readSummary = database.transaction((): ItemStoreSummaryOutcome => {
        const marksOutcome = readStoredRecordMarks(database);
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
        const nonOwnWordsTextRows = countNonOwnWordsTextRows({
          database,
          formatVersion,
          ownWordsSource: options.ownWordsSource,
        });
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
            nonOwnWordsTextRows,
            readThrough,
            latestPush: summaryLatestPush(database, formatVersion),
            recordMarks,
            coverage: readCoverageSummary(claims),
            partyKeyItems,
            partyKeysBySource: collectPartyKeysBySource(claims, partyKeyItems),
          },
        };
      });
      return readSummary.deferred();
    },
    options.readOnly === undefined ? {} : { readOnly: options.readOnly },
  );
  return optionalStoreReadOutcome(outcome);
}
