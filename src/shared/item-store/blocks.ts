import type { Database } from "bun:sqlite";
import { wikiStateFolders } from "../state-folders.ts";
import { hasTable, readingStore, writingStore } from "./database.ts";
import type { StoreOutcome } from "./database.ts";
import { selectItemStore } from "./identity.ts";
import type { ItemStoreSelection } from "./identity.ts";

export type StoredBlockEntryState = "in-note" | "left-note";

export type StoredBlockEntry = {
  readonly recordId: string;
  readonly section: string;
  readonly blockKey: string;
  readonly version: number;
  readonly seal: string;
  readonly fields: string;
  readonly writtenAt: string;
  readonly route: string;
  readonly operationId: string;
  readonly state: StoredBlockEntryState;
  readonly adapterKey: string | null;
  readonly plainText: string | null;
};

export type StoredPendingPublication = {
  readonly recordId: string;
  readonly section: string;
  readonly intentKey: string;
  readonly commandIdentity: string;
  readonly operationId: string;
  readonly baseBlocksJson: string;
  readonly targetBlocksJson: string;
  readonly stepState: string | null;
};

export type SectionStoreState = {
  readonly entries: readonly StoredBlockEntry[];
  readonly pending: StoredPendingPublication | null;
};

export type AllSectionStoreState = {
  readonly entries: readonly StoredBlockEntry[];
  readonly pendingPublications: readonly StoredPendingPublication[];
};

export type OptionalItemStoreOutcome =
  | { readonly kind: "store"; readonly selection: ItemStoreSelection }
  | { readonly kind: "none" }
  | { readonly kind: "refused"; readonly message: string };

export function resolveOptionalItemStore(
  cli: string,
  environment: Readonly<Record<string, string | undefined>>,
  wikiRoot: string,
  requirePresent: boolean,
): OptionalItemStoreOutcome {
  const folders = wikiStateFolders(cli, environment, wikiRoot);
  if (!folders.resolved) return { kind: "refused", message: folders.message };
  const selected = selectItemStore(wikiRoot, folders.itemStore);
  if (!selected.ok) {
    return !requirePresent && selected.reason === "missing"
      ? { kind: "none" }
      : { kind: "refused", message: selected.message };
  }
  return { kind: "store", selection: selected.selection };
}

export type BlockEntryWrite = {
  readonly blockKey: string;
  readonly seal: string;
  readonly fields: string;
  readonly adapterKey: string | null;
  readonly plainText: string | null;
};

export type CommitBlockEntriesInput = {
  readonly recordId: string;
  readonly section: string;
  readonly operationId: string;
  readonly route: string;
  readonly writtenAt: string;
  readonly puts: readonly BlockEntryWrite[];
  readonly resolveLeftNoteKeys: (
    storedEntries: readonly StoredBlockEntry[],
  ) => readonly string[];
};

type BlockEntryRow = {
  readonly record_id: string;
  readonly section: string;
  readonly block_key: string;
  readonly version: number;
  readonly seal: string;
  readonly fields: string;
  readonly written_at: string;
  readonly route: string;
  readonly operation_id: string;
  readonly state: string;
  readonly adapter_key: string | null;
  readonly plain_text: string | null;
};

type PendingPublicationRow = {
  readonly record_id: string;
  readonly section: string;
  readonly intent_key: string;
  readonly command_identity: string;
  readonly operation_id: string;
  readonly base_blocks: string;
  readonly target_blocks: string;
  readonly step_state: string | null;
};

function blockEntryFromRow(row: BlockEntryRow): StoredBlockEntry {
  return {
    recordId: row.record_id,
    section: row.section,
    blockKey: row.block_key,
    version: row.version,
    seal: row.seal,
    fields: row.fields,
    writtenAt: row.written_at,
    route: row.route,
    operationId: row.operation_id,
    state: row.state === "left-note" ? "left-note" : "in-note",
    adapterKey: row.adapter_key,
    plainText: row.plain_text,
  };
}

function pendingFromRow(row: PendingPublicationRow): StoredPendingPublication {
  return {
    recordId: row.record_id,
    section: row.section,
    intentKey: row.intent_key,
    commandIdentity: row.command_identity,
    operationId: row.operation_id,
    baseBlocksJson: row.base_blocks,
    targetBlocksJson: row.target_blocks,
    stepState: row.step_state,
  };
}

export function blockEntriesIn(database: Database): StoredBlockEntry[] {
  if (!hasTable(database, "block_entries")) return [];
  return database
    .query<BlockEntryRow, []>(
      "SELECT * FROM block_entries ORDER BY record_id, section, block_key, version",
    )
    .all()
    .map(blockEntryFromRow);
}

