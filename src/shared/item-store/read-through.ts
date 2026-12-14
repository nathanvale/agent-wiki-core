import type { Database } from "bun:sqlite";
import {
  type StoreArrival,
  parseStoreArrival,
} from "../generated-blocks/rules.ts";
import { readingStore, storeFormatVersionOf } from "./database.ts";
import type { StoreRefusalReason } from "./rules.ts";
import type { ItemStoreSelection } from "./identity.ts";
import { storedItemEventTimeOf } from "./item-state.ts";
import type { ItemEventTime } from "./item-state.ts";
import {
  type ItemSubject,
  itemKeyOf,
  requireStoredItemSubject,
  resolveItemSubjects,
} from "./item-subject.ts";
import { type PeopleListRow, readPeopleList } from "./people-list.ts";
import { readHighestArrival } from "./retractions.ts";
import type { StoreReadThroughItem } from "./rules.ts";

export type StoreReadThroughOutcome =
  | {
      readonly kind: "ready";
      readonly currentReadThrough: StoreArrival;
      readonly items: readonly StoreReadThroughItem[];
    }
  | {
      readonly kind: "store-behind";
      readonly currentReadThrough: StoreArrival;
    }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason | "people-list";
      readonly message: string;
    };

type RawRevisionRow = {
  readonly arrival: number;
  readonly source: string;
  readonly id: string;
  readonly kind: string;
  readonly record: string | null;
  readonly party: string | null;
  readonly locator: string;
  readonly occurred: string | null;
  readonly occurred_ms: number | null;
};

type RawRetractionRow = {
  readonly source: string;
  readonly id: string;
};

type StoredRevisionPoint = {
  readonly arrival: StoreArrival;
  readonly source: string;
  readonly id: string;
  readonly kind: string;
  readonly subject: ItemSubject;
  readonly locator: string;
  readonly eventTime: ItemEventTime;
};

type DatedRevisionPoint = StoredRevisionPoint & {
  readonly occurredMilliseconds: number;
};

const zeroArrival: StoreArrival = (() => {
  const parsed = parseStoreArrival(0);
  if (parsed === null) throw new Error("Failed to parse zero store arrival.");
  return parsed;
})();

function queryRevisionsThrough(
  database: Database,
  formatVersion: number,
  maxArrival: StoreArrival,
): readonly StoredRevisionPoint[] {
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  const rows = database
    .query<RawRevisionRow, [number]>(
      `SELECT arrival, source, id, kind, ${subjectColumns}, locator, occurred, occurred_ms FROM revisions WHERE arrival <= ? ORDER BY arrival`,
    )
    .all(maxArrival);
  return rows.flatMap((row): readonly StoredRevisionPoint[] => {
    const arrival = parseStoreArrival(row.arrival);
    if (arrival === null) return [];
    const eventTime = storedItemEventTimeOf({
      occurred: row.occurred,
      occurred_ms: row.occurred_ms,
      party: row.party,
    });
    return [
      {
        arrival,
        source: row.source,
        id: row.id,
        kind: row.kind,
        subject: requireStoredItemSubject(row.record, row.party, "revisions"),
        locator: row.locator,
        eventTime,
      },
    ];
  });
}

function queryRetractedKeysThrough(
  database: Database,
  formatVersion: number,
  maxArrival: StoreArrival,
): ReadonlySet<string> {
  if (formatVersion < 6) return new Set();
  const rows = database
    .query<RawRetractionRow, [number]>(
      "SELECT source, id FROM retractions WHERE arrival <= ?",
    )
    .all(maxArrival);
  return new Set(rows.map((row) => itemKeyOf(row.source, row.id)));
}

function resolveEligibleItems(input: {
  readonly revisions: readonly StoredRevisionPoint[];
  readonly retractedKeys: ReadonlySet<string>;
  readonly peopleListRows: readonly PeopleListRow[];
}): readonly StoreReadThroughItem[] {
  const latestByKey = new Map<string, StoredRevisionPoint>();
  for (const revision of input.revisions) {
    latestByKey.set(itemKeyOf(revision.source, revision.id), revision);
  }
  const eligible: DatedRevisionPoint[] = [];
  for (const [key, revision] of latestByKey) {
    if (input.retractedKeys.has(key)) continue;
    if (revision.eventTime.kind !== "dated") continue;
    eligible.push({
      ...revision,
      occurredMilliseconds: revision.eventTime.occurredMilliseconds,
    });
  }
  const resolvedItems: StoreReadThroughItem[] = [];
  for (const { item, resolution } of resolveItemSubjects(
    eligible,
    input.peopleListRows,
  )) {
    if (resolution.kind === "unlinked") continue;
    resolvedItems.push({
      source: item.source,
      record: resolution.record,
      kind: item.kind,
      locator: item.locator,
      occurredMilliseconds: item.occurredMilliseconds,
      arrival: item.arrival,
    });
  }
  return resolvedItems;
}

function readPeopleListRows(
  wikiRoot: string,
  supplied?: readonly PeopleListRow[],
):
  | { readonly ok: true; readonly rows: readonly PeopleListRow[] }
  | { readonly ok: false; readonly message: string } {
  if (supplied !== undefined) return { ok: true, rows: supplied };
  const outcome = readPeopleList(wikiRoot);
  return outcome.ok
    ? { ok: true, rows: outcome.rows }
    : { ok: false, message: outcome.message };
}

export function readStoreItemsThrough(input: {
  readonly selection: ItemStoreSelection;
  readonly wikiRoot: string;
  readonly maxArrival: StoreArrival;
  readonly peopleListRows?: readonly PeopleListRow[];
}): StoreReadThroughOutcome {
  const people = readPeopleListRows(input.wikiRoot, input.peopleListRows);
  if (!people.ok) {
    return { kind: "refused", reason: "people-list", message: people.message };
  }
  const outcome = readingStore<StoreReadThroughOutcome>(
    input.selection,
    (database) => {
      const formatVersion = storeFormatVersionOf(database);
      const rawReadThrough = readHighestArrival(database, formatVersion);
      const currentReadThrough =
        parseStoreArrival(rawReadThrough) ?? zeroArrival;
      if (currentReadThrough < input.maxArrival) {
        return { kind: "store-behind", currentReadThrough };
      }
      const revisions = queryRevisionsThrough(
        database,
        formatVersion,
        input.maxArrival,
      );
      const retractedKeys = queryRetractedKeysThrough(
        database,
        formatVersion,
        input.maxArrival,
      );
      return {
        kind: "ready",
        currentReadThrough,
        items: resolveEligibleItems({
          revisions,
          retractedKeys,
          peopleListRows: people.rows,
        }),
      };
    },
    { readOnly: true },
  );
  if (outcome.kind === "missing") {
    return input.maxArrival === 0
      ? { kind: "ready", currentReadThrough: zeroArrival, items: [] }
      : { kind: "store-behind", currentReadThrough: zeroArrival };
  }
  if (outcome.kind === "refused") {
    return {
      kind: "refused",
      reason: outcome.reason,
      message: outcome.message,
    };
  }
  return outcome.value;
}
