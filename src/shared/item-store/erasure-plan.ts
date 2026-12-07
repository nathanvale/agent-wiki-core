import type { Database } from "bun:sqlite";
import { parseStoreEpoch } from "../../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import {
  parseErasureRequestId,
  parseErasureStep,
  parseStoredErasureFormatVersion,
  parseStoredErasureItemKeys,
  parseStoredErasurePartyKeys,
  parseStoredErasureRecordId,
  parseStoredOperationId,
  parseStoredOperationIds,
} from "../../ingestion/erasure/rules.ts";
import type {
  ErasureRequestId,
  ErasureStep,
  StoredErasureItemKeys,
  StoredErasurePartyKeys,
} from "../../ingestion/erasure/rules.ts";
import { parsePartyKey } from "../../ingestion/party-key/rules.ts";
import type { PartyKey } from "../../ingestion/party-key/rules.ts";
import { hasTable } from "./database.ts";
import { resolveItemSubjects } from "./item-subject.ts";
import type { PeopleListRow } from "./people-list.ts";
import { refuseStoreLayout } from "./refusals.ts";

type ErasurePlan = {
  readonly record: string;
  readonly erasedItemParties: readonly PartyKey[];
  readonly items: readonly (readonly [string, string])[];
  readonly retractions: readonly (readonly [string, string])[];
  readonly hasStoredHistory: boolean;
};

export type StoredErasureRun = {
  readonly requestId: ErasureRequestId;
  readonly firstOperationId: string;
  readonly operationIds: readonly string[];
  readonly storeFormatVersion: number;
  readonly storeEpoch: StoreEpoch;
  readonly phase: ErasureStep;
};

type RevisionKeyRow = {
  readonly source: string;
  readonly id: string;
  readonly record: string | null;
  readonly party: string | null;
  readonly occurred_ms: number;
};

type RetractionKeyRow = {
  readonly source: string;
  readonly id: string;
  readonly record: string | null;
  readonly party: string | null;
};

type ErasureRunRow = {
  readonly request_id: string;
  readonly first_operation_id: string;
  readonly operation_ids: string;
  readonly store_format_version: number;
  readonly store_epoch: number;
  readonly phase: string;
};

type ErasurePlanRow = {
  readonly request_id: string;
  readonly record: string;
  readonly party_keys: string;
  readonly item_keys: string;
};

function pairKey(source: string, id: string): string {
  return `${source}\0${id}`;
}

export function addOperationId(
  operationIds: readonly string[],
  operationId: string,
): readonly string[] {
  return operationIds.includes(operationId)
    ? operationIds
    : [...operationIds, operationId];
}

export function readErasureRunIn(
  itemStore: Database,
  formatVersion: number,
  requestId: ErasureRequestId,
): StoredErasureRun | null {
  if (formatVersion < 6) return null;
  const row = itemStore
    .query<ErasureRunRow, [string]>(
      "SELECT request_id, first_operation_id, operation_ids, store_format_version, store_epoch, phase FROM erasure_runs WHERE request_id = ?",
    )
    .get(requestId);
  if (row === null) return null;
  const parsedId = parseErasureRequestId(row.request_id);
  const firstOperationId = parseStoredOperationId(row.first_operation_id);
  const storeFormatVersion = parseStoredErasureFormatVersion(
    row.store_format_version,
    formatVersion,
  );
  const storeEpoch = parseStoreEpoch(row.store_epoch);
  const phase = parseErasureStep(row.phase);
  const operationIds = parseStoredOperationIds(row.operation_ids);
  if (
    parsedId === null ||
    firstOperationId === null ||
    storeFormatVersion === null ||
    storeEpoch === null ||
    phase === null ||
    operationIds === null
  ) {
    refuseStoreLayout('the store table "erasure_runs" holds an invalid row');
  }
  return {
    requestId: parsedId,
    firstOperationId,
    operationIds,
    storeFormatVersion,
    storeEpoch,
    phase,
  };
}

