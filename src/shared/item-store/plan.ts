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
import { refuseStoreLayout } from "./database.ts";
import { instantMilliseconds, itemFingerprint } from "./fingerprints.ts";
import {
  equalItemSubjects,
  itemSubjectOf,
  unlinkedPartyKeys,
} from "./item-subject.ts";
import type { ItemSubject } from "./item-subject.ts";
import type { PeopleListRow } from "./people-list.ts";
import { batchCoverageClaims, batchCoverageData } from "./push.ts";
import { arrivedLate } from "./read.ts";
import type { ItemStoreContents } from "./read.ts";
import {
  requireRetractionEntrySubject,
  retractionKeysOf,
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

function itemKeyOf(source: string, id: string): string {
  return JSON.stringify([source, id]);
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
  const findings: BatchFinding[] = [];
  for (let index = 0; index < retractions.length; index += 1) {
    const entry = retractions[index];
    if (entry === undefined) continue;
    const subject = requireRetractionEntrySubject(entry);
    const key = itemKeyOf(batch.source, entry.id);
    const existingItem = itemSubjects.get(key);
    const existingRetraction = retractionSubjects.get(key);
    if (
      (existingItem !== undefined &&
        !equalItemSubjects(existingItem, subject)) ||
      (existingRetraction !== undefined &&
        !equalItemSubjects(existingRetraction, subject))
    ) {
      findings.push({
        position: `retractions.${String(index)}`,
        kind: "retraction-subject",
        id: entry.id,
      });
    }
  }
  return findings;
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

type FirstRevisionInfo = {
  readonly source: string;
  readonly subject: ItemSubject;
  readonly occurredMilliseconds: number;
  readonly operationId: string;
};

function firstRevisionsByKeyOf(
  revisions: ItemStoreContents["revisions"],
): ReadonlyMap<string, FirstRevisionInfo> {
  const byKey = new Map<string, FirstRevisionInfo>();
  for (const revision of revisions) {
    const key = itemKeyOf(revision.source, revision.id);
    if (byKey.has(key)) continue;
    byKey.set(key, {
      source: revision.source,
      subject: revision.subject,
      occurredMilliseconds: revision.occurredMilliseconds,
      operationId: revision.operationId,
    });
  }
  return byKey;
}

function countPlannedItems(
  snapshot: ItemStoreContents,
  batch: BatchV1,
  plannedOperationId: string,
  receiptOrder: ReadonlyMap<string, number>,
  orderWithPlan: ReadonlyMap<string, number>,
): {
  readonly wouldAdd: number;
  readonly wouldRevise: number;
  readonly unchanged: number;
  readonly wouldBeLate: number;
} {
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
    const subject = itemSubjectOf(item);
    if (subject === null) {
      refuseStoreLayout("cannot plan an item without exactly one item subject");
    }
    const key = itemKeyOf(batch.source, item.id);
    const current = currentFingerprintByKey.get(key) ?? null;
    if (current === null) {
      wouldAdd += 1;
      const hypotheticalFirst = {
        source: batch.source,
        subject,
        occurredMilliseconds: instantMilliseconds(item.occurred),
        operationId: plannedOperationId,
      };
      if (arrivedLate(hypotheticalFirst, snapshot.coverage, orderWithPlan)) {
        wouldBeLate += 1;
      }
      continue;
    }
    if (current === itemFingerprint(item)) unchanged += 1;
    else wouldRevise += 1;
    const first = firstRevisionByKey.get(key);
    if (
      first !== undefined &&
      arrivedLate(first, snapshot.coverage, receiptOrder)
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

export function planBatchFromSnapshot(
  snapshot: ItemStoreContents | null,
  batch: BatchV1,
  peopleListRows: readonly PeopleListRow[],
  nowFiled: readonly string[],
  missingStoreEpoch: StoreEpoch = initialStoreEpoch,
): PushPlanData {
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
  const itemCounts = countPlannedItems(
    snapshot,
    batch,
    planned.operationId,
    receiptOrder,
    orderWithPlan,
  );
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
