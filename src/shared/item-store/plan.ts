import {
  batchStoreEpoch,
  initialStoreEpoch,
} from "../../ingestion/batch/retractions/rules.ts";
import { batchContract } from "../../ingestion/batch/rules.ts";
import type {
  BatchFinding,
  BatchV1,
  StoreEpoch,
} from "../../ingestion/batch/rules.ts";
import { parsePartyKey } from "../../ingestion/party-key/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import {
  epochStalePushPlan,
  refusedPushPlan,
} from "../../ingestion/plan/rules.ts";
import type { PushPlanData } from "../../ingestion/plan/rules.ts";
import { instantMilliseconds, itemFingerprint } from "./fingerprints.ts";
import {
  itemKeyOf,
  requireItemSubject,
  unlinkedPartyKeys,
} from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";
import { arrivedLate } from "./late-item.ts";
import type { FirstArrivalSubject } from "./late-item.ts";
import type { PeopleListRow } from "./people-list.ts";
import { batchCoverageClaims, batchCoverageData } from "./push.ts";
import type { ItemStoreContents } from "./read.ts";
import {
  retractionKeysOf,
  retractionSubjectFindingsFor,
} from "./retractions.ts";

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

function retractionSubjectFindingsFromSnapshot(
  snapshot: ItemStoreContents,
  batch: BatchV1,
): readonly BatchFinding[] {
  const retractions = batch.retractions;
  if (retractions === undefined || retractions.length === 0) return [];
  const itemSubjects = new Map<string, ItemSubject>();
  for (const item of snapshot.items) {
    itemSubjects.set(itemKeyOf(item.source, item.id), item.subject);
  }
  const retractionSubjects = new Map<string, ItemSubject>();
  for (const retraction of snapshot.retractions) {
    retractionSubjects.set(
      itemKeyOf(retraction.source, retraction.id),
      retraction.subject,
    );
  }
  return retractionSubjectFindingsFor(batch, {
    existingItemSubject: (id) =>
      itemSubjects.get(itemKeyOf(batch.source, id)) ?? null,
    existingRetractionSubject: (id) =>
      retractionSubjects.get(itemKeyOf(batch.source, id)) ?? null,
  });
}

function emptyStorePlan(
  batch: BatchV1,
  nowFiled: readonly string[],
  unlinkedCount: number,
  storeEpoch: StoreEpoch = initialStoreEpoch,
): PushPlanData {
  if (batchStoreEpoch(batch) !== storeEpoch) {
    return epochStalePushPlan(storeEpoch);
  }
  const claims = batchCoverageClaims(batch, "plan");
  const { records, parties } = batchCoverageData(claims, batch);
  return {
    wouldRefuse: false,
    storeEpoch,
    wouldAdd: batch.items.length,
    wouldRevise: 0,
    unchanged: 0,
    wouldRetract: (batch.retractions ?? []).length,
    retractionsUnchanged: 0,
    wouldBeLate: 0,
    records,
    parties,
    ...(nowFiled.length === 0 ? {} : { nowFiled }),
    unlinkedPartyKeys: unlinkedCount,
    accepts: batchContract,
  };
}

function firstRevisionsByKeyOf(
  revisions: ItemStoreContents["revisions"],
): ReadonlyMap<string, FirstArrivalSubject | null> {
  const byKey = new Map<string, FirstArrivalSubject | null>();
  for (const revision of revisions) {
    const key = itemKeyOf(revision.source, revision.id);
    if (byKey.has(key)) continue;
    byKey.set(
      key,
      revision.eventTime.kind === "dated"
        ? {
            source: revision.source,
            subject: revision.subject,
            occurredMilliseconds: revision.eventTime.occurredMilliseconds,
            arrivedMilliseconds: instantMilliseconds(revision.arrivedAt),
            operationId: revision.operationId,
          }
        : null,
    );
  }
  return byKey;
}

function isPlannedAdditionLate(input: {
  readonly source: string;
  readonly subject: ItemSubject;
  readonly occurred: string | undefined;
  readonly arrivedMilliseconds: number;
  readonly plannedOperationId: string;
  readonly coverage: ItemStoreContents["coverage"];
  readonly orderWithPlan: ReadonlyMap<string, number>;
  readonly scheduledSources: ReadonlySet<string>;
}): boolean {
  if (input.occurred === undefined) return false;
  return arrivedLate({
    first: {
      source: input.source,
      subject: input.subject,
      occurredMilliseconds: instantMilliseconds(input.occurred),
      arrivedMilliseconds: input.arrivedMilliseconds,
      operationId: input.plannedOperationId,
    },
    coverage: input.coverage,
    sequences: input.orderWithPlan,
    scheduledSources: input.scheduledSources,
  });
}

