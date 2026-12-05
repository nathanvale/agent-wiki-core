import { Database } from "bun:sqlite";
import { accessSync, constants, lstatSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { ItemStoreSelection } from "./identity.ts";
import { missingStoreLayoutProblem } from "./layout.ts";

const currentStoreFormatVersion = 3;
const fingerprintAlgorithmVersion = 1;
const busyTimeoutMilliseconds = 2000;

export type StoreUpgradeStep = {
  readonly version: number;
  readonly apply: (database: Database) => void;
};

const formatOneStatements: readonly string[] = [
  "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS revisions (arrival INTEGER PRIMARY KEY, source TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, kind TEXT NOT NULL, record TEXT NOT NULL, locator TEXT NOT NULL, occurred TEXT NOT NULL, occurred_ms INTEGER NOT NULL, channel TEXT, text TEXT, refers_to_from TEXT, refers_to_through TEXT, arrived_at TEXT NOT NULL, operation_id TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS revisions_by_item ON revisions (source, id, arrival)",
  "CREATE TABLE IF NOT EXISTS coverage (claim INTEGER PRIMARY KEY, operation_id TEXT NOT NULL, source TEXT NOT NULL, record TEXT NOT NULL, from_instant TEXT NOT NULL, through_instant TEXT NOT NULL, from_ms INTEGER NOT NULL, through_ms INTEGER NOT NULL, UNIQUE (source, record, from_ms, through_ms))",
  "CREATE TABLE IF NOT EXISTS record_marks (record TEXT PRIMARY KEY, mark TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS receipts (operation_id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, batch_fingerprint TEXT NOT NULL, added INTEGER NOT NULL, revised INTEGER NOT NULL, unchanged INTEGER NOT NULL, highest_arrival INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS receipts_by_fingerprint ON receipts (batch_fingerprint)",
];

const formatTwoStatements: readonly string[] = [
  "CREATE TABLE IF NOT EXISTS block_entries (record_id TEXT NOT NULL, section TEXT NOT NULL, block_key TEXT NOT NULL, version INTEGER NOT NULL, seal TEXT NOT NULL, fields TEXT NOT NULL, written_at TEXT NOT NULL, route TEXT NOT NULL, operation_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('in-note', 'left-note')), adapter_key TEXT, plain_text TEXT, PRIMARY KEY (record_id, section, block_key, version))",
  "CREATE TABLE IF NOT EXISTS pending_publications (record_id TEXT NOT NULL, section TEXT NOT NULL, intent_key TEXT NOT NULL, command_identity TEXT NOT NULL, operation_id TEXT NOT NULL, base_blocks TEXT NOT NULL, target_blocks TEXT NOT NULL, step_state TEXT, PRIMARY KEY (record_id, section))",
];

const formatThreeStatements: readonly string[] = [
  "CREATE TABLE record_marks_v3 (record TEXT PRIMARY KEY, mark TEXT NOT NULL CHECK (mark IN ('filed', 'unfiled')))",
  "INSERT INTO record_marks_v3 (record, mark) SELECT record, mark FROM record_marks",
  "DROP TABLE record_marks",
  "ALTER TABLE record_marks_v3 RENAME TO record_marks",
];

export const storeUpgradeSteps: readonly StoreUpgradeStep[] = [
  {
    version: 1,
    apply: (database) => {
      for (const statement of formatOneStatements) database.run(statement);
    },
  },
  {
    version: 2,
    apply: (database) => {
      for (const statement of formatTwoStatements) database.run(statement);
    },
  },
  {
    version: 3,
    apply: (database) => {
      for (const statement of formatThreeStatements) database.run(statement);
    },
  },
];

export type StoreRefusalReason =
  | "busy"
  | "not-writable"
  | "newer-format"
  | "identity"
  | "corrupt"
  | "store-error";

const defaultStoreRepair =
  "wait for a running push to end and run the command again; if the store names another store ID or is corrupt, restore the matching store file or item-store-id.json. A broken store is never read as an empty one.";

const busyStoreRepair =
  "wait for the running write to finish, or run state report to inspect it.";

const inaccessiblePathRepair =
  "make sure the item-store folder is a readable, writable directory and run the command again.";

class ItemStoreProblem extends Error {
  readonly reason: StoreRefusalReason;
  readonly repair: string;

  constructor(
    message: string,
    reason: StoreRefusalReason,
    repair = defaultStoreRepair,
  ) {
    super(message);
    this.name = "ItemStoreProblem";
    this.reason = reason;
    this.repair = repair;
  }
}

export type StoreOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "missing" }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

export type StoreWriteOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    };

export type OpenItemStore = {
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

function isInaccessiblePathCode(code: unknown): boolean {
  return code === "ENOTDIR" || code === "EACCES" || code === "EPERM";
}

function isReadonlySqliteCode(code: unknown): boolean {
  return (
    typeof code === "string" &&
    (code.startsWith("SQLITE_READONLY") || code === "SQLITE_CANTOPEN")
  );
}

function classifyStoreError(error: unknown): {
  readonly reason: StoreRefusalReason;
  readonly message: string;
} {
  if (error instanceof ItemStoreProblem) {
    return {
      reason: error.reason,
      message: `The item store cannot be used: ${error.message}. Repair: ${error.repair}`,
    };
  }
  const code: unknown = Reflect.get(Object(error), "code");
  if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED") {
    return {
      reason: "busy",
      message: `The item store cannot be used: the store is busy. Repair: ${busyStoreRepair}`,
    };
  }
  if (code === "SQLITE_CORRUPT" || code === "SQLITE_NOTADB") {
    return {
      reason: "corrupt",
      message: `The item store cannot be used: the store file is corrupt. Repair: ${defaultStoreRepair}`,
    };
  }
  if (isReadonlySqliteCode(code) || code === "EACCES" || code === "EPERM") {
    return {
      reason: "not-writable",
      message: `The item store cannot be used: the store or its folder is not writable. Repair: ${inaccessiblePathRepair}`,
    };
  }
  if (isInaccessiblePathCode(code)) {
    return {
      reason: "not-writable",
      message: `The item store cannot be used: the item-store path cannot be accessed. Repair: ${inaccessiblePathRepair}`,
    };
  }
  return {
    reason: "store-error",
    message: `The item store cannot be used: the store cannot be opened (${typeof code === "string" ? code : "unknown error"}). Repair: ${defaultStoreRepair}`,
  };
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
      inaccessiblePathRepair,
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
        commit: <T>(write: (store: Database) => T): StoreWriteOutcome<T> => {
          try {
            runStoreUpgrades(opened, selection);
            const value = write(opened);
            opened.run("COMMIT");
            return { kind: "ok", value };
          } catch (error) {
            rollbackIfActive(opened);
            return { kind: "refused", ...classifyStoreError(error) };
          } finally {
            close();
          }
        },
        close,
      },
    };
  } catch (error) {
    return { kind: "refused", ...classifyStoreError(error) };
  } finally {
    if (database !== null) {
      rollbackIfActive(database);
      database.close();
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
    if (verifyStoreFormatAndIdentity(database, selection) === "empty")
      return { kind: "missing" };
    return { kind: "ok", value: read(database) };
  } catch (error) {
    return { kind: "refused", ...classifyStoreError(error) };
  } finally {
    database?.close();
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
    return { kind: "refused", ...classifyStoreError(error) };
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
    return { kind: "refused", ...classifyStoreError(error) };
  } finally {
    database?.close();
  }
}
