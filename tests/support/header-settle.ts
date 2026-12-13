import { Database } from "bun:sqlite";
import type { SQLQueryBindings } from "bun:sqlite";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  approvedKey,
  commandKey,
  settleNotePath,
  settleWiki,
} from "./block-marker-settle.ts";
import type { SettleDriver, SettleWiki } from "./block-marker-settle.ts";
import { storePathIn } from "./ingestion-wiki.ts";

export const writtenSummary = "Ada walks the harbour every Sunday.";
const ownerSummary = "Ada swims at dawn now.";
export const summaryWrite = JSON.stringify([
  { name: "summary", value: writtenSummary },
]);
const settlingAlias = "Ada of the harbour";
const settlingWrite = JSON.stringify([
  { name: "summary", value: writtenSummary },
  { name: "aliases", value: [settlingAlias] },
]);
const approvedText = "We walked the harbour every Sunday.";

export const storeTables: readonly string[] = [
  "block_entries",
  "coverage",
  "erasure_plan",
  "erasure_runs",
  "meta",
  "pending_publications",
  "receipts",
  "record_marks",
  "reopen_requests",
  "retractions",
  "revisions",
];

function tablesIn(wiki: SettleWiki): readonly string[] {
  return storeRows(
    wiki,
    "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
  ).flatMap((row: unknown) => {
    const name: unknown =
      typeof row === "object" && row !== null ? Reflect.get(row, "name") : null;
    return typeof name === "string" ? [name] : [];
  });
}

function ownerChangesSummary(wiki: SettleWiki): void {
  const lines = readFileSync(wiki.notePath, "utf8").split("\n");
  const at = lines.findIndex((line) => line.startsWith("summary:"));
  lines[at] = `summary: ${ownerSummary}`;
  writeFileSync(wiki.notePath, lines.join("\n"));
}

type SettleCompareResult = {
  readonly failures: readonly string[];
  readonly tables: readonly string[];
  readonly rowHeaderValues: unknown;
};

function rowHeaderValues(wiki: SettleWiki): unknown {
  if (!existsSync(storePathIn(wiki.stateHome))) return null;
  const database = new Database(storePathIn(wiki.stateHome), {
    readonly: true,
  });
  try {
    const row = database
      .query<{ readonly target_blocks: string }, []>(
        "SELECT target_blocks FROM pending_publications",
      )
      .get();
    if (row === null) return null;
    const parsed: unknown = JSON.parse(row.target_blocks);
    return typeof parsed === "object" && parsed !== null
      ? Reflect.get(parsed, "headerValues")
      : null;
  } finally {
    database.close();
  }
}

export function pendingHeaderValues(
  wiki: SettleWiki,
): readonly { readonly name: string; readonly value: unknown }[] {
  const values = rowHeaderValues(wiki);
  if (!Array.isArray(values)) return [];
  return values.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const name: unknown = Reflect.get(item, "name");
    const value: unknown = Reflect.get(item, "value");
    return typeof name === "string" ? [{ name, value }] : [];
  });
}

function storeRows(wiki: SettleWiki, query: string): readonly unknown[] {
  const database = new Database(storePathIn(wiki.stateHome), {
    readonly: true,
  });
  try {
    return database.query(query).all();
  } finally {
    database.close();
  }
}

function pendingRowCount(wiki: SettleWiki): number {
  return storeRows(wiki, "SELECT operation_id FROM pending_publications")
    .length;
}

function landedEntryInForce(wiki: SettleWiki): boolean {
  return (
    storeRows(
      wiki,
      `SELECT block_key FROM block_entries WHERE block_key = '${commandKey}' AND state = 'in-note'`,
    ).length === 1
  );
}

const ownerEditWarning = `warning: ${settleNotePath} "summary" was edited by hand; your value is kept; the next summary run may replace it`;

function warningLines(stderr: string): readonly string[] {
  return stderr.split("\n").filter((line) => line.startsWith("warning:"));
}

export async function settleCompareFailures(
  driverFor: (wiki: SettleWiki) => SettleDriver,
): Promise<SettleCompareResult> {
  const wiki = settleWiki();
  const driver = driverFor(wiki);
  await driver.killedAfterRename(wiki, commandKey, summaryWrite);
  const failures: string[] = [];
  if (
    !readFileSync(wiki.notePath, "utf8").includes(`summary: ${writtenSummary}`)
  ) {
    failures.push("the stopped write did not land its summary");
  }
  ownerChangesSummary(wiki);
  const headerValues = rowHeaderValues(wiki);
  const settling = await driver.put(wiki, approvedKey, settlingWrite);
  if (settling.exitCode !== 0 || settling.outcome !== "written") {
    failures.push(
      `the settling run did not write: exit ${String(settling.exitCode)}, ${settling.message}`,
    );
  }
  const after = readFileSync(wiki.notePath, "utf8");
  if (!after.includes(`summary: ${ownerSummary}`)) {
    failures.push("the owner's summary was overwritten");
  }
  if (!after.includes(settlingAlias)) {
    failures.push("the settling run did not write aliases");
  }
  if (!after.includes(approvedText)) {
    failures.push(`the settling run did not write block "${approvedKey}"`);
  }
  const warnings = warningLines(settling.stderr);
  if (warnings.length !== 1 || warnings[0] !== ownerEditWarning) {
    failures.push(
      `the settling run did not warn once: ${JSON.stringify(warnings)}`,
    );
  }
  if (pendingRowCount(wiki) !== 0) {
    failures.push("the landed row was kept");
  }
  if (!landedEntryInForce(wiki)) {
    failures.push(`the landed entry for "${commandKey}" is not in force`);
  }
  const tables = tablesIn(wiki);
  const next = await driver.put(wiki, approvedKey, settlingWrite);
  if (warningLines(next.stderr).length > 0) {
    failures.push("the next run warned again");
  }
  return { failures, tables, rowHeaderValues: headerValues };
}

type PendingRowValues = Record<string, SQLQueryBindings>;

function pendingRowsIn(wiki: SettleWiki): readonly PendingRowValues[] {
  const database = new Database(storePathIn(wiki.stateHome), {
    readonly: true,
  });
  try {
    return database
      .query<PendingRowValues, []>("SELECT * FROM pending_publications")
      .all();
  } finally {
    database.close();
  }
}

function restorePendingRows(
  wiki: SettleWiki,
  rows: readonly PendingRowValues[],
): void {
  const database = new Database(storePathIn(wiki.stateHome));
  try {
    for (const row of rows) {
      const values = Object.entries(row);
      database
        .query(
          `INSERT OR REPLACE INTO pending_publications (${values.map(([column]) => column).join(", ")}) VALUES (${values.map(() => "?").join(", ")})`,
        )
        .run(...values.map(([, value]) => value));
    }
  } finally {
    database.close();
  }
}

export function rowKeepingDriver(driver: SettleDriver): SettleDriver {
  return {
    ...driver,
    put: async (wiki, key, headerFields) => {
      const rows = pendingRowsIn(wiki);
      const reply = await driver.put(wiki, key, headerFields);
      restorePendingRows(wiki, rows);
      return reply;
    },
  };
}