export function readErasurePlanIn(
  itemStore: Database,
  requestId: ErasureRequestId,
): ErasurePlan | null {
  const row = itemStore
    .query<ErasurePlanRow, [string]>(
      "SELECT request_id, record, party_keys, item_keys FROM erasure_plan WHERE request_id = ?",
    )
    .get(requestId);
  if (row === null) return null;
  const parsedId = parseErasureRequestId(row.request_id);
  const record = parseStoredErasureRecordId(row.record);
  const partyKeys: StoredErasurePartyKeys | null = parseStoredErasurePartyKeys(
    row.party_keys,
  );
  const itemKeys: StoredErasureItemKeys | null = parseStoredErasureItemKeys(
    row.item_keys,
  );
  if (
    parsedId === null ||
    record === null ||
    partyKeys === null ||
    itemKeys === null
  ) {
    refuseStoreLayout('the store table "erasure_plan" holds an invalid row');
  }
  return {
    record,
    erasedItemParties: partyKeys.erasedItemParties,
    items: itemKeys.items,
    retractions: itemKeys.retractions,
    hasStoredHistory: true,
  };
}

export function removeErasurePlanRowsIn(
  itemStore: Database,
  plan: ErasurePlan,
): void {
  const removeRevision = itemStore.query(
    "DELETE FROM revisions WHERE source = ? AND id = ?",
  );
  for (const [source, id] of plan.items) {
    removeRevision.run(source, id);
  }
  const removeRetraction = itemStore.query(
    "DELETE FROM retractions WHERE source = ? AND id = ?",
  );
  for (const [source, id] of plan.items) {
    removeRetraction.run(source, id);
  }
  const survivingRevision = itemStore.query<
    { readonly record: string | null; readonly party: string | null },
    [string, string]
  >(
    "SELECT record, party FROM revisions WHERE source = ? AND id = ? ORDER BY arrival DESC LIMIT 1",
  );
  const rewriteRetraction = itemStore.query(
    "UPDATE retractions SET record = ?, party = ? WHERE source = ? AND id = ?",
  );
  for (const [source, id] of plan.retractions) {
    const surviving = survivingRevision.get(source, id);
    if (surviving === null) {
      removeRetraction.run(source, id);
    } else {
      rewriteRetraction.run(surviving.record, surviving.party, source, id);
    }
  }
  for (const sql of [
    "DELETE FROM coverage WHERE record = ?",
    "DELETE FROM record_marks WHERE record = ?",
    "DELETE FROM block_entries WHERE record_id = ?",
    "DELETE FROM pending_publications WHERE record_id = ?",
  ]) {
    itemStore.query(sql).run(plan.record);
  }
  const removePartyCoverage = itemStore.query(
    "DELETE FROM coverage WHERE party = ?",
  );
  for (const party of plan.erasedItemParties) {
    removePartyCoverage.run(party);
  }
  itemStore.run(
    "UPDATE receipts SET batch_fingerprint = NULL, added = NULL, revised = NULL, unchanged = NULL, retracted = NULL, retractions_unchanged = NULL",
  );
}

export function writeErasurePlanIn(
  itemStore: Database,
  requestId: ErasureRequestId,
  plan: ErasurePlan,
): void {
  const partyKeys: StoredErasurePartyKeys = {
    erasedItemParties: [...plan.erasedItemParties],
  };
  const itemKeys: StoredErasureItemKeys = {
    items: plan.items.map(([source, id]) => [source, id]),
    retractions: plan.retractions.map(([source, id]) => [source, id]),
  };
  itemStore
    .query(
      "INSERT INTO erasure_plan (request_id, record, party_keys, item_keys) VALUES (?, ?, ?, ?)",
    )
    .run(
      requestId,
      plan.record,
      JSON.stringify(partyKeys),
      JSON.stringify(itemKeys),
    );
}

function rowExists(itemStore: Database, sql: string, value: string): boolean {
  return itemStore.query<{ found: number }, [string]>(sql).get(value) !== null;
}

type PartyRevisionInput = {
  readonly source: string;
  readonly id: string;
  readonly subject: { readonly kind: "party"; readonly party: PartyKey };
  readonly occurredMilliseconds: number;
};

