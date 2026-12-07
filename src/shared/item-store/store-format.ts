import type { Database } from "bun:sqlite";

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
} as const;

export function applyStoreFormatVersion(
  store: Database,
  version: keyof typeof formatStatementsByVersion,
): void {
  for (const statement of formatStatementsByVersion[version]) {
    store.run(statement);
  }
}