export function pendingPublicationsIn(
  database: Database,
): StoredPendingPublication[] {
  if (!hasTable(database, "pending_publications")) return [];
  return database
    .query<PendingPublicationRow, []>(
      "SELECT * FROM pending_publications ORDER BY record_id, section",
    )
    .all()
    .map(pendingFromRow);
}

export function readAllSectionStoreState(
  selection: ItemStoreSelection,
): StoreOutcome<AllSectionStoreState> {
  return readingStore(selection, (database) => ({
    entries: blockEntriesIn(database),
    pendingPublications: pendingPublicationsIn(database),
  }));
}

function sectionBlockEntriesIn(
  database: Database,
  recordId: string,
  section: string,
): StoredBlockEntry[] {
  if (!hasTable(database, "block_entries")) return [];
  return database
    .query<BlockEntryRow, [string, string]>(
      "SELECT * FROM block_entries WHERE record_id = ? AND section = ? ORDER BY block_key, version",
    )
    .all(recordId, section)
    .map(blockEntryFromRow);
}

function readPendingRowIn(
  database: Database,
  recordId: string,
  section: string,
): StoredPendingPublication | null {
  if (!hasTable(database, "pending_publications")) return null;
  const row = database
    .query<PendingPublicationRow, [string, string]>(
      "SELECT * FROM pending_publications WHERE record_id = ? AND section = ?",
    )
    .get(recordId, section);
  return row === null ? null : pendingFromRow(row);
}

export function readSectionStoreState(
  selection: ItemStoreSelection,
  recordId: string,
  section: string,
): StoreOutcome<SectionStoreState> {
  return readingStore(selection, (database) => ({
    entries: sectionBlockEntriesIn(database, recordId, section),
    pending: readPendingRowIn(database, recordId, section),
  }));
}

export function checkpointPendingPublication(
  selection: ItemStoreSelection,
  recordId: string,
  section: string,
  operationId: string,
  stepState: string,
): void {
  writingStore(selection, (database) => {
    database
      .query(
        "UPDATE pending_publications SET step_state = ? WHERE record_id = ? AND section = ? AND operation_id = ?",
      )
      .run(stepState, recordId, section, operationId);
  });
}

function latestEntryForBlock(
  database: Database,
  recordId: string,
  section: string,
  blockKey: string,
): BlockEntryRow | null {
  return database
    .query<BlockEntryRow, [string, string, string]>(
      "SELECT * FROM block_entries WHERE record_id = ? AND section = ? AND block_key = ? ORDER BY version DESC LIMIT 1",
    )
    .get(recordId, section, blockKey);
}

function sameEntryContent(
  existing: BlockEntryRow,
  put: BlockEntryWrite,
): boolean {
  return (
    existing.state === "in-note" &&
    existing.seal === put.seal &&
    existing.fields === put.fields &&
    existing.plain_text === put.plainText
  );
}

export type SettleAndRecordInput = {
  readonly recordId: string;
  readonly section: string;
  readonly expectedPending: StoredPendingPublication | null;
  readonly settleLanded?: CommitBlockEntriesInput;
  readonly dropPending?: boolean;
  readonly resumeOperationId?: string;
  readonly nextPending?: StoredPendingPublication;
};

export type SettleAndRecordOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly kind: "pending-publication";
      readonly currentPending: StoredPendingPublication | null;
    };

export function storedPendingPublicationsEqual(
  left: StoredPendingPublication | null,
  right: StoredPendingPublication | null,
): boolean {
  if (left === null && right === null) return true;
  if (left === null || right === null) return false;
  return (
    left.recordId === right.recordId &&
    left.section === right.section &&
    left.intentKey === right.intentKey &&
    left.commandIdentity === right.commandIdentity &&
    left.operationId === right.operationId &&
    left.baseBlocksJson === right.baseBlocksJson &&
    left.targetBlocksJson === right.targetBlocksJson &&
    left.stepState === right.stepState
  );
}

function clearEarlierAdapterKeys(
  database: Database,
  input: CommitBlockEntriesInput,
  blockKey: string,
  beforeVersion: number,
): void {
  database
    .query(
      "UPDATE block_entries SET adapter_key = NULL WHERE record_id = ? AND section = ? AND block_key = ? AND version < ? AND adapter_key IS NOT NULL",
    )
    .run(input.recordId, input.section, blockKey, beforeVersion);
}

function clearAdapterKeyFromOtherRows(
  database: Database,
  input: CommitBlockEntriesInput,
  adapterKey: string,
  blockKey: string,
  version: number,
): void {
  database
    .query(
      "UPDATE block_entries SET adapter_key = NULL WHERE record_id = ? AND section = ? AND adapter_key = ? AND NOT (block_key = ? AND version = ?)",
    )
    .run(input.recordId, input.section, adapterKey, blockKey, version);
}

