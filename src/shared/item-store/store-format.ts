import type { Database } from "bun:sqlite";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { ItemStoreSelection } from "./identity.ts";
import { missingStoreLayoutProblem } from "./layout.ts";
import { ItemStoreProblem } from "./refusals.ts";

const currentStoreFormatVersion = 9;
const fingerprintAlgorithmVersion = 1;

const formatStatementsByVersion = {
  1: [
    "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS revisions (arrival INTEGER PRIMARY KEY, source TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, kind TEXT NOT NULL, record TEXT NOT NULL, locator TEXT NOT NULL, occurred TEXT NOT NULL, occurred_ms INTEGER NOT NULL, channel TEXT, text TEXT, refers_to_from TEXT, refers_to_through TEXT, arrived_at TEXT NOT NULL, operation_id TEXT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS revisions_by_item ON revisions (source, id, arrival)",
    "CREATE TABLE IF NOT EXISTS coverage (claim INTEGER PRIMARY KEY, operation_id TEXT NOT NULL, source TEXT NOT NULL, record TEXT NOT NULL, from_instant TEXT NOT NULL, through_instant TEXT NOT NULL, from_ms INTEGER NOT NULL, through_ms INTEGER NOT NULL, UNIQUE (source, record, from_ms, through_ms))",
    "CREATE TABLE IF NOT EXISTS record_marks (record TEXT PRIMARY KEY, mark TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS receipts (operation_id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, batch_fingerprint TEXT NOT NULL, added INTEGER NOT NULL, revised INTEGER NOT NULL, unchanged INTEGER NOT NULL, highest_arrival INTEGER NOT NULL)",
    "CREATE INDEX IF NOT EXISTS receipts_by_fingerprint ON receipts (batch_fingerprint)",
  ],
  2: [
    "CREATE TABLE IF NOT EXISTS block_entries (record_id TEXT NOT NULL, section TEXT NOT NULL, block_key TEXT NOT NULL, version INTEGER NOT NULL, seal TEXT NOT NULL, fields TEXT NOT NULL, written_at TEXT NOT NULL, route TEXT NOT NULL, operation_id TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('in-note', 'left-note')), adapter_key TEXT, plain_text TEXT, PRIMARY KEY (record_id, section, block_key, version))",
    "CREATE TABLE IF NOT EXISTS pending_publications (record_id TEXT NOT NULL, section TEXT NOT NULL, intent_key TEXT NOT NULL, command_identity TEXT NOT NULL, operation_id TEXT NOT NULL, base_blocks TEXT NOT NULL, target_blocks TEXT NOT NULL, step_state TEXT, PRIMARY KEY (record_id, section))",
  ],
  3: [
    "CREATE TABLE record_marks_v3 (record TEXT PRIMARY KEY, mark TEXT NOT NULL CHECK (mark IN ('filed', 'unfiled')))",
    "INSERT INTO record_marks_v3 (record, mark) SELECT record, mark FROM record_marks",
    "DROP TABLE record_marks",
    "ALTER TABLE record_marks_v3 RENAME TO record_marks",
  ],
  4: [
    "ALTER TABLE receipts ADD COLUMN arrived_at TEXT",
    "UPDATE receipts SET arrived_at = (SELECT arrived_at FROM revisions WHERE revisions.operation_id = receipts.operation_id ORDER BY arrival DESC LIMIT 1) WHERE arrived_at IS NULL",
  ],
  5: [
    "CREATE TABLE revisions_v5 (arrival INTEGER PRIMARY KEY, source TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, kind TEXT NOT NULL, record TEXT, party TEXT, locator TEXT NOT NULL, occurred TEXT NOT NULL, occurred_ms INTEGER NOT NULL, channel TEXT, text TEXT, refers_to_from TEXT, refers_to_through TEXT, arrived_at TEXT NOT NULL, operation_id TEXT NOT NULL, CHECK ((record IS NOT NULL AND party IS NULL) OR (record IS NULL AND party IS NOT NULL)))",
    "INSERT INTO revisions_v5 (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) SELECT arrival, source, id, fingerprint, kind, record, NULL, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id FROM revisions",
    "DROP TABLE revisions",
    "ALTER TABLE revisions_v5 RENAME TO revisions",
    "CREATE INDEX revisions_by_item ON revisions (source, id, arrival)",
    "CREATE TABLE coverage_v5 (claim INTEGER PRIMARY KEY, operation_id TEXT NOT NULL, source TEXT NOT NULL, record TEXT, party TEXT, from_instant TEXT NOT NULL, through_instant TEXT NOT NULL, from_ms INTEGER NOT NULL, through_ms INTEGER NOT NULL, CHECK ((record IS NOT NULL AND party IS NULL) OR (record IS NULL AND party IS NOT NULL)))",
    "INSERT INTO coverage_v5 (claim, operation_id, source, record, party, from_instant, through_instant, from_ms, through_ms) SELECT claim, operation_id, source, record, NULL, from_instant, through_instant, from_ms, through_ms FROM coverage",
    "DROP TABLE coverage",
    "ALTER TABLE coverage_v5 RENAME TO coverage",
    "CREATE UNIQUE INDEX coverage_unique_span ON coverage (source, COALESCE(record, ''), COALESCE(party, ''), from_ms, through_ms)",
  ],
  6: [
    "CREATE TABLE receipts_v6 (operation_id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, batch_fingerprint TEXT, added INTEGER, revised INTEGER, unchanged INTEGER, retracted INTEGER, retractions_unchanged INTEGER, highest_arrival INTEGER NOT NULL, arrived_at TEXT, store_epoch INTEGER NOT NULL DEFAULT 0)",
    "INSERT INTO receipts_v6 (operation_id, sequence, batch_fingerprint, added, revised, unchanged, retracted, retractions_unchanged, highest_arrival, arrived_at, store_epoch) SELECT operation_id, sequence, batch_fingerprint, added, revised, unchanged, 0, 0, highest_arrival, arrived_at, 0 FROM receipts",
    "DROP TABLE receipts",
    "ALTER TABLE receipts_v6 RENAME TO receipts",
    "CREATE INDEX receipts_by_fingerprint ON receipts (batch_fingerprint)",
    "CREATE TABLE IF NOT EXISTS retractions (source TEXT NOT NULL, id TEXT NOT NULL, record TEXT, party TEXT, operation_id TEXT NOT NULL, arrival INTEGER NOT NULL UNIQUE, arrived_at TEXT NOT NULL, PRIMARY KEY (source, id), CHECK ((record IS NOT NULL AND party IS NULL) OR (record IS NULL AND party IS NOT NULL)))",
    "CREATE TABLE IF NOT EXISTS erasure_runs (request_id TEXT PRIMARY KEY, first_operation_id TEXT NOT NULL, operation_ids TEXT NOT NULL, store_format_version INTEGER NOT NULL, store_epoch INTEGER NOT NULL, phase TEXT NOT NULL CHECK (phase IN ('prepared', 'removed', 'cleaned', 'completed')))",
    "CREATE TABLE IF NOT EXISTS erasure_plan (request_id TEXT PRIMARY KEY, record TEXT NOT NULL, party_keys TEXT NOT NULL, item_keys TEXT NOT NULL)",
    "INSERT OR REPLACE INTO meta (key, value) VALUES ('store_epoch', '0')",
    "INSERT OR REPLACE INTO meta (key, value) VALUES ('highest_arrival', CAST(COALESCE((SELECT MAX(arrival) FROM revisions), 0) AS TEXT))",
  ],
  7: [
    "CREATE TABLE revisions_v7 (arrival INTEGER PRIMARY KEY, source TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, kind TEXT NOT NULL, record TEXT, party TEXT, locator TEXT NOT NULL, occurred TEXT NOT NULL, occurred_ms INTEGER NOT NULL, channel TEXT, text TEXT, refers_to_from TEXT, refers_to_through TEXT, consent_from TEXT, consent_recorded TEXT, consent_reference TEXT, arrived_at TEXT NOT NULL, operation_id TEXT NOT NULL, CHECK ((record IS NOT NULL AND party IS NULL) OR (record IS NULL AND party IS NOT NULL)), CHECK ((consent_from IS NULL AND consent_recorded IS NULL AND consent_reference IS NULL) OR (consent_from IS NOT NULL AND consent_from = 'all-participants' AND consent_recorded IS NOT NULL AND consent_recorded GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')))",
    "INSERT INTO revisions_v7 (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, consent_from, consent_recorded, consent_reference, arrived_at, operation_id) SELECT arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, NULL, NULL, NULL, arrived_at, operation_id FROM revisions",
    "DROP TABLE revisions",
    "ALTER TABLE revisions_v7 RENAME TO revisions",
    "CREATE INDEX revisions_by_item ON revisions (source, id, arrival)",
  ],
  8: [
    "CREATE TABLE IF NOT EXISTS reopen_requests (record_id TEXT NOT NULL, chapter_key TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('proposed', 'open', 'closed')), reason TEXT NOT NULL DEFAULT '', proposed_lines TEXT NOT NULL DEFAULT '', target_seal TEXT NOT NULL, revised_after_log_row INTEGER, opened_at TEXT NOT NULL, updated_at TEXT NOT NULL, closed_at TEXT, operation_id TEXT NOT NULL, PRIMARY KEY (record_id, chapter_key), CHECK ((state = 'proposed' AND reason = '' AND proposed_lines <> '' AND closed_at IS NULL AND revised_after_log_row IS NULL) OR (state = 'open' AND reason <> '' AND closed_at IS NULL AND revised_after_log_row IS NULL) OR (state = 'closed' AND closed_at IS NOT NULL AND (revised_after_log_row IS NULL OR (reason <> '' AND revised_after_log_row >= 0)))))",
    "CREATE UNIQUE INDEX IF NOT EXISTS reopen_requests_one_open_per_record ON reopen_requests (record_id) WHERE state = 'open'",
  ],
  9: [
    "CREATE TABLE revisions_v9 (arrival INTEGER PRIMARY KEY, source TEXT NOT NULL, id TEXT NOT NULL, fingerprint TEXT NOT NULL, kind TEXT NOT NULL, record TEXT, party TEXT, locator TEXT NOT NULL, occurred TEXT, occurred_ms INTEGER, created_at TEXT, created_at_ms INTEGER, due_day TEXT, due_at TEXT, due_at_ms INTEGER, completion_kind TEXT, completion_at TEXT, completion_at_ms INTEGER, origin_key TEXT, channel TEXT, text TEXT, refers_to_from TEXT, refers_to_through TEXT, consent_from TEXT, consent_recorded TEXT, consent_reference TEXT, arrived_at TEXT NOT NULL, operation_id TEXT NOT NULL, CHECK ((record IS NOT NULL AND party IS NULL) OR (record IS NULL AND party IS NOT NULL)), CHECK ((consent_from IS NULL AND consent_recorded IS NULL AND consent_reference IS NULL) OR (consent_from IS NOT NULL AND consent_from = 'all-participants' AND consent_recorded IS NOT NULL AND consent_recorded GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')), CHECK ((occurred IS NULL AND occurred_ms IS NULL AND party IS NULL) OR (occurred IS NOT NULL AND occurred_ms IS NOT NULL)), CHECK ((created_at IS NULL AND created_at_ms IS NULL) OR (created_at IS NOT NULL AND created_at_ms IS NOT NULL)), CHECK (due_day IS NULL OR due_at IS NULL), CHECK ((due_at IS NULL AND due_at_ms IS NULL) OR (due_at IS NOT NULL AND due_at_ms IS NOT NULL)), CHECK (completion_kind IS NULL OR completion_kind IN ('open', 'completed')), CHECK (completion_at IS NULL OR (completion_kind IS NOT NULL AND completion_kind = 'completed')), CHECK ((completion_at IS NULL AND completion_at_ms IS NULL) OR (completion_at IS NOT NULL AND completion_at_ms IS NOT NULL)))",
    "INSERT INTO revisions_v9 (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, created_at, created_at_ms, due_day, due_at, due_at_ms, completion_kind, completion_at, completion_at_ms, origin_key, channel, text, refers_to_from, refers_to_through, consent_from, consent_recorded, consent_reference, arrived_at, operation_id) SELECT arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, channel, text, refers_to_from, refers_to_through, consent_from, consent_recorded, consent_reference, arrived_at, operation_id FROM revisions",
    "DROP TABLE revisions",
    "ALTER TABLE revisions_v9 RENAME TO revisions",
    "CREATE INDEX revisions_by_item ON revisions (source, id, arrival)",
  ],
} as const;