function countPlannedItems(input: {
  readonly snapshot: ItemStoreContents;
  readonly batch: BatchV1;
  readonly plannedOperationId: string;
  readonly receiptOrder: ReadonlyMap<string, number>;
  readonly orderWithPlan: ReadonlyMap<string, number>;
  readonly arrivedMilliseconds: number;
  readonly scheduledSources: ReadonlySet<string>;
}): {
  readonly wouldAdd: number;
  readonly wouldRevise: number;
  readonly unchanged: number;
  readonly wouldBeLate: number;
} {
  const {
    snapshot,
    batch,
    plannedOperationId,
    receiptOrder,
    orderWithPlan,
    arrivedMilliseconds,
    scheduledSources,
  } = input;
  const currentFingerprintByKey = new Map(
    snapshot.items.map((item) => [
      itemKeyOf(item.source, item.id),
      item.fingerprint,
    ]),
  );
  const firstRevisionByKey = firstRevisionsByKeyOf(snapshot.revisions);
  let wouldAdd = 0;
  let wouldRevise = 0;
  let unchanged = 0;
  let wouldBeLate = 0;
  for (const item of batch.items) {
    const subject = requireItemSubject(item, "plan an item");
    const key = itemKeyOf(batch.source, item.id);
    const current = currentFingerprintByKey.get(key) ?? null;
    if (current === null) {
      wouldAdd += 1;
      if (
        isPlannedAdditionLate({
          source: batch.source,
          subject,
          occurred: item.occurred,
          arrivedMilliseconds,
          plannedOperationId,
          coverage: snapshot.coverage,
          orderWithPlan,
          scheduledSources,
        })
      ) {
        wouldBeLate += 1;
      }
      continue;
    }
    if (current === itemFingerprint(item)) unchanged += 1;
    else wouldRevise += 1;
    const first = firstRevisionByKey.get(key) ?? null;
    if (
      first !== null &&
      arrivedLate({
        first,
        coverage: snapshot.coverage,
        sequences: receiptOrder,
        scheduledSources,
      })
    ) {
      wouldBeLate += 1;
    }
  }
  return { wouldAdd, wouldRevise, unchanged, wouldBeLate };
}

function countPlannedRetractions(
  snapshot: ItemStoreContents,
  batch: BatchV1,
): { readonly wouldRetract: number; readonly retractionsUnchanged: number } {
  const existingRetractions = retractionKeysOf(snapshot.retractions);
  let wouldRetract = 0;
  let retractionsUnchanged = 0;
  for (const entry of batch.retractions ?? []) {
    if (existingRetractions.has(itemKeyOf(batch.source, entry.id))) {
      retractionsUnchanged += 1;
    } else {
      wouldRetract += 1;
    }
  }
  return { wouldRetract, retractionsUnchanged };
}

type PlanBatchInput = {
  readonly snapshot: ItemStoreContents | null;
  readonly batch: BatchV1;
  readonly peopleListRows: readonly PeopleListRow[];
  readonly nowFiled: readonly string[];
  readonly arrivedMilliseconds: number;
  readonly scheduledSources: ReadonlySet<string>;
  readonly missingStoreEpoch?: StoreEpoch;
};

export function planBatchFromSnapshot(input: PlanBatchInput): PushPlanData {
  const {
    snapshot,
    batch,
    peopleListRows,
    nowFiled,
    arrivedMilliseconds,
    scheduledSources,
    missingStoreEpoch = initialStoreEpoch,
  } = input;
  const unlinkedCount = unlinkedPartyKeys(
    listedPartyKeysOf(batch),
    peopleListRows,
  ).length;
  if (snapshot === null) {
    return emptyStorePlan(batch, nowFiled, unlinkedCount, missingStoreEpoch);
  }
  if (batchStoreEpoch(batch) !== snapshot.storeEpoch) {
    return epochStalePushPlan(snapshot.storeEpoch);
  }
  const subjectFindings = retractionSubjectFindingsFromSnapshot(
    snapshot,
    batch,
  );
  if (subjectFindings.length > 0) {
    return refusedPushPlan(subjectFindings);
  }
  const receiptOrder = new Map(
    snapshot.receipts.map((receipt) => [receipt.operationId, receipt.sequence]),
  );
  const planned = nextPlannedOperation(receiptOrder);
  const orderWithPlan = new Map(receiptOrder);
  orderWithPlan.set(planned.operationId, planned.sequence);
  const itemCounts = countPlannedItems({
    snapshot,
    batch,
    plannedOperationId: planned.operationId,
    receiptOrder,
    orderWithPlan,
    arrivedMilliseconds,
    scheduledSources,
  });
  const retractionCounts = countPlannedRetractions(snapshot, batch);
  const combinedClaims = [
    ...snapshot.coverage,
    ...batchCoverageClaims(batch, planned.operationId),
  ];
  const { records, parties } = batchCoverageData(combinedClaims, batch);
  return {
    wouldRefuse: false,
    storeEpoch: snapshot.storeEpoch,
    ...itemCounts,
    ...retractionCounts,
    records,
    parties,
    ...(nowFiled.length === 0 ? {} : { nowFiled }),
    unlinkedPartyKeys: unlinkedCount,
    accepts: batchContract,
  };
}
