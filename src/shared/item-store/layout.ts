import type { Database } from "bun:sqlite";

type RequiredTableLayout = {
  readonly version: number;
  readonly name: string;
  readonly columns: readonly string[];
};

const requiredStoreTables: readonly RequiredTableLayout[] = [
  {
    version: 1,
    name: "meta",
    columns: ["key", "value"],
  },
  {
    version: 1,
    name: "revisions",
    columns: [
      "arrival",
      "source",
      "id",
      "fingerprint",
      "kind",
      "record",
      "locator",
      "occurred",
      "occurred_ms",
      "channel",
      "text",
      "refers_to_from",
      "refers_to_through",
      "arrived_at",
      "operation_id",
    ],
  },
  {
    version: 1,
    name: "coverage",
    columns: [
      "claim",
      "operation_id",
      "source",
      "record",
      "from_instant",
      "through_instant",
      "from_ms",
      "through_ms",
    ],
  },
  {
    version: 1,
    name: "record_marks",
    columns: ["record", "mark"],
  },
  {
    version: 1,
    name: "receipts",
    columns: [
      "operation_id",
      "sequence",
      "batch_fingerprint",
      "added",
      "revised",
      "unchanged",
      "highest_arrival",
    ],
  },
  {
    version: 2,
    name: "block_entries",
    columns: [
      "record_id",
      "section",
      "block_key",
      "version",
      "seal",
      "fields",
      "written_at",
      "route",
      "operation_id",
      "state",
      "adapter_key",
      "plain_text",
    ],
  },
  {
    version: 2,
    name: "pending_publications",
    columns: [
      "record_id",
      "section",
      "intent_key",
      "command_identity",
      "operation_id",
      "base_blocks",
      "target_blocks",
      "step_state",
    ],
  },
  {
    version: 3,
    name: "record_marks",
    columns: ["record", "mark"],
  },
  {
    version: 4,
    name: "receipts",
    columns: [
      "operation_id",
      "sequence",
      "batch_fingerprint",
      "added",
      "revised",
      "unchanged",
      "highest_arrival",
      "arrived_at",
    ],
  },
  {
    version: 5,
    name: "revisions",
    columns: [
      "arrival",
      "source",
      "id",
      "fingerprint",
      "kind",
      "record",
      "party",
      "locator",
      "occurred",
      "occurred_ms",
      "channel",
      "text",
      "refers_to_from",
      "refers_to_through",
      "arrived_at",
      "operation_id",
    ],
  },
  {
    version: 5,
    name: "coverage",
    columns: [
      "claim",
      "operation_id",
      "source",
      "record",
      "party",
      "from_instant",
      "through_instant",
      "from_ms",
      "through_ms",
    ],
  },
  {
    version: 6,
    name: "receipts",
    columns: [
      "operation_id",
      "sequence",
      "batch_fingerprint",
      "added",
      "revised",
      "unchanged",
      "retracted",
      "retractions_unchanged",
      "highest_arrival",
      "arrived_at",
      "store_epoch",
    ],
  },
  {
    version: 6,
    name: "retractions",
    columns: [
      "source",
      "id",
      "record",
      "party",
      "operation_id",
      "arrival",
      "arrived_at",
    ],
  },
  {
    version: 6,
    name: "erasure_runs",
    columns: [
      "request_id",
      "first_operation_id",
      "operation_ids",
      "store_format_version",
      "store_epoch",
      "phase",
    ],
  },
  {
    version: 6,
    name: "erasure_plan",
    columns: ["request_id", "record", "party_keys", "item_keys"],
  },
  {
    version: 7,
    name: "revisions",
    columns: [
      "arrival",
      "source",
      "id",
      "fingerprint",
      "kind",
      "record",
      "party",
      "locator",
      "occurred",
      "occurred_ms",
      "channel",
      "text",
      "refers_to_from",
      "refers_to_through",
      "consent_from",
      "consent_recorded",
      "consent_reference",
      "arrived_at",
      "operation_id",
    ],
  },
  {
    version: 8,
    name: "reopen_requests",
    columns: [
      "record_id",
      "chapter_key",
      "state",
      "reason",
      "proposed_lines",
      "target_seal",
      "revised_after_log_row",
      "opened_at",
      "updated_at",
      "closed_at",
      "operation_id",
    ],
  },
  {
    version: 9,
    name: "revisions",
    columns: [
      "arrival",
      "source",
      "id",
      "fingerprint",
      "kind",
      "record",
      "party",
      "locator",
      "occurred",
      "occurred_ms",
      "created_at",
      "created_at_ms",
      "due_day",
      "due_at",
      "due_at_ms",
      "completion_kind",
      "completion_at",
      "completion_at_ms",
      "origin_key",
      "channel",
      "text",
      "refers_to_from",
      "refers_to_through",
      "consent_from",
      "consent_recorded",
      "consent_reference",
      "arrived_at",
      "operation_id",
    ],
  },
];

function tableExists(database: Database, name: string): boolean {
  return (
    database
      .query<{ name: string }, [string]>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get(name) !== null
  );
}

function tableColumnNames(
  database: Database,
  name: string,
): ReadonlySet<string> {
  const rows = database
    .query<{ name: string }, []>(`PRAGMA table_info("${name}")`)
    .all();
  return new Set(rows.map((row) => row.name));
}

export function missingStoreLayoutProblem(
  store: Database,
  formatVersion: number,
): string | null {
  for (const table of requiredStoreTables) {
    if (table.version > formatVersion) continue;
    if (!tableExists(store, table.name)) {
      return `the store is missing required table "${table.name}"`;
    }
    const columns = tableColumnNames(store, table.name);
    for (const column of table.columns) {
      if (!columns.has(column)) {
        return `the store table "${table.name}" is missing required column "${column}"`;
      }
    }
  }
  return null;
}
