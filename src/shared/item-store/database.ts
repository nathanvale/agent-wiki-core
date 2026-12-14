import { Database } from "bun:sqlite";
import { accessSync, constants, lstatSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { initialStoreEpoch } from "../../ingestion/batch/retractions/rules.ts";
import type { BatchFinding, StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { ErasureRequestId } from "../../ingestion/erasure/rules.ts";
import {
  assertOpenStoreEpochAndErasure,
  requireEpochFloor,
} from "./epoch-floor.ts";
import type { ItemStoreSelection } from "./identity.ts";
import {
  ItemStoreBatchFindings,
  ItemStoreEpochStale,
  ItemStoreProblem,
  storeFolderRepair,
  refuseStoreLayout,
  storeRefusalFrom,
} from "./refusals.ts";
import type { StoreRefusalReason } from "./rules.ts";
export { ItemStoreBatchFindings, refuseStoreLayout };
import {
  applyStoreFormatVersion,
  runStoreFormatSteps,
  verifyStoreFormatAndIdentity,
} from "./store-format.ts";
export { verifyStoreFormatAndIdentity };

const busyTimeoutMilliseconds = 2000;

type StoreUpgradeStep = {
  readonly version: number;
  readonly apply: (database: Database) => void;
};

export const storeUpgradeSteps: readonly StoreUpgradeStep[] = [
  { version: 1, apply: (store) => applyStoreFormatVersion(store, 1) },
  { version: 2, apply: (store) => applyStoreFormatVersion(store, 2) },
  { version: 3, apply: (store) => applyStoreFormatVersion(store, 3) },
  { version: 4, apply: (store) => applyStoreFormatVersion(store, 4) },
  { version: 5, apply: (store) => applyStoreFormatVersion(store, 5) },
  { version: 6, apply: (store) => applyStoreFormatVersion(store, 6) },
  { version: 7, apply: (store) => applyStoreFormatVersion(store, 7) },
  { version: 8, apply: (store) => applyStoreFormatVersion(store, 8) },
  { version: 9, apply: (store) => applyStoreFormatVersion(store, 9) },
];

export function storeFormatVersionOf(database: Database): number {
  const row = database
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get();
  return row?.user_version ?? 0;
}

export function hasTable(database: Database, name: string): boolean {
  return (
    database
      .query<{ name: string }, [string]>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get(name) !== null
  );
}

export type StoreOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "missing"; readonly storeEpoch?: StoreEpoch }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
    };

export type StoreWriteOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
    };

export type BatchWriteOutcome<T> =
  | StoreWriteOutcome<T>
  | {
      readonly kind: "batch-refused";
      readonly findings: readonly BatchFinding[];
    }
  | { readonly kind: "epoch-stale"; readonly storeEpoch: StoreEpoch };

type OpenStoreInspector<T> = (
  store: Database | null,
  formatVersion: number,
  floorEpoch: StoreEpoch,
) => T;

export type OpenItemStore = {
  readonly read: <T>(inspect: OpenStoreInspector<T>) => BatchWriteOutcome<T>;
  readonly check: (
    inspect: OpenStoreInspector<readonly BatchFinding[]>,
  ) => BatchWriteOutcome<null>;
  readonly commit: <T>(write: (store: Database) => T) => BatchWriteOutcome<T>;
  readonly close: () => void;
};

type StoreOpenOutcome =
  | { readonly kind: "ok"; readonly store: OpenItemStore }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
    };

function storeFileIsMissing(selection: ItemStoreSelection): boolean {
  return statSync(selection.path, { throwIfNoEntry: false }) === undefined;
}

