import type { Database } from "bun:sqlite";
import { wikiStateFolders } from "../state-folders.ts";
import type { SuiteFolder } from "../state-folders.ts";
import { hasTable, readingStore, writingStore } from "./database.ts";
import type { StoreOutcome, StoreWriteOutcome } from "./database.ts";
import { readItemStoreId, selectItemStore } from "./identity.ts";
import type { ItemStoreSelection } from "./identity.ts";

type StoredBlockEntryState = "in-note" | "left-note";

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

type SectionStoreState = {
  readonly entries: readonly StoredBlockEntry[];
  readonly pending: StoredPendingPublication | null;
};

export type AllSectionStoreState = {
  readonly entries: readonly StoredBlockEntry[];
  readonly pendingPublications: readonly StoredPendingPublication[];
};

type ItemStoreTarget = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly wikiRoot: string;
  readonly suite?: SuiteFolder;
};

type RequiredItemStoreOutcome =
  | { readonly kind: "store"; readonly selection: ItemStoreSelection }
  | { readonly kind: "refused"; readonly message: string };

type OptionalItemStoreOutcome =
  | RequiredItemStoreOutcome
  | { readonly kind: "none" };

export function resolveRequiredItemStore(
  target: ItemStoreTarget,
): RequiredItemStoreOutcome {
  const folders = wikiStateFolders(target.cli, target.environment, {
    wikiRoot: target.wikiRoot,
    ...(target.suite === undefined ? {} : { suite: target.suite }),
  });
  if (!folders.resolved) {
    return { kind: "refused", message: folders.message };
  }
  const selected = selectItemStore(target.wikiRoot, folders.itemStore);
  if (!selected.ok) {
    return { kind: "refused", message: selected.message };
  }
  return { kind: "store", selection: selected.selection };
}

export function resolveOptionalItemStore(
  target: ItemStoreTarget,
): OptionalItemStoreOutcome {
  const identity = readItemStoreId(target.wikiRoot);
  if (!identity.ok) {
    return identity.reason === "missing"
      ? { kind: "none" }
      : { kind: "refused", message: identity.message };
  }
  return resolveRequiredItemStore(target);
}

type SectionTarget = {
  readonly recordId: string;
  readonly section: string;
};

type BlockTarget = SectionTarget & {
  readonly blockKey: string;
};

export type BlockEntryWrite = {
  readonly blockKey: string;
  readonly seal: string;
  readonly fields: string;
  readonly adapterKey: string | null;
  readonly plainText: string | null;
};

type CommitBlockEntriesInput = {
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

function blockEntryStateFrom(value: string): StoredBlockEntryState {
  return value === "left-note" ? "left-note" : "in-note";
}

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
    state: blockEntryStateFrom(row.state),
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
  return readingStore(
    selection,
    (database) => ({
      entries: blockEntriesIn(database),
      pendingPublications: pendingPublicationsIn(database),
    }),
    { readOnly: true },
  );
}

export function sectionBlockEntriesIn(
  store: Database,
  target: SectionTarget,
): StoredBlockEntry[] {
  if (!hasTable(store, "block_entries")) return [];
  return store
    .query<BlockEntryRow, [string, string]>(
      "SELECT * FROM block_entries WHERE record_id = ? AND section = ? ORDER BY block_key, version",
    )
    .all(target.recordId, target.section)
    .map(blockEntryFromRow);
}

export function readSectionStoreState(
  selection: ItemStoreSelection,
  recordId: string,
  section: string,
): StoreOutcome<SectionStoreState> {
  return readingStore(
    selection,
    (database) => {
      const entries = sectionBlockEntriesIn(database, { recordId, section });
      const pendingRow = hasTable(database, "pending_publications")
        ? database
            .query<PendingPublicationRow, [string, string]>(
              "SELECT * FROM pending_publications WHERE record_id = ? AND section = ?",
            )
            .get(recordId, section)
        : null;
      return {
        entries,
        pending: pendingRow === null ? null : pendingFromRow(pendingRow),
      };
    },
    { readOnly: true },
  );
}

export function recordPendingPublication(
  selection: ItemStoreSelection,
  row: StoredPendingPublication,
): StoreWriteOutcome<void> {
  return writingStore(selection, (database) => {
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
  });
}

type PendingCheckpointInput = SectionTarget & {
  readonly operationId: string;
  readonly stepState: string;
};