function partitionRevisionRows(
  allRevisions: readonly RevisionKeyRow[],
  recordId: string,
): {
  readonly allRevisionKeys: Set<string>;
  readonly targetedItems: Map<string, readonly [string, string]>;
  readonly partyRevisions: PartyRevisionInput[];
} {
  const allRevisionKeys = new Set<string>();
  const targetedItems = new Map<string, readonly [string, string]>();
  const partyRevisions: PartyRevisionInput[] = [];

  for (const row of allRevisions) {
    const key = pairKey(row.source, row.id);
    allRevisionKeys.add(key);
    if (row.record === recordId) {
      targetedItems.set(key, [row.source, row.id]);
      continue;
    }
    if (row.party === null) continue;
    const party = parsePartyKey(row.party);
    if (party === null) {
      refuseStoreLayout(
        'the store table "revisions" holds an invalid item subject',
      );
    }
    partyRevisions.push({
      source: row.source,
      id: row.id,
      subject: { kind: "party", party },
      occurredMilliseconds: row.occurred_ms,
    });
  }
  return { allRevisionKeys, targetedItems, partyRevisions };
}

function addPartyTargetedItems(
  targetedItems: Map<string, readonly [string, string]>,
  partyRevisions: readonly PartyRevisionInput[],
  peopleListRows: readonly PeopleListRow[],
  recordId: string,
): void {
  for (const resolved of resolveItemSubjects(partyRevisions, peopleListRows)) {
    if (
      resolved.resolution.kind === "linked" &&
      resolved.resolution.record === recordId
    ) {
      const key = pairKey(resolved.item.source, resolved.item.id);
      targetedItems.set(key, [resolved.item.source, resolved.item.id]);
    }
  }
}

function collectErasedItemParties(
  allRevisions: readonly RevisionKeyRow[],
  targetedItems: ReadonlyMap<string, readonly [string, string]>,
): readonly PartyKey[] {
  const parties = new Set<PartyKey>();
  for (const row of allRevisions) {
    if (row.party === null || !targetedItems.has(pairKey(row.source, row.id)))
      continue;
    const party = parsePartyKey(row.party);
    if (party !== null) parties.add(party);
  }
  return [...parties];
}

function collectTargetedItemsIn(
  itemStore: Database,
  formatVersion: number,
  recordId: string,
  peopleListRows: readonly PeopleListRow[],
): {
  readonly allRevisionKeys: ReadonlySet<string>;
  readonly targetedItems: ReadonlyMap<string, readonly [string, string]>;
  readonly erasedItemParties: readonly PartyKey[];
} {
  const subjectColumns =
    formatVersion < 5 ? "record, NULL AS party" : "record, party";
  const allRevisions = itemStore
    .query<RevisionKeyRow, []>(
      `SELECT source, id, ${subjectColumns}, occurred_ms FROM revisions`,
    )
    .all();

  const { allRevisionKeys, targetedItems, partyRevisions } =
    partitionRevisionRows(allRevisions, recordId);
  addPartyTargetedItems(
    targetedItems,
    partyRevisions,
    peopleListRows,
    recordId,
  );
  const erasedItemParties = collectErasedItemParties(
    allRevisions,
    targetedItems,
  );
  return { allRevisionKeys, targetedItems, erasedItemParties };
}

