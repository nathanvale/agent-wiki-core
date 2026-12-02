import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { join } from "node:path";

export type LandedApprovedTexts = ReadonlyMap<string, ReadonlySet<string>>;

type EntryRow = { readonly block_key: string; readonly plain_text: string };
type PendingRow = {
  readonly step_state: string | null;
  readonly target_blocks: string;
};

function pendingApprovedTexts(
  row: PendingRow,
): readonly { readonly key: string; readonly text: string }[] {
  const parsed: unknown = JSON.parse(row.target_blocks);
  if (typeof parsed !== "object" || parsed === null) return [];
  const puts: unknown = Reflect.get(parsed, "puts");
  if (!Array.isArray(puts)) return [];
  return puts.flatMap((put: unknown) => {
    if (typeof put !== "object" || put === null) return [];
    const key: unknown = Reflect.get(put, "blockKey");
    const text: unknown = Reflect.get(put, "plainText");
    return typeof key === "string" && typeof text === "string"
      ? [{ key, text }]
      : [];
  });
}

export function independentApprovedTextFailures(
  storePath: string,
  wikiRoot: string,
  landed: LandedApprovedTexts,
): readonly string[] {
  if (!existsSync(storePath)) {
    return [...landed.keys()].map(
      (key) => `approved text of "${key}" is in force nowhere: no item store`,
    );
  }
  const database = new Database(storePath, { readonly: true });
  try {
    const held = new Set<string>();
    for (const row of database
      .query<EntryRow, []>(
        "SELECT block_key, plain_text FROM block_entries WHERE plain_text IS NOT NULL",
      )
      .all()) {
      held.add(`${row.block_key}\0${row.plain_text}`);
    }
    for (const row of database
      .query<PendingRow, []>(
        "SELECT step_state, target_blocks FROM pending_publications",
      )
      .all()) {
      if (row.step_state === null) continue;
      if (existsSync(join(wikiRoot, row.step_state))) continue;
      for (const put of pendingApprovedTexts(row)) {
        held.add(`${put.key}\0${put.text}`);
      }
    }
    const failures: string[] = [];
    for (const [key, texts] of landed) {
      for (const text of texts) {
        if (!held.has(`${key}\0${text}`)) {
          failures.push(
            `approved text of "${key}" is in force nowhere: ${JSON.stringify(text)}`,
          );
        }
      }
    }
    return failures;
  } finally {
    database.close();
  }
}