export function checkpointPendingPublication(
  selection: ItemStoreSelection,
  input: PendingCheckpointInput,
): StoreWriteOutcome<void> {
  return writingStore(selection, (database) => {
    database
      .query(
        "UPDATE pending_publications SET step_state = ? WHERE record_id = ? AND section = ? AND operation_id = ?",
      )
      .run(input.stepState, input.recordId, input.section, input.operationId);
  });
}

function latestEntryForBlock(
  database: Database,
  target: BlockTarget,
): BlockEntryRow | null {
  return database
    .query<BlockEntryRow, [string, string, string]>(
      "SELECT * FROM block_entries WHERE record_id = ? AND section = ? AND block_key = ? ORDER BY version DESC LIMIT 1",
    )
    .get(target.recordId, target.section, target.blockKey);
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

function clearEarlierAdapterKeys(
  database: Database,
  target: BlockTarget,
  beforeVersion: number,
): void {
  database
    .query(
      "UPDATE block_entries SET adapter_key = NULL WHERE record_id = ? AND section = ? AND block_key = ? AND version < ? AND adapter_key IS NOT NULL",
    )
    .run(target.recordId, target.section, target.blockKey, beforeVersion);
}

function clearAdapterKeyFromOtherRows(
  database: Database,
  target: BlockTarget & {
    readonly adapterKey: string;
    readonly version: number;
  },
): void {
  database
    .query(
      "UPDATE block_entries SET adapter_key = NULL WHERE record_id = ? AND section = ? AND adapter_key = ? AND NOT (block_key = ? AND version = ?)",
    )
    .run(
      target.recordId,
      target.section,
      target.adapterKey,
      target.blockKey,
      target.version,
    );
}

function leaveNoteForBlock(database: Database, target: BlockTarget): void {
  database
    .query(
      "DELETE FROM block_entries WHERE record_id = ? AND section = ? AND block_key = ? AND plain_text IS NULL",
    )
    .run(target.recordId, target.section, target.blockKey);
  database
    .query(
      "UPDATE block_entries SET state = 'left-note', adapter_key = NULL WHERE record_id = ? AND section = ? AND block_key = ? AND plain_text IS NOT NULL",
    )
    .run(target.recordId, target.section, target.blockKey);
}

function commitPutEntry(
  database: Database,
  input: CommitBlockEntriesInput,
  put: BlockEntryWrite,
): void {
  const blockTarget: BlockTarget = {
    recordId: input.recordId,
    section: input.section,
    blockKey: put.blockKey,
  };
  const latest = latestEntryForBlock(database, blockTarget);
  if (latest !== null && sameEntryContent(latest, put)) {
    if (put.adapterKey !== null) {
      clearAdapterKeyFromOtherRows(database, {
        ...blockTarget,
        adapterKey: put.adapterKey,
        version: latest.version,
      });
    }
    if (latest.adapter_key !== put.adapterKey) {
      clearEarlierAdapterKeys(database, blockTarget, latest.version);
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
    clearAdapterKeyFromOtherRows(database, {
      ...blockTarget,
      adapterKey: put.adapterKey,
      version: nextVersion,
    });
  }
  if (latest !== null) {
    database
      .query(
        "DELETE FROM block_entries WHERE record_id = ? AND section = ? AND block_key = ? AND plain_text IS NULL",
      )
      .run(input.recordId, input.section, put.blockKey);
    clearEarlierAdapterKeys(database, blockTarget, nextVersion);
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

export function commitBlockEntries(
  selection: ItemStoreSelection,
  input: CommitBlockEntriesInput,
): StoreWriteOutcome<void> {
  return writingStore(selection, (database) => {
    const sectionTarget: SectionTarget = {
      recordId: input.recordId,
      section: input.section,
    };
    const storedEntries = sectionBlockEntriesIn(database, sectionTarget);
    for (const blockKey of input.resolveLeftNoteKeys(storedEntries)) {
      leaveNoteForBlock(database, { ...sectionTarget, blockKey });
    }
    for (const put of input.puts) {
      commitPutEntry(database, input, put);
    }
    database
      .query(
        "DELETE FROM pending_publications WHERE record_id = ? AND section = ?",
      )
      .run(input.recordId, input.section);
  });
}

type PendingDeleteInput = SectionTarget & {
  readonly operationId: string;
};

export function deletePendingPublication(
  selection: ItemStoreSelection,
  input: PendingDeleteInput,
): StoreWriteOutcome<void> {
  return writingStore(selection, (database) => {
    database
      .query(
        "DELETE FROM pending_publications WHERE record_id = ? AND section = ? AND operation_id = ?",
      )
      .run(input.recordId, input.section, input.operationId);
  });
}
