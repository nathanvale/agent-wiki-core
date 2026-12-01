import { Database } from "bun:sqlite";
import { mkdirSync, statSync } from "node:fs";
import type { ItemStoreSelection } from "./identity.ts";

const currentStoreFormatVersion = 2;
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
];

const defaultStoreRepair =
  "wait for a running push to end and run the command again; if the store names another store ID or is corrupt, restore the matching store file or item-store-id.json. A broken store is never read as an empty one.";

class ItemStoreProblem extends Error {
  readonly repair: string;

  constructor(message: string, repair = defaultStoreRepair) {
    super(message);
    this.name = "ItemStoreProblem";
    this.repair = repair;
  }
}

export type StoreOutcome<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "missing" }
  | { readonly kind: "refused"; readonly message: string };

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
    throw new ItemStoreProblem("invalid store format version");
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
    `move the core pin forward to a release that reads store format version ${String(formatVersion)}.`,
  );
}

function assertIdentity(
  database: Database,
  selection: ItemStoreSelection,
): void {
  if (!hasTable(database, "meta"))
    throw new ItemStoreProblem("the database holds no store identity");
  if (metaValue(database, "store_id") !== selection.storeId)
    throw new ItemStoreProblem("the database names another store ID");
  const algorithm = Number(metaValue(database, "fingerprint_algorithm"));
  if (!Number.isInteger(algorithm) || algorithm !== fingerprintAlgorithmVersion)
    throw new ItemStoreProblem(
      "the database has an unsupported fingerprint algorithm",
    );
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
      throw new ItemStoreProblem("the database holds no store identity");
    return initializeNewStore(database, selection, steps);
  }
  assertIdentity(database, selection);
  let version = current;
  for (const step of steps) {
    if (step.version <= version) continue;
    step.apply(database);
    setStoreFormatVersion(database, step.version);
    version = step.version;
  }
  return version;
}

const inaccessiblePathRepair =
  "make sure the item-store folder is a readable, writable directory and run the command again.";

function isInaccessiblePathCode(code: unknown): boolean {
  return code === "ENOTDIR" || code === "EACCES" || code === "EPERM";
}

function problemText(error: unknown, code: unknown): string {
  if (error instanceof ItemStoreProblem) return error.message;
  if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED")
    return "the store is busy";
  if (code === "SQLITE_CORRUPT" || code === "SQLITE_NOTADB")
    return "the store file is corrupt";
  if (
    typeof code === "string" &&
    (code.startsWith("SQLITE_READONLY") || code === "SQLITE_CANTOPEN")
  )
    return "the store or its folder is not writable";
  if (isInaccessiblePathCode(code))
    return "the item-store path cannot be accessed";
  return `the store cannot be opened (${typeof code === "string" ? code : "unknown error"})`;
}

function storeRefusalMessage(error: unknown): string {
  const code: unknown = Reflect.get(Object(error), "code");
  const repair =
    error instanceof ItemStoreProblem
      ? error.repair
      : isInaccessiblePathCode(code)
        ? inaccessiblePathRepair
        : defaultStoreRepair;
  return `The item store cannot be used: ${problemText(error, code)}. Repair: ${repair}`;
}

export function readingStore<T>(
  selection: ItemStoreSelection,
  read: (database: Database) => T,
): StoreOutcome<T> {
  let database: Database | null = null;
  try {
    if (storeFileIsMissing(selection)) return { kind: "missing" };
    database = openForRead(selection);
    const formatVersion = storeFormatVersionOf(database);
    if (formatVersion < 0)
      throw new ItemStoreProblem("invalid store format version");
    assertFormatNotNewer(formatVersion, currentStoreFormatVersion);
    if (formatVersion === 0) {
      if (hasAnyTable(database))
        throw new ItemStoreProblem("the database holds no store identity");
      return { kind: "missing" };
    }
    assertIdentity(database, selection);
    return { kind: "ok", value: read(database) };
  } catch (error) {
    return { kind: "refused", message: storeRefusalMessage(error) };
  } finally {
    database?.close();
  }
}

export function writingStore<T>(
  selection: ItemStoreSelection,
  write: (database: Database) => T,
): T {
  const database = openForPush(selection);
  try {
    const holder: {
      outcome:
        | { readonly ok: true; readonly value: T }
        | { readonly ok: false };
    } = { outcome: { ok: false } };
    database
      .transaction(() => {
        runStoreUpgrades(database, selection);
        holder.outcome = { ok: true, value: write(database) };
      })
      .immediate();
    if (!holder.outcome.ok)
      throw new Error("Item store write transaction produced no result.");
    return holder.outcome.value;
  } finally {
    database.close();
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
    return { kind: "refused", message: storeRefusalMessage(error) };
  } finally {
    database?.close();
  }
}
