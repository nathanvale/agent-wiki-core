import type { Database } from "bun:sqlite";
import {
  type StoreArrival,
  parseStoreArrival,
} from "../generated-blocks/rules.ts";
import {
  type StoreRefusalReason,
  readingStore,
  storeFormatVersionOf,
} from "./database.ts";
import type { ItemStoreSelection } from "./identity.ts";
import {
  type ItemSubject,
  itemKeyOf,
  requireStoredItemSubject,
  resolveItemSubjects,
} from "./item-subject.ts";
import { type PeopleListRow, readPeopleList } from "./people-list.ts";
import { readHighestArrival } from "./retractions.ts";
import type { StoreReadThroughItem } from "./rules.ts";

type StoreReadThroughOutcome =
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

export type StoreReadThroughSnapshot =
  | {
      readonly kind: "loaded";
      readonly currentReadThrough: StoreArrival;
      readonly itemsThrough: (
        maxArrival: StoreArrival,
      ) => StoreReadThroughOutcome;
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
  readonly occurred_ms: number;
};

type RawRetractionRow = {
  readonly source: string;
  readonly id: string;
  readonly arrival: number;
};

type StoredRevisionPoint = {
  readonly arrival: StoreArrival;
  readonly source: string;
  readonly id: string;
  readonly kind: string;
  readonly subject: ItemSubject;
  readonly locator: string;
  readonly occurredMilliseconds: number;
};

type StoredRetractionPoint = {
  readonly key: string;
  readonly arrival: number;
};

const zeroArrival: StoreArrival = (() => {
  const parsed = parseStoreArrival(0);
  if (parsed === null) throw new Error("Failed to parse zero store arrival.");
  return parsed;
})();

function queryRevisions(
  database: Database,
  formatVersion: number,
  maxArrival: number | null,
): readonly StoredRevisionPoint[] {
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  const rows: RawRevisionRow[] =
    maxArrival === null
      ? database
          .query<RawRevisionRow, []>(
            `SELECT arrival, source, id, kind, ${subjectColumns}, locator, occurred_ms FROM revisions ORDER BY arrival`,
          )
          .all()
      : database
          .query<RawRevisionRow, [number]>(
            `SELECT arrival, source, id, kind, ${subjectColumns}, locator, occurred_ms FROM revisions WHERE arrival <= ? ORDER BY arrival`,
          )
          .all(maxArrival);
  return rows.flatMap((row): readonly StoredRevisionPoint[] => {
    const arrival = parseStoreArrival(row.arrival);
    if (arrival === null) return [];
    return [
      {
        arrival,
        source: row.source,
        id: row.id,
        kind: row.kind,
        subject: requireStoredItemSubject(row.record, row.party, "revisions"),
        locator: row.locator,
        occurredMilliseconds: row.occurred_ms,
      },
    ];
  });
}

function queryRetractions(
  database: Database,
  formatVersion: number,
  maxArrival: number | null,
): readonly StoredRetractionPoint[] {
  if (formatVersion < 6) return [];
  const rows: RawRetractionRow[] =
    maxArrival === null
      ? database
          .query<RawRetractionRow, []>(
            "SELECT source, id, arrival FROM retractions",
          )
          .all()
      : database
          .query<RawRetractionRow, [number]>(
            "SELECT source, id, arrival FROM retractions WHERE arrival <= ?",
          )
          .all(maxArrival);
  return rows.map((row) => ({
    key: itemKeyOf(row.source, row.id),
    arrival: row.arrival,
  }));
}

function resolveAtArrival(input: {
  readonly revisions: readonly StoredRevisionPoint[];
  readonly retractions: readonly StoredRetractionPoint[];
  readonly peopleListRows: readonly PeopleListRow[];
  readonly maxArrival: StoreArrival;
}): readonly StoreReadThroughItem[] {
  const retractedKeys = new Set<string>();
  for (const retraction of input.retractions) {
    if (retraction.arrival <= input.maxArrival) {
      retractedKeys.add(retraction.key);
    }
  }
  const latestByKey = new Map<string, StoredRevisionPoint>();
  for (const revision of input.revisions) {
    if (revision.arrival > input.maxArrival) break;
    latestByKey.set(itemKeyOf(revision.source, revision.id), revision);
  }
  const eligible: StoredRevisionPoint[] = [];
  for (const [key, revision] of latestByKey) {
    if (!retractedKeys.has(key)) {
      eligible.push(revision);
    }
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
      const revisions = queryRevisions(
        database,
        formatVersion,
        input.maxArrival,
      );
      const retractions = queryRetractions(
        database,
        formatVersion,
        input.maxArrival,
      );
      return {
        kind: "ready",
        currentReadThrough,
        items: resolveAtArrival({
          revisions,
          retractions,
          peopleListRows: people.rows,
          maxArrival: input.maxArrival,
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

export function readStoreSnapshotThrough(input: {
  readonly selection: ItemStoreSelection;
  readonly wikiRoot: string;
  readonly peopleListRows?: readonly PeopleListRow[];
}): StoreReadThroughSnapshot {
  const people = readPeopleListRows(input.wikiRoot, input.peopleListRows);
  if (!people.ok) {
    return { kind: "refused", reason: "people-list", message: people.message };
  }
  const outcome = readingStore(
    input.selection,
    (database) => {
      const formatVersion = storeFormatVersionOf(database);
      const rawReadThrough = readHighestArrival(database, formatVersion);
      const currentReadThrough =
        parseStoreArrival(rawReadThrough) ?? zeroArrival;
      const revisions = queryRevisions(database, formatVersion, null);
      const retractions = queryRetractions(database, formatVersion, null);
      return { currentReadThrough, revisions, retractions };
    },
    { readOnly: true },
  );
  if (outcome.kind === "missing") {
    return {
      kind: "loaded",
      currentReadThrough: zeroArrival,
      itemsThrough: (maxArrival) =>
        maxArrival === 0
          ? { kind: "ready", currentReadThrough: zeroArrival, items: [] }
          : { kind: "store-behind", currentReadThrough: zeroArrival },
    };
  }
  if (outcome.kind === "refused") {
    return {
      kind: "refused",
      reason: outcome.reason,
      message: outcome.message,
    };
  }
  const { currentReadThrough, revisions, retractions } = outcome.value;
  return {
    kind: "loaded",
    currentReadThrough,
    itemsThrough: (maxArrival) => {
      if (currentReadThrough < maxArrival) {
        return { kind: "store-behind", currentReadThrough };
      }
      return {
        kind: "ready",
        currentReadThrough,
        items: resolveAtArrival({
          revisions,
          retractions,
          peopleListRows: people.rows,
          maxArrival,
        }),
      };
    },
  };
}
