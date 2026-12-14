import type { Database } from "bun:sqlite";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import { blockEntriesIn, pendingPublicationsIn } from "./blocks.ts";
import type { StoredBlockEntry, StoredPendingPublication } from "./blocks.ts";
import type { StoredCoverageClaim } from "./coverage.ts";
export {
  coverageGapsBetween,
  coveredSpans,
  coveredSpansForRecord,
} from "./coverage.ts";
export type { StoredCoverageClaim } from "./coverage.ts";
import {
  readingStore,
  refuseStoreLayout,
  storeFormatVersionOf,
  optionalStoreReadOutcome,
} from "./database.ts";
import type { StoreOutcome } from "./database.ts";
import { instantMilliseconds } from "./fingerprints.ts";
import type { ItemStoreSelection } from "./identity.ts";
import type { OriginKey } from "../../ingestion/origin-key/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import { parsePartyKey } from "../../ingestion/party-key/rules.ts";
import { storedItemConsentOf } from "./item-consent.ts";
import type { StoredItemConsent } from "./item-consent.ts";
import { storedItemEventTimeOf, storedItemStateOf } from "./item-state.ts";
import type {
  ItemCompletionState,
  ItemDueState,
  ItemEventTime,
  StoredItemInstant,
} from "./item-state.ts";
import { itemKeyOf, requireStoredItemSubject } from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";
import { arrivedLate } from "./late-item.ts";
import { readStoredRecordMarks } from "./record-marks.ts";
import {
  itemEligibleStateOf,
  readHighestArrival,
  readStoreEpoch,
  retractionKeysOf,
  retractionsIn,
} from "./retractions.ts";
import type { ItemEligibleState, StoredRetraction } from "./retractions.ts";
import type { StoreRefusalReason } from "./rules.ts";

export type StoredItemRevision = {
  readonly arrival: number;
  readonly source: string;
  readonly id: string;
  readonly fingerprint: string;
  readonly kind: string;
  readonly subject: ItemSubject;
  readonly locator: string;
  readonly eventTime: ItemEventTime;
  readonly createdAt: StoredItemInstant | null;
  readonly due: ItemDueState | null;
  readonly completion: ItemCompletionState | null;
  readonly originKey: OriginKey | null;
  readonly channel: string | null;
  readonly text: string | null;
  readonly refersTo: { readonly from: string; readonly through: string } | null;
  readonly consent: StoredItemConsent;
  readonly arrivedAt: string;
  readonly operationId: string;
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
  readonly eligibility: ItemEligibleState;
};

export type EventTimeItem = CurrentItemRevision & {
  readonly eventTime: {
    readonly kind: "dated";
    readonly occurred: string;
    readonly occurredMilliseconds: number;
  };
  readonly occurred: string;
  readonly occurredMilliseconds: number;
};

export function eventTimeCurrentItems(
  items: readonly CurrentItemRevision[],
): readonly EventTimeItem[] {
  const withEventTime: EventTimeItem[] = [];
  for (const item of items) {
    if (item.eventTime.kind !== "dated") continue;
    withEventTime.push({
      ...item,
      eventTime: item.eventTime,
      occurred: item.eventTime.occurred,
      occurredMilliseconds: item.eventTime.occurredMilliseconds,
    });
  }
  return withEventTime;
}

export type RecordMark = "filed" | "unfiled";

export type StoredRecordMark = {
  readonly record: string;
  readonly mark: RecordMark;
  readonly itemCount: number;
};

export type RecordMarksOutcome =
  | {
      readonly kind: "marks";
      readonly marks: readonly StoredRecordMark[];
      readonly partyKeyItems: readonly StoredPartyKeyItem[];
    }
  | { readonly kind: "no-store"; readonly storeEpoch: StoreEpoch }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

