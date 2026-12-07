import { Database } from "bun:sqlite";
import { accessSync, constants, lstatSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { BatchFinding, StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { ItemStoreSelection } from "./identity.ts";
import { missingStoreLayoutProblem } from "./layout.ts";
import {
  ItemStoreBatchFindings,
  ItemStoreEpochStale,
  ItemStoreProblem,
  storeFolderRepair,
  refuseStoreLayout,
  storeRefusalFrom,
} from "./refusals.ts";
import type { StoreRefusalReason } from "./refusals.ts";
export { ItemStoreBatchFindings, ItemStoreEpochStale, refuseStoreLayout };
export type { StoreRefusalReason };
import { applyStoreFormatVersion } from "./store-format.ts";

const currentStoreFormatVersion = 6;
const fingerprintAlgorithmVersion = 1;
const busyTimeoutMilliseconds = 2000;

export type StoreUpgradeStep = {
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
];

export type StoreOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "missing" }
  | { readonly kind: "epoch-stale"; readonly storeEpoch: StoreEpoch }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

export type StoreWriteOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  | {
      readonly kind: "batch-refused";
      readonly findings: readonly BatchFinding[];
    }
  | { readonly kind: "epoch-stale"; readonly storeEpoch: StoreEpoch }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

export type OpenItemStore = {
  readonly check: (
    inspect: (
      store: Database,
      formatVersion: number,
    ) => readonly BatchFinding[],
  ) => StoreWriteOutcome<null>;
  readonly commit: <T>(write: (store: Database) => T) => StoreWriteOutcome<T>;
  readonly close: () => void;
};

type StoreOpenOutcome =
  | { readonly kind: "ok"; readonly store: OpenItemStore }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

function storeFileIsMissing(selection: ItemStoreSelection): boolean {
  return statSync(selection.path, { throwIfNoEntry: false }) === undefined;
}

function openForPush(selection: ItemStoreSelection): Database {
  mkdirSync(selection.folder, { recursive: true });
  const database = new Database(selection.path, {
    create: true,
    readwrite: true,
  });
  database.run(`PRAGMA busy_timeout = ${String(busyTimeoutMilliseconds)}`);
  database.run("PRAGMA journal_mode = DELETE");
  return database;
}

function openForRead(selection: ItemStoreSelection): Database {
  const database = new Database(selection.path, {
    create: false,
    readwrite: true,
  });
  database.run(`PRAGMA busy_timeout = ${String(busyTimeoutMilliseconds)}`);
  return database;
}

export function storeFormatVersionOf(database: Database): number {
  const row = database
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get();
  return row?.user_version ?? 0;
}

function setStoreFormatVersion(database: Database, version: number): void {
  if (!Number.isInteger(version) || version < 0)
    throw new ItemStoreProblem("invalid store format version", "corrupt");
  database.run(`PRAGMA user_version = ${String(version)}`);
}

function metaValue(database: Database, key: string): string | null {
  const row = database
    .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
    .get(key);
  return row?.value ?? null;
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

function hasAnyTable(database: Database): boolean {
  return (
    database
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' LIMIT 1",
      )
      .get() !== null
  );
}

function assertFormatNotNewer(formatVersion: number, maxVersion: number): void {
  if (formatVersion <= maxVersion) return;
  throw new ItemStoreProblem(
    `the store format version (${String(formatVersion)}) is newer than this core (${String(maxVersion)})`,
    "newer-format",
    `move the core pin forward to a release that reads store format version ${String(formatVersion)}.`,
  );
}

function assertIdentity(
  database: Database,
  selection: ItemStoreSelection,
): void {
  if (!hasTable(database, "meta"))
    throw new ItemStoreProblem(
      "the database holds no store identity",
      "identity",
    );
  if (metaValue(database, "store_id") !== selection.storeId)
    throw new ItemStoreProblem(
      "the database names another store ID",
      "identity",
    );
  const algorithm = Number(metaValue(database, "fingerprint_algorithm"));
  if (!Number.isInteger(algorithm) || algorithm !== fingerprintAlgorithmVersion)
    throw new ItemStoreProblem(
      "the database has an unsupported fingerprint algorithm",
      "identity",
    );
}

function assertStoreLayout(database: Database, formatVersion: number): void {
  const problem = missingStoreLayoutProblem(database, formatVersion);
  if (problem !== null) throw new ItemStoreProblem(problem, "corrupt");
}

function initializeNewStore(
  database: Database,
  selection: ItemStoreSelection,
  steps: readonly StoreUpgradeStep[],
): number {
  let version = 0;
  for (const step of steps) {
    step.apply(database);
    if (step.version === 1) {
      const insert = database.query(
        "INSERT INTO meta (key, value) VALUES (?, ?)",
      );
      insert.run("store_id", selection.storeId);
      insert.run("fingerprint_algorithm", String(fingerprintAlgorithmVersion));
    }
    setStoreFormatVersion(database, step.version);
    version = step.version;
  }
  return version;
}

function runStoreUpgrades(
  database: Database,
  selection: ItemStoreSelection,
  steps: readonly StoreUpgradeStep[] = storeUpgradeSteps,
): number {
  const maxVersion = steps.at(-1)?.version ?? 0;
  const current = storeFormatVersionOf(database);
  assertFormatNotNewer(current, maxVersion);
  if (current === 0) {
    if (hasAnyTable(database))
      throw new ItemStoreProblem(
        "the database holds no store identity",
        "identity",
      );
    return initializeNewStore(database, selection, steps);
  }
  assertIdentity(database, selection);
  assertStoreLayout(database, current);
  let version = current;
  for (const step of steps) {
    if (step.version <= version) continue;
    step.apply(database);
    setStoreFormatVersion(database, step.version);
    version = step.version;
  }
  return version;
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

function verifyStoreFormatAndIdentity(
  database: Database,
  selection: ItemStoreSelection,
): "empty" | "ready" {
  const formatVersion = storeFormatVersionOf(database);
  if (formatVersion < 0)
    throw new ItemStoreProblem("invalid store format version", "corrupt");
  assertFormatNotNewer(formatVersion, currentStoreFormatVersion);
  if (formatVersion === 0) {
    if (hasAnyTable(database))
      throw new ItemStoreProblem(
        "the database holds no store identity",
        "identity",
      );
    return "empty";
  }
  assertIdentity(database, selection);
  assertStoreLayout(database, formatVersion);
  return "ready";
}

export function openItemStoreForPush(
  selection: ItemStoreSelection,
): StoreOpenOutcome {
  let database: Database | null = null;
  try {
    assertWritableFolder(selection.folder);
    if (storeFileIsMissing(selection)) {
      return {
        kind: "ok",
        store: {
          check: () => ({ kind: "ok", value: null }),
          commit: <T>(write: (store: Database) => T): StoreWriteOutcome<T> =>
            writingStore(selection, write),
          close: () => {},
        },
      };
    }
    accessSync(selection.path, constants.R_OK | constants.W_OK);
    database = openForPush(selection);
    database.run("BEGIN IMMEDIATE");
    verifyStoreFormatAndIdentity(database, selection);
    const opened = database;
    database = null;
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      rollbackIfActive(opened);
      opened.close();
    };
    return {
      kind: "ok",
      store: {
        check: (inspect): StoreWriteOutcome<null> => {
          try {
            const findings = inspect(opened, storeFormatVersionOf(opened));
            return findings.length === 0
              ? { kind: "ok", value: null }
              : { kind: "batch-refused", findings };
          } catch (error) {
            if (error instanceof ItemStoreEpochStale) {
              return { kind: "epoch-stale", storeEpoch: error.storeEpoch };
            }
            return { kind: "refused", ...storeRefusalFrom(error) };
          }
        },
        commit: <T>(write: (store: Database) => T): StoreWriteOutcome<T> => {
          try {
            runStoreUpgrades(opened, selection);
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
            return { kind: "refused", ...storeRefusalFrom(error) };
          } finally {
            close();
          }
        },
        close,
      },
    };
  } catch (error) {
    return { kind: "refused", ...storeRefusalFrom(error) };
  } finally {
    if (database !== null) {
      rollbackIfActive(database);
      database.close();
    }
  }
}

export function optionalStoreReadOutcome<T>(outcome: StoreOutcome<T>):
  | T
  | { readonly kind: "no-store" }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    } {
  switch (outcome.kind) {
    case "ok":
      return outcome.value;
    case "missing":
      return { kind: "no-store" };
    case "epoch-stale":
      return {
        kind: "refused",
        reason: "store-error",
        message: `The item store epoch is ${String(outcome.storeEpoch)}.`,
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
): StoreOutcome<T> {
  let database: Database | null = null;
  try {
    if (storeFileIsMissing(selection)) return { kind: "missing" };
    database = openForRead(selection);
    database.run("BEGIN");
    if (verifyStoreFormatAndIdentity(database, selection) === "empty")
      return { kind: "missing" };
    return { kind: "ok", value: read(database) };
  } catch (error) {
    if (error instanceof ItemStoreEpochStale) {
      return { kind: "epoch-stale", storeEpoch: error.storeEpoch };
    }
    return { kind: "refused", ...storeRefusalFrom(error) };
  } finally {
    if (database !== null) {
      rollbackIfActive(database);
      database.close();
    }
  }
}

export function writingStore<T>(
  selection: ItemStoreSelection,
  write: (database: Database) => T,
): StoreWriteOutcome<T> {
  let database: Database | null = null;
  try {
    const opened = openForPush(selection);
    database = opened;
    const holder: {
      outcome:
        | { readonly ok: true; readonly value: T }
        | { readonly ok: false };
    } = { outcome: { ok: false } };
    opened
      .transaction(() => {
        runStoreUpgrades(opened, selection);
        holder.outcome = { ok: true, value: write(opened) };
      })
      .immediate();
    if (!holder.outcome.ok)
      throw new ItemStoreProblem(
        "item store write transaction produced no result",
        "store-error",
      );
    return { kind: "ok", value: holder.outcome.value };
  } catch (error) {
    if (error instanceof ItemStoreBatchFindings)
      return { kind: "batch-refused", findings: error.findings };
    if (error instanceof ItemStoreEpochStale) {
      return { kind: "epoch-stale", storeEpoch: error.storeEpoch };
    }
    return { kind: "refused", ...storeRefusalFrom(error) };
  } finally {
    database?.close();
  }
}

export function upgradeItemStore(
  selection: ItemStoreSelection,
  steps: readonly StoreUpgradeStep[] = storeUpgradeSteps,
): StoreOutcome<{ readonly formatVersion: number }> {
  let database: Database | null = null;
  try {
    if (storeFileIsMissing(selection)) return { kind: "missing" };
    const opened = openForPush(selection);
    database = opened;
    let formatVersion = 0;
    opened
      .transaction(() => {
        formatVersion = runStoreUpgrades(opened, selection, steps);
      })
      .immediate();
    return { kind: "ok", value: { formatVersion } };
  } catch (error) {
    return { kind: "refused", ...storeRefusalFrom(error) };
  } finally {
    database?.close();
  }
}
