import type { Database } from "bun:sqlite";
import { batchContract } from "../../ingestion/batch/rules.ts";
import type { BatchV1 } from "../../ingestion/batch/rules.ts";
import { parsePartyKey } from "../../ingestion/party-key/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import type { PushPlan } from "../../ingestion/plan/rules.ts";
import {
  readingStore,
  refuseStoreLayout,
  storeFormatVersionOf,
} from "./database.ts";
import type { StoreRefusalReason } from "./database.ts";
import { instantMilliseconds } from "./fingerprints.ts";
import type { ItemStoreSelection } from "./identity.ts";
import { itemSubjectFromColumns, unlinkedPartyKeys } from "./item-subject.ts";
import type { PeopleListRow } from "./people-list.ts";
import {
  batchCoverageClaims,
  batchCoverageData,
  planBatchItems,
} from "./push.ts";
import { arrivedLate, coverageClaimsIn, pushReceiptOrderIn } from "./read.ts";

type PushPlanStoreOutcome =
  | { readonly kind: "planned"; readonly plan: PushPlan }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

type FirstRevisionRow = {
  readonly record: string | null;
  readonly party: string | null;
  readonly occurred_ms: number;
  readonly operation_id: string;
};

function firstItemRevisionOf(
  database: Database,
  formatVersion: number,
  source: string,
  id: string,
) {
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  const row = database
    .query<FirstRevisionRow, [string, string]>(
      `SELECT ${subjectColumns}, occurred_ms, operation_id FROM revisions WHERE source = ? AND id = ? ORDER BY arrival ASC LIMIT 1`,
    )
    .get(source, id);
  if (row === null) return null;
  const subject = itemSubjectFromColumns(row.record, row.party);
  if (subject === null) {
    refuseStoreLayout(
      'the store table "revisions" holds an invalid item subject',
    );
  }
  return {
    source,
    subject,
    occurredMilliseconds: row.occurred_ms,
    operationId: row.operation_id,
  };
}

function listedPartyKeysOf(batch: BatchV1): readonly PartyKey[] {
  const keys: PartyKey[] = [];
  for (const rawParty of batch.parties ?? []) {
    const party = parsePartyKey(rawParty);
    if (party !== null) keys.push(party);
  }
  return keys;
}

function nextPlannedOperation(sequences: ReadonlyMap<string, number>): {
  readonly operationId: string;
  readonly sequence: number;
} {
  let highest = 0;
  for (const sequence of sequences.values()) {
    if (sequence > highest) highest = sequence;
  }
  let candidate = "plan";
  while (sequences.has(candidate)) {
    candidate = `${candidate}-next`;
  }
  return { operationId: candidate, sequence: highest + 1 };
}

function emptyStorePlan(
  batch: BatchV1,
  nowFiled: readonly string[],
  unlinkedCount: number,
): PushPlan {
  const claims = batchCoverageClaims(batch, "plan");
  const { records, parties } = batchCoverageData(claims, batch);
  return {
    wouldRefuse: false,
    wouldAdd: batch.items.length,
    wouldRevise: 0,
    unchanged: 0,
    wouldBeLate: 0,
    records,
    parties,
    ...(nowFiled.length === 0 ? {} : { nowFiled }),
    unlinkedPartyKeys: unlinkedCount,
    accepts: batchContract,
  };
}

export function planBatchInItemStore(
  selection: ItemStoreSelection,
  batch: BatchV1,
  peopleListRows: readonly PeopleListRow[],
  nowFiled: readonly string[],
): PushPlanStoreOutcome {
  const unlinkedCount = unlinkedPartyKeys(
    listedPartyKeysOf(batch),
    peopleListRows,
  ).length;

  const outcome = readingStore<PushPlan>(selection, (itemStore) => {
    const readPlan = itemStore.transaction((): PushPlan => {
      const formatVersion = storeFormatVersionOf(itemStore);
      const comparison = planBatchItems(itemStore, batch);
      const storedClaims = coverageClaimsIn(itemStore, formatVersion);
      const receiptOrder = pushReceiptOrderIn(itemStore);
      const planned = nextPlannedOperation(receiptOrder);
      const orderWithPlan = new Map(receiptOrder);
      orderWithPlan.set(planned.operationId, planned.sequence);

      let wouldBeLate = 0;
      for (const verdict of comparison.verdicts) {
        if (verdict.status === "add") {
          const hypotheticalFirst = {
            source: batch.source,
            subject: verdict.subject,
            occurredMilliseconds: instantMilliseconds(verdict.item.occurred),
            operationId: planned.operationId,
          };
          if (arrivedLate(hypotheticalFirst, storedClaims, orderWithPlan)) {
            wouldBeLate += 1;
          }
        } else {
          const first = firstItemRevisionOf(
            itemStore,
            formatVersion,
            batch.source,
            verdict.item.id,
          );
          if (
            first !== null &&
            arrivedLate(first, storedClaims, receiptOrder)
          ) {
            wouldBeLate += 1;
          }
        }
      }

      const combinedClaims = [
        ...storedClaims,
        ...batchCoverageClaims(batch, planned.operationId),
      ];
      const { records, parties } = batchCoverageData(combinedClaims, batch);
      return {
        wouldRefuse: false,
        wouldAdd: comparison.counts.added,
        wouldRevise: comparison.counts.revised,
        unchanged: comparison.counts.unchanged,
        wouldBeLate,
        records,
        parties,
        ...(nowFiled.length === 0 ? {} : { nowFiled }),
        unlinkedPartyKeys: unlinkedCount,
        accepts: batchContract,
      };
    });
    return readPlan.deferred();
  });

  switch (outcome.kind) {
    case "ok":
      return { kind: "planned", plan: outcome.value };
    case "missing":
      return {
        kind: "planned",
        plan: emptyStorePlan(batch, nowFiled, unlinkedCount),
      };
    case "refused":
      return outcome;
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