export type ItemStoreContents = {
  readonly formatVersion: number;
  readonly storeEpoch: StoreEpoch;
  readonly revisions: readonly StoredItemRevision[];
  readonly retractions: readonly StoredRetraction[];
  readonly retractionCount: number;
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

export type RevisionRow = {
  readonly arrival: number;
  readonly source: string;
  readonly id: string;
  readonly fingerprint: string;
  readonly kind: string;
  readonly record: string | null;
  readonly party: string | null;
  readonly locator: string;
  readonly occurred: string | null;
  readonly occurred_ms: number | null;
  readonly created_at: string | null;
  readonly created_at_ms: number | null;
  readonly due_day: string | null;
  readonly due_at: string | null;
  readonly due_at_ms: number | null;
  readonly completion_kind: string | null;
  readonly completion_at: string | null;
  readonly completion_at_ms: number | null;
  readonly origin_key: string | null;
  readonly channel: string | null;
  readonly text: string | null;
  readonly refers_to_from: string | null;
  readonly refers_to_through: string | null;
  readonly consent_from: string | null;
  readonly consent_recorded: string | null;
  readonly consent_reference: string | null;
  readonly arrived_at: string;
  readonly operation_id: string;
};

export type CoverageRow = {
  readonly operation_id: string;
  readonly source: string;
  readonly record: string | null;
  readonly party: string | null;
  readonly from_instant: string;
  readonly through_instant: string;
  readonly from_ms: number;
  readonly through_ms: number;
};

export function revisionSelectColumnsFor(formatVersion: number): string {
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  const consentColumns =
    formatVersion < 7
      ? "NULL AS consent_from, NULL AS consent_recorded, NULL AS consent_reference"
      : "consent_from, consent_recorded, consent_reference";
  const stateColumns =
    formatVersion < 9
      ? "NULL AS created_at, NULL AS created_at_ms, NULL AS due_day, NULL AS due_at, NULL AS due_at_ms, NULL AS completion_kind, NULL AS completion_at, NULL AS completion_at_ms, NULL AS origin_key"
      : "created_at, created_at_ms, due_day, due_at, due_at_ms, completion_kind, completion_at, completion_at_ms, origin_key";
  return `arrival, source, id, fingerprint, kind, ${subjectColumns}, locator, occurred, occurred_ms, ${stateColumns}, channel, text, refers_to_from, refers_to_through, ${consentColumns}, arrived_at, operation_id`;
}

export function revisionFromRow(row: RevisionRow): StoredItemRevision {
  const eventTime = storedItemEventTimeOf({
    occurred: row.occurred,
    occurred_ms: row.occurred_ms,
    party: row.party,
  });
  const state = storedItemStateOf(row);
  if ((row.refers_to_from === null) !== (row.refers_to_through === null)) {
    refuseStoreLayout(
      'the store table "revisions" holds a mismatched refersTo span',
    );
  }
  return {
    arrival: row.arrival,
    source: row.source,
    id: row.id,
    fingerprint: row.fingerprint,
    kind: row.kind,
    subject: requireStoredItemSubject(row.record, row.party, "revisions"),
    locator: row.locator,
    eventTime,
    createdAt: state.createdAt,
    due: state.due,
    completion: state.completion,
    originKey: state.originKey,
    channel: row.channel,
    text: row.text,
    refersTo:
      row.refers_to_from !== null && row.refers_to_through !== null
        ? { from: row.refers_to_from, through: row.refers_to_through }
        : null,
    consent: storedItemConsentOf({
      consent_from: row.consent_from,
      consent_recorded: row.consent_recorded,
      consent_reference: row.consent_reference,
    }),
    arrivedAt: row.arrived_at,
    operationId: row.operation_id,
  };
}

export function revisionsIn(
  itemStore: Database,
  formatVersion: number,
): StoredItemRevision[] {
  const columns = revisionSelectColumnsFor(formatVersion);
  return itemStore
    .query<RevisionRow, []>(`SELECT ${columns} FROM revisions ORDER BY arrival`)
    .all()
    .map(revisionFromRow);
}

export function coverageClaimFromRow(row: CoverageRow): StoredCoverageClaim {
  return {
    operationId: row.operation_id,
    source: row.source,
    subject: requireStoredItemSubject(row.record, row.party, "coverage"),
    from: row.from_instant,
    through: row.through_instant,
    fromMilliseconds: row.from_ms,
    throughMilliseconds: row.through_ms,
  };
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
    .map(coverageClaimFromRow);
}

type PartyKeyItemRow = {
  readonly source: string;
  readonly id: string;
  readonly party: string;
  readonly occurred: string | null;
  readonly occurred_ms: number | null;
};

export function partyKeyItemsIn(
  itemStore: Database,
  formatVersion: number = storeFormatVersionOf(itemStore),
): readonly StoredPartyKeyItem[] {
  if (formatVersion < 5) return [];
  return itemStore
    .query<PartyKeyItemRow, []>(
      "SELECT source, id, party, occurred, occurred_ms FROM revisions WHERE party IS NOT NULL AND arrival IN (SELECT MAX(arrival) FROM revisions GROUP BY source, id) ORDER BY source, id",
    )
    .all()
    .map((row) => {
      const party = parsePartyKey(row.party);
      if (party === null) {
        refuseStoreLayout(
          'the store table "revisions" holds an invalid item subject',
        );
      }
      const eventTime = storedItemEventTimeOf({
        occurred: row.occurred,
        occurred_ms: row.occurred_ms,
        party: row.party,
      });
      if (eventTime.kind !== "dated") {
        refuseStoreLayout(
          'the store table "revisions" holds an undated party item',
        );
      }
      return {
        source: row.source,
        id: row.id,
        subject: { kind: "party" as const, party },
        occurredMilliseconds: eventTime.occurredMilliseconds,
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

function pushReceiptOrderIn(itemStore: Database): Map<string, number> {
  return new Map(
    itemStore
      .query<{ operation_id: string; sequence: number }, []>(
        "SELECT operation_id, sequence FROM receipts",
      )
      .all()
      .map((row) => [row.operation_id, row.sequence]),
  );
}

type ReadItemStoreOptions = {
  readonly scheduledSources?: ReadonlySet<string>;
  readonly readOnly?: boolean;
};

const emptyScheduledSources: ReadonlySet<string> = new Set();

function currentItemRevisions(input: {
  readonly revisions: readonly StoredItemRevision[];
  readonly coverage: readonly StoredCoverageClaim[];
  readonly sequences: ReadonlyMap<string, number>;
  readonly retractedKeys: ReadonlySet<string>;
  readonly scheduledSources: ReadonlySet<string>;
}): CurrentItemRevision[] {
  const { revisions, coverage, sequences, retractedKeys, scheduledSources } =
    input;
  const byItem = new Map<string, StoredItemRevision[]>();
  for (const revision of revisions) {
    const key = itemKeyOf(revision.source, revision.id);
    byItem.set(key, [...(byItem.get(key) ?? []), revision]);
  }
  return [...byItem.values()].flatMap((history) => {
    const first = history[0];
    const current = history.at(-1);
    if (first === undefined || current === undefined) return [];
    return [
      {
        ...current,
        late:
          first.eventTime.kind === "dated" && current.eventTime.kind === "dated"
            ? arrivedLate({
                first: {
                  source: first.source,
                  subject: first.subject,
                  occurredMilliseconds: first.eventTime.occurredMilliseconds,
                  arrivedMilliseconds: instantMilliseconds(first.arrivedAt),
                  operationId: first.operationId,
                },
                coverage,
                sequences,
                scheduledSources,
              })
            : false,
        revisionCount: history.length,
        eligibility: itemEligibleStateOf(
          current.source,
          current.id,
          retractedKeys,
        ),
      },
    ];
  });
}

export function readRecordMarks(
  selection: ItemStoreSelection,
): RecordMarksOutcome {
  const outcome = readingStore<RecordMarksOutcome>(
    selection,
    (itemStore) =>
      itemStore.transaction((): RecordMarksOutcome => {
        const marksOutcome = readStoredRecordMarks(itemStore);
        if (marksOutcome.kind === "refused") return marksOutcome;
        return {
          kind: "marks",
          marks: marksOutcome.marks,
          partyKeyItems: partyKeyItemsIn(itemStore),
        };
      })(),
    { readOnly: true },
  );
  return optionalStoreReadOutcome(outcome);
}

export function readItemStore(
  selection: ItemStoreSelection,
  options: ReadItemStoreOptions = {},
): StoreOutcome<ItemStoreContents> {
  const scheduledSources = options.scheduledSources ?? emptyScheduledSources;
  return readingStore(
    selection,
    (database) => {
      const formatVersion = storeFormatVersionOf(database);
      const revisions = revisionsIn(database, formatVersion);
      const retractions = retractionsIn(database, formatVersion);
      const coverage = coverageClaimsIn(database, formatVersion);
      const recordMarks = recordMarksIn(database);
      const sequences = pushReceiptOrderIn(database);
      const blockEntries = blockEntriesIn(database);
      const pendingPublications = pendingPublicationsIn(database);
      return {
        formatVersion,
        storeEpoch: readStoreEpoch(database, formatVersion),
        revisions,
        retractions,
        retractionCount: retractions.length,
        coverage,
        recordMarks,
        receiptCount: sequences.size,
        receipts: [...sequences]
          .map(([operationId, sequence]) => ({ operationId, sequence }))
          .toSorted((left, right) => left.sequence - right.sequence),
        readThrough: readHighestArrival(database, formatVersion),
        items: currentItemRevisions({
          revisions,
          coverage,
          sequences,
          retractedKeys: retractionKeysOf(retractions),
          scheduledSources,
        }),
        blockEntries,
        pendingPublications,
      };
    },
    options.readOnly === undefined ? {} : { readOnly: options.readOnly },
  );
}
