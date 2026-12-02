import { Database } from "bun:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { commandKey, settleWiki } from "./block-marker-settle.ts";
import type { SettleDriver, SettleWiki } from "./block-marker-settle.ts";
import { storePathIn } from "./ingestion-wiki.ts";

export const writtenSummary = "Ada walks the harbour every Sunday.";
export const ownerSummary = "Ada swims at dawn now.";
export const summaryWrite = JSON.stringify([
  { name: "summary", value: writtenSummary },
]);

export const storeTables: readonly string[] = [
  "block_entries",
  "coverage",
  "meta",
  "pending_publications",
  "receipts",
  "record_marks",
  "revisions",
];

type StoreSnapshot = {
  readonly tables: readonly string[];
  readonly rows: string;
};

function storeSnapshot(wiki: SettleWiki): StoreSnapshot {
  const database = new Database(storePathIn(wiki.stateHome), {
    readonly: true,
  });
  try {
    const tables = database
      .query<{ readonly name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    const rows = JSON.stringify({
      entries: database.query("SELECT * FROM block_entries").all(),
      pending: database.query("SELECT * FROM pending_publications").all(),
    });
    return { tables, rows };
  } finally {
    database.close();
  }
}

function ownerChangesSummary(wiki: SettleWiki): void {
  const lines = readFileSync(wiki.notePath, "utf8").split("\n");
  const at = lines.findIndex((line) => line.startsWith("summary:"));
  lines[at] = `summary: ${ownerSummary}`;
  writeFileSync(wiki.notePath, lines.join("\n"));
}

export type SettleCompareResult = {
  readonly failures: readonly string[];
  readonly tables: readonly string[];
  readonly rowHeaderValues: unknown;
};

function rowHeaderValues(wiki: SettleWiki): unknown {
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

export async function settleCompareFailures(
  driverFor: (wiki: SettleWiki) => SettleDriver,
): Promise<SettleCompareResult> {
  const wiki = settleWiki();
  const driver = driverFor(wiki);
  await driver.killedAfterRename(wiki, commandKey, summaryWrite);
  const landedText = readFileSync(wiki.notePath, "utf8");
  const failures: string[] = [];
  if (!landedText.includes(`summary: ${writtenSummary}`)) {
    failures.push("the stopped write did not land its summary");
  }
  ownerChangesSummary(wiki);
  const owned = readFileSync(wiki.notePath, "utf8");
  const before = storeSnapshot(wiki);
  const headerValues = rowHeaderValues(wiki);
  const rerun = await driver.put(wiki, commandKey, summaryWrite);
  if (
    !rerun.message.includes("invalid-edit") ||
    !rerun.message.includes('"summary"')
  ) {
    failures.push(
      `the settling run was not refused naming "summary": ${rerun.outcome ?? rerun.message}`,
    );
  }
  const after = readFileSync(wiki.notePath, "utf8");
  if (after !== owned) {
    failures.push(
      after.includes(`summary: ${ownerSummary}`)
        ? "the settling run changed the note"
        : "the owner's summary was overwritten",
    );
  }
  const afterStore = storeSnapshot(wiki);
  if (afterStore.rows !== before.rows) {
    failures.push("the settling run wrote to the item store");
  }
  return { failures, tables: afterStore.tables, rowHeaderValues: headerValues };
}