export function applyStoreFormatVersion(
  store: Database,
  version: keyof typeof formatStatementsByVersion,
): void {
  for (const statement of formatStatementsByVersion[version]) {
    store.run(statement);
  }
}

function readFormatVersion(itemStore: Database): number {
  const row = itemStore
    .query<{ user_version: number }, []>("PRAGMA user_version")
    .get();
  return row?.user_version ?? 0;
}

function setFormatVersion(itemStore: Database, version: number): void {
  if (!Number.isInteger(version) || version < 0)
    throw new ItemStoreProblem("invalid store format version", "corrupt");
  itemStore.run(`PRAGMA user_version = ${String(version)}`);
}

export function readStoreValue(
  itemStore: Database,
  key: string,
): string | null {
  const row = itemStore
    .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
    .get(key);
  return row?.value ?? null;
}

function tableExists(itemStore: Database, name: string): boolean {
  return (
    itemStore
      .query<{ name: string }, [string]>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get(name) !== null
  );
}

function hasAnyTable(itemStore: Database): boolean {
  return (
    itemStore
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
  itemStore: Database,
  selection: ItemStoreSelection,
): void {
  if (!tableExists(itemStore, "meta"))
    throw new ItemStoreProblem(
      "the database holds no store identity",
      "identity",
    );
  if (readStoreValue(itemStore, "store_id") !== selection.storeId)
    throw new ItemStoreProblem(
      "the database names another store ID",
      "identity",
    );
  const algorithm = Number(readStoreValue(itemStore, "fingerprint_algorithm"));
  if (!Number.isInteger(algorithm) || algorithm !== fingerprintAlgorithmVersion)
    throw new ItemStoreProblem(
      "the database has an unsupported fingerprint algorithm",
      "identity",
    );
}

function assertStoreLayout(itemStore: Database, formatVersion: number): void {
  const problem = missingStoreLayoutProblem(itemStore, formatVersion);
  if (problem !== null) throw new ItemStoreProblem(problem, "corrupt");
}

type FormatStep = {
  readonly version: number;
  readonly apply: (itemStore: Database) => void;
};

function initializeNewStore(
  itemStore: Database,
  selection: ItemStoreSelection,
  steps: readonly FormatStep[],
  initialEpoch?: StoreEpoch,
): number {
  let version = 0;
  for (const step of steps) {
    step.apply(itemStore);
    if (step.version === 1) {
      const insert = itemStore.query(
        "INSERT INTO meta (key, value) VALUES (?, ?)",
      );
      insert.run("store_id", selection.storeId);
      insert.run("fingerprint_algorithm", String(fingerprintAlgorithmVersion));
    }
    setFormatVersion(itemStore, step.version);
    version = step.version;
  }
  if (version >= 6 && initialEpoch !== undefined && initialEpoch > 0) {
    itemStore
      .query("UPDATE meta SET value = ? WHERE key = 'store_epoch'")
      .run(String(initialEpoch));
  }
  return version;
}

export function runStoreFormatSteps(
  itemStore: Database,
  selection: ItemStoreSelection,
  steps: readonly FormatStep[],
  initialEpoch?: StoreEpoch,
): number {
  const maxVersion = steps.at(-1)?.version ?? 0;
  const current = readFormatVersion(itemStore);
  assertFormatNotNewer(current, maxVersion);
  if (current === 0) {
    if (hasAnyTable(itemStore))
      throw new ItemStoreProblem(
        "the database holds no store identity",
        "identity",
      );
    return initializeNewStore(itemStore, selection, steps, initialEpoch);
  }
  assertIdentity(itemStore, selection);
  assertStoreLayout(itemStore, current);
  let version = current;
  for (const step of steps) {
    if (step.version <= version) continue;
    step.apply(itemStore);
    setFormatVersion(itemStore, step.version);
    version = step.version;
  }
  return version;
}

export function verifyStoreFormatAndIdentity(
  itemStore: Database,
  selection: ItemStoreSelection,
): "empty" | "ready" {
  const formatVersion = readFormatVersion(itemStore);
  if (formatVersion < 0)
    throw new ItemStoreProblem("invalid store format version", "corrupt");
  assertFormatNotNewer(formatVersion, currentStoreFormatVersion);
  if (formatVersion === 0) {
    if (hasAnyTable(itemStore))
      throw new ItemStoreProblem(
        "the database holds no store identity",
        "identity",
      );
    return "empty";
  }
  assertIdentity(itemStore, selection);
  assertStoreLayout(itemStore, formatVersion);
  return "ready";
}
