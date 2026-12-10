import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

export function reflectionAddArgs(
  wiki: string,
  textFile: string,
  options?: { readonly record?: string; readonly refersTo?: string },
): readonly string[] {
  return [
    "reflection",
    "add",
    "--wiki",
    wiki,
    "--record",
    options?.record ?? "person_ada",
    "--text-file",
    textFile,
    ...(options?.refersTo === undefined
      ? []
      : ["--refers-to", options.refersTo]),
  ];
}

export function reflectionFixtureCli(
  stateHome: string,
  clock: () => Date = () => new Date("2026-05-01T12:00:00Z"),
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    calendar: { timeZone: "UTC", clock },
    relationship: { ...defaultCombinedRelationshipSettings, timeZone: "UTC" },
  });
}

export function writeTextFile(
  folder: string,
  name: string,
  content: string,
): string {
  mkdirSync(folder, { recursive: true });
  const filePath = join(folder, name);
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

export function storeFingerprint(storePath: string): string {
  if (!existsSync(storePath)) return "missing";
  return createHash("sha256").update(readFileSync(storePath)).digest("hex");
}

export function collectFilesRecursively(folder: string): readonly string[] {
  if (!existsSync(folder)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const fullPath = join(folder, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursively(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

export function seedPendingErasure(storePath: string): void {
  const database = new Database(storePath, { readwrite: true });
  try {
    database
      .query(
        "INSERT INTO erasure_runs (request_id, first_operation_id, operation_ids, store_format_version, store_epoch, phase) VALUES (?, ?, ?, 6, 0, 'prepared')",
      )
      .run(
        "22222222-2222-4222-8222-222222222222",
        "op-erase-1",
        '["op-erase-1"]',
      );
  } finally {
    database.close();
  }
}

export function readStoredRevisions(storePath: string) {
  const database = new Database(storePath, { readonly: true });
  try {
    return database
      .query<{ id: string; locator: string; text: string | null }, []>(
        "SELECT id, locator, text FROM revisions ORDER BY arrival ASC",
      )
      .all();
  } finally {
    database.close();
  }
}

export function distinctItemCountIn(storePath: string): number {
  const database = new Database(storePath, { readonly: true });
  try {
    const row = database
      .query<{ count: number }, []>(
        "SELECT COUNT(DISTINCT id) AS count FROM revisions",
      )
      .get();
    return row?.count ?? 0;
  } finally {
    database.close();
  }
}

export function retractionCountIn(storePath: string): number {
  const database = new Database(storePath, { readonly: true });
  try {
    const row = database
      .query<{ count: number }, []>("SELECT COUNT(*) AS count FROM retractions")
      .get();
    return row?.count ?? 0;
  } finally {
    database.close();
  }
}