function leaveNoteForBlock(
  database: Database,
  input: CommitBlockEntriesInput,
  blockKey: string,
): void {
  database
    .query(
      "DELETE FROM block_entries WHERE record_id = ? AND section = ? AND block_key = ? AND plain_text IS NULL",
    )
    .run(input.recordId, input.section, blockKey);
  database
    .query(
      "UPDATE block_entries SET state = 'left-note', adapter_key = NULL WHERE record_id = ? AND section = ? AND block_key = ? AND plain_text IS NOT NULL",
    )
    .run(input.recordId, input.section, blockKey);
}

function commitPutEntry(
  database: Database,
  input: CommitBlockEntriesInput,
  put: BlockEntryWrite,
): void {
  const latest = latestEntryForBlock(
    database,
    input.recordId,
    input.section,
    put.blockKey,
  );
  if (latest !== null && sameEntryContent(latest, put)) {
    if (put.adapterKey !== null) {
      clearAdapterKeyFromOtherRows(
        database,
        input,
        put.adapterKey,
        put.blockKey,
        latest.version,
      );
    }
    if (latest.adapter_key !== put.adapterKey) {
      clearEarlierAdapterKeys(database, input, put.blockKey, latest.version);
      database
        .query(
          "UPDATE block_entries SET adapter_key = ? WHERE record_id = ? AND section = ? AND block_key = ? AND version = ?",
        )
        .run(
          put.adapterKey,
          input.recordId,
          input.section,
          put.blockKey,
          latest.version,
        );
    }
    return;
  }
  const nextVersion = latest === null ? 1 : latest.version + 1;
  if (put.adapterKey !== null) {
    clearAdapterKeyFromOtherRows(
      database,
      input,
      put.adapterKey,
      put.blockKey,
      nextVersion,
    );
  }
  if (latest !== null) {
    database
      .query(
        "DELETE FROM block_entries WHERE record_id = ? AND section = ? AND block_key = ? AND plain_text IS NULL",
      )
      .run(input.recordId, input.section, put.blockKey);
    clearEarlierAdapterKeys(database, input, put.blockKey, nextVersion);
  }
  database
    .query(
      "INSERT INTO block_entries (record_id, section, block_key, version, seal, fields, written_at, route, operation_id, state, adapter_key, plain_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'in-note', ?, ?)",
    )
    .run(
      input.recordId,
      input.section,
      put.blockKey,
      nextVersion,
      put.seal,
      put.fields,
      input.writtenAt,
      input.route,
      input.operationId,
      put.adapterKey,
      put.plainText,
    );
}

function applyBlockEntryPuts(
  database: Database,
  input: CommitBlockEntriesInput,
): void {
  const storedEntries = sectionBlockEntriesIn(
    database,
    input.recordId,
    input.section,
  );
  for (const blockKey of input.resolveLeftNoteKeys(storedEntries)) {
    leaveNoteForBlock(database, input, blockKey);
  }
  for (const put of input.puts) {
    commitPutEntry(database, input, put);
  }
}

function deletePendingRowIn(
  database: Database,
  recordId: string,
  section: string,
): void {
  database
    .query(
      "DELETE FROM pending_publications WHERE record_id = ? AND section = ?",
    )
    .run(recordId, section);
}

export function settleAndRecordPendingPublication(
  selection: ItemStoreSelection,
  input: SettleAndRecordInput,
): SettleAndRecordOutcome {
  return writingStore(selection, (database): SettleAndRecordOutcome => {
    const currentPending = readPendingRowIn(
      database,
      input.recordId,
      input.section,
    );
    if (
      !storedPendingPublicationsEqual(currentPending, input.expectedPending)
    ) {
      return { ok: false, kind: "pending-publication", currentPending };
    }
    if (input.settleLanded !== undefined) {
      applyBlockEntryPuts(database, input.settleLanded);
    }
    if (input.settleLanded !== undefined || input.dropPending === true) {
      deletePendingRowIn(database, input.recordId, input.section);
    }
    if (input.resumeOperationId !== undefined) {
      database
        .query(
          "UPDATE pending_publications SET operation_id = ? WHERE record_id = ? AND section = ?",
        )
        .run(input.resumeOperationId, input.recordId, input.section);
    }
    if (input.nextPending !== undefined) {
      const row = input.nextPending;
      database
        .query(
          "INSERT OR REPLACE INTO pending_publications (record_id, section, intent_key, command_identity, operation_id, base_blocks, target_blocks, step_state) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          row.recordId,
          row.section,
          row.intentKey,
          row.commandIdentity,
          row.operationId,
          row.baseBlocksJson,
          row.targetBlocksJson,
          row.stepState,
        );
    }
    return { ok: true };
  });
}

export function commitBlockEntries(
  selection: ItemStoreSelection,
  input: CommitBlockEntriesInput,
): void {
  writingStore(selection, (database) => {
    applyBlockEntryPuts(database, input);
    deletePendingRowIn(database, input.recordId, input.section);
  });
}