function openWithPragmas(
  database: Database,
  pragmas: readonly string[],
): Database {
  try {
    database.run(`PRAGMA busy_timeout = ${String(busyTimeoutMilliseconds)}`);
    for (const pragma of pragmas) database.run(pragma);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function openForPush(selection: ItemStoreSelection): Database {
  mkdirSync(selection.folder, { recursive: true });
  return openWithPragmas(
    new Database(selection.path, { create: true, readwrite: true }),
    ["PRAGMA journal_mode = DELETE"],
  );
}

function openForRead(selection: ItemStoreSelection): Database {
  return openWithPragmas(
    new Database(selection.path, { create: false, readwrite: true }),
    [],
  );
}

type ExistingItemStoreOpenMode = "read-transaction" | "erasure";

export function openItemStoreReadOnly(storePath: string): Database {
  return openWithPragmas(new Database(storePath, { readonly: true }), []);
}

export function openExistingItemStore(
  selection: ItemStoreSelection,
  options: { readonly mode?: ExistingItemStoreOpenMode } = {},
): Database {
  const mode = options.mode ?? "read-transaction";
  if (mode === "erasure") {
    accessSync(selection.path, constants.R_OK | constants.W_OK);
  }
  const database = new Database(selection.path, {
    create: false,
    readwrite: true,
  });
  try {
    database.run(`PRAGMA busy_timeout = ${String(busyTimeoutMilliseconds)}`);
    if (mode === "erasure") {
      database.run("PRAGMA journal_mode = DELETE");
      database.run("PRAGMA secure_delete = ON");
      database.query("SELECT 1 FROM sqlite_master LIMIT 1").get();
    } else {
      database.run("BEGIN");
    }
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function assertWritableFolder(folder: string): void {
  let current = folder;
  while (lstatSync(current, { throwIfNoEntry: false }) === undefined) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  if (!statSync(current).isDirectory()) {
    throw new ItemStoreProblem(
      "the item-store path cannot be accessed",
      "not-writable",
      storeFolderRepair,
    );
  }
  accessSync(current, constants.R_OK | constants.W_OK | constants.X_OK);
}

function rollbackIfActive(database: Database): void {
  if (!database.inTransaction) return;
  database.run("ROLLBACK");
}

function rollbackAndClose(database: Database): void {
  try {
    rollbackIfActive(database);
  } finally {
    database.close();
  }
}

function runOpenStoreRead<T>(
  inspect: OpenStoreInspector<T>,
  open: {
    readonly store: Database | null;
    readonly formatVersion: number;
    readonly floorEpoch: StoreEpoch;
    readonly storePath: string;
  },
): BatchWriteOutcome<T> {
  const { store, formatVersion, floorEpoch, storePath } = open;
  try {
    return { kind: "ok", value: inspect(store, formatVersion, floorEpoch) };
  } catch (error) {
    if (error instanceof ItemStoreBatchFindings) {
      return { kind: "batch-refused", findings: error.findings };
    }
    if (error instanceof ItemStoreEpochStale) {
      return { kind: "epoch-stale", storeEpoch: error.storeEpoch };
    }
    return { kind: "refused", ...storeRefusalFrom(error, storePath) };
  }
}

function checkFromRead(
  outcome: BatchWriteOutcome<readonly BatchFinding[]>,
): BatchWriteOutcome<null> {
  if (outcome.kind !== "ok") return outcome;
  return outcome.value.length === 0
    ? { kind: "ok", value: null }
    : { kind: "batch-refused", findings: outcome.value };
}

export function openItemStoreForPush(
  selection: ItemStoreSelection,
): StoreOpenOutcome {
  let database: Database | null = null;
  try {
    const floorState = requireEpochFloor(selection);
    assertWritableFolder(selection.folder);
    if (storeFileIsMissing(selection)) {
      return {
        kind: "ok",
        store: {
          read: (inspect) =>
            runOpenStoreRead(inspect, {
              store: null,
              formatVersion: 0,
              floorEpoch: floorState.floor,
              storePath: selection.path,
            }),
          check: (inspect) =>
            checkFromRead(
              runOpenStoreRead(inspect, {
                store: null,
                formatVersion: 0,
                floorEpoch: floorState.floor,
                storePath: selection.path,
              }),
            ),
          commit: (write) => writingBatchStore(selection, write),
          close: () => {},
        },
      };
    }
    accessSync(selection.path, constants.R_OK | constants.W_OK);
    database = openForPush(selection);
    database.run("BEGIN IMMEDIATE");
    const state = verifyStoreFormatAndIdentity(database, selection);
    if (state === "ready") {
      assertOpenStoreEpochAndErasure(
        database,
        storeFormatVersionOf(database),
        floorState,
        { selection },
      );
    }
    const opened = database;
    database = null;
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      rollbackAndClose(opened);
    };
    const read = <T>(inspect: OpenStoreInspector<T>): BatchWriteOutcome<T> =>
      state === "empty"
        ? runOpenStoreRead(inspect, {
            store: null,
            formatVersion: 0,
            floorEpoch: floorState.floor,
            storePath: selection.path,
          })
        : runOpenStoreRead(inspect, {
            store: opened,
            formatVersion: storeFormatVersionOf(opened),
            floorEpoch: floorState.floor,
            storePath: selection.path,
          });
    return {
      kind: "ok",
      store: {
        read,
        check: (inspect) => checkFromRead(read(inspect)),
        commit: <T>(write: (store: Database) => T): BatchWriteOutcome<T> => {
          try {
            runStoreFormatSteps(
              opened,
              selection,
              storeUpgradeSteps,
              floorState.floor,
            );
            const value = write(opened);
            opened.run("COMMIT");
            return { kind: "ok", value };
          } catch (error) {
            rollbackIfActive(opened);
            if (error instanceof ItemStoreBatchFindings)
              return { kind: "batch-refused", findings: error.findings };
            if (error instanceof ItemStoreEpochStale) {
              return { kind: "epoch-stale", storeEpoch: error.storeEpoch };
            }
            return {
              kind: "refused",
              ...storeRefusalFrom(error, selection.path),
            };
          } finally {
            close();
          }
        },
        close,
      },
    };
  } catch (error) {
    return { kind: "refused", ...storeRefusalFrom(error, selection.path) };
  } finally {
    if (database !== null) rollbackAndClose(database);
  }
}

export function optionalStoreReadOutcome<T>(outcome: StoreOutcome<T>):
  | T
  | { readonly kind: "no-store"; readonly storeEpoch: StoreEpoch }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
    } {
  switch (outcome.kind) {
    case "ok":
      return outcome.value;
    case "missing":
      return {
        kind: "no-store",
        storeEpoch: outcome.storeEpoch ?? initialStoreEpoch,
      };
    case "refused":
      return outcome;
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function readingStore<T>(
  selection: ItemStoreSelection,
  read: (database: Database) => T,
  options: { readonly readOnly?: boolean } = {},
): StoreOutcome<T> {
  let database: Database | null = null;
  try {
    const floorState = requireEpochFloor(selection);
    if (storeFileIsMissing(selection)) {
      return { kind: "missing", storeEpoch: floorState.floor };
    }
    database =
      options.readOnly === true
        ? openItemStoreReadOnly(selection.path)
        : openForRead(selection);
    database.run("BEGIN");
    if (verifyStoreFormatAndIdentity(database, selection) === "empty") {
      return { kind: "missing", storeEpoch: floorState.floor };
    }
    assertOpenStoreEpochAndErasure(
      database,
      storeFormatVersionOf(database),
      floorState,
      { selection },
    );
    return { kind: "ok", value: read(database) };
  } catch (error) {
    return { kind: "refused", ...storeRefusalFrom(error, selection.path) };
  } finally {
    if (database !== null) rollbackAndClose(database);
  }
}

type StoreTransactionResult<T> =
  | { readonly commit: true; readonly value: T }
  | { readonly commit: false; readonly value: T };

function runWriteTransaction<T>(
  selection: ItemStoreSelection,
  write: (database: Database) => StoreTransactionResult<T>,
): T {
  let database: Database | null = null;
  try {
    const floorState = requireEpochFloor(selection);
    const opened = openForPush(selection);
    database = opened;
    opened.run("BEGIN IMMEDIATE");
    const state = verifyStoreFormatAndIdentity(opened, selection);
    if (state === "ready") {
      assertOpenStoreEpochAndErasure(
        opened,
        storeFormatVersionOf(opened),
        floorState,
        { selection },
      );
    }
    runStoreFormatSteps(opened, selection, storeUpgradeSteps, floorState.floor);
    const result = write(opened);
    opened.run(result.commit ? "COMMIT" : "ROLLBACK");
    return result.value;
  } finally {
    if (database !== null) rollbackAndClose(database);
  }
}

export function writingStoreTransaction<T>(
  selection: ItemStoreSelection,
  write: (database: Database) => StoreTransactionResult<T>,
): StoreWriteOutcome<T> {
  try {
    return { kind: "ok", value: runWriteTransaction(selection, write) };
  } catch (error) {
    return { kind: "refused", ...storeRefusalFrom(error, selection.path) };
  }
}

export function writingStore<T>(
  selection: ItemStoreSelection,
  write: (database: Database) => T,
): StoreWriteOutcome<T> {
  return writingStoreTransaction(selection, (database) => ({
    commit: true,
    value: write(database),
  }));
}

export function writingBatchStore<T>(
  selection: ItemStoreSelection,
  write: (database: Database) => T,
): BatchWriteOutcome<T> {
  try {
    return {
      kind: "ok",
      value: runWriteTransaction(selection, (database) => ({
        commit: true,
        value: write(database),
      })),
    };
  } catch (error) {
    if (error instanceof ItemStoreBatchFindings)
      return { kind: "batch-refused", findings: error.findings };
    if (error instanceof ItemStoreEpochStale) {
      return { kind: "epoch-stale", storeEpoch: error.storeEpoch };
    }
    return { kind: "refused", ...storeRefusalFrom(error, selection.path) };
  }
}