function collectTargetedRetractionsIn(input: {
  readonly itemStore: Database;
  readonly formatVersion: number;
  readonly recordId: string;
  readonly allRevisionKeys: ReadonlySet<string>;
  readonly targetedItems: ReadonlyMap<string, readonly [string, string]>;
  readonly linkedParties: ReadonlySet<PartyKey>;
}): {
  readonly retractions: readonly (readonly [string, string])[];
  readonly neverHeldParties: readonly PartyKey[];
} {
  if (input.formatVersion < 6) {
    return { retractions: [], neverHeldParties: [] };
  }
  const targeted = new Map<string, readonly [string, string]>();
  const neverHeldParties = new Set<PartyKey>();
  const rows = input.itemStore
    .query<RetractionKeyRow, []>(
      "SELECT source, id, record, party FROM retractions",
    )
    .all();
  const survivingPartyQuery = input.itemStore.query<
    { readonly party: string | null },
    [string, string]
  >(
    "SELECT party FROM revisions WHERE source = ? AND id = ? ORDER BY arrival DESC LIMIT 1",
  );
  for (const row of rows) {
    const key = pairKey(row.source, row.id);
    const parsedParty = row.party === null ? null : parsePartyKey(row.party);
    const isLinkedParty =
      parsedParty !== null && input.linkedParties.has(parsedParty);
    const isNeverHeldParty = isLinkedParty && !input.allRevisionKeys.has(key);
    if (isNeverHeldParty && parsedParty !== null) {
      neverHeldParties.add(parsedParty);
    }
    const isMismatchedSurvivingParty =
      isLinkedParty &&
      input.allRevisionKeys.has(key) &&
      !input.targetedItems.has(key) &&
      survivingPartyQuery.get(row.source, row.id)?.party !== parsedParty;
    if (
      input.targetedItems.has(key) ||
      row.record === input.recordId ||
      isNeverHeldParty ||
      isMismatchedSurvivingParty
    ) {
      targeted.set(key, [row.source, row.id]);
    }
  }
  return {
    retractions: [...targeted.values()],
    neverHeldParties: [...neverHeldParties],
  };
}

function collectLinkedCoveragePartiesIn(
  itemStore: Database,
  formatVersion: number,
  linkedParties: ReadonlySet<PartyKey>,
): readonly PartyKey[] {
  if (formatVersion < 5 || linkedParties.size === 0) return [];
  const matched = new Set<PartyKey>();
  const rows = itemStore
    .query<{ party: string }, []>(
      "SELECT DISTINCT party FROM coverage WHERE party IS NOT NULL",
    )
    .all();
  for (const row of rows) {
    const party = parsePartyKey(row.party);
    if (party !== null && linkedParties.has(party)) matched.add(party);
  }
  return [...matched];
}

const nonItemHistoryChecks: readonly {
  readonly sql: string;
  readonly optionalTable?: string;
}[] = [
  { sql: "SELECT 1 AS found FROM coverage WHERE record = ? LIMIT 1" },
  { sql: "SELECT 1 AS found FROM record_marks WHERE record = ? LIMIT 1" },
  {
    sql: "SELECT 1 AS found FROM block_entries WHERE record_id = ? LIMIT 1",
    optionalTable: "block_entries",
  },
  {
    sql: "SELECT 1 AS found FROM pending_publications WHERE record_id = ? LIMIT 1",
    optionalTable: "pending_publications",
  },
];

function hasNonItemHistoryIn(itemStore: Database, recordId: string): boolean {
  return nonItemHistoryChecks.some(
    (check) =>
      (check.optionalTable === undefined ||
        hasTable(itemStore, check.optionalTable)) &&
      rowExists(itemStore, check.sql, recordId),
  );
}

export function buildErasurePlanIn(
  itemStore: Database,
  formatVersion: number,
  recordId: string,
  peopleListRows: readonly PeopleListRow[],
): ErasurePlan {
  const linkedParties = new Set<PartyKey>(
    peopleListRows
      .filter((row) => row.record === recordId)
      .map((row) => row.party),
  );
  const { allRevisionKeys, targetedItems, erasedItemParties } =
    collectTargetedItemsIn(itemStore, formatVersion, recordId, peopleListRows);
  const { retractions, neverHeldParties } = collectTargetedRetractionsIn({
    itemStore,
    formatVersion,
    recordId,
    allRevisionKeys,
    targetedItems,
    linkedParties,
  });
  const linkedCoverageParties = collectLinkedCoveragePartiesIn(
    itemStore,
    formatVersion,
    linkedParties,
  );
  const coverageParties = [
    ...new Set([
      ...erasedItemParties,
      ...neverHeldParties,
      ...linkedCoverageParties,
    ]),
  ];
  const items = [...targetedItems.values()];
  const hasStoredHistory =
    items.length > 0 ||
    retractions.length > 0 ||
    linkedCoverageParties.length > 0 ||
    hasNonItemHistoryIn(itemStore, recordId);
  return {
    record: recordId,
    erasedItemParties: coverageParties,
    items,
    retractions,
    hasStoredHistory,
  };
}
