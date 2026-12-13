import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./chapter-apply.ts";
import { storePathIn } from "./ingestion-wiki.ts";

type ChapterApplyFixture = Awaited<
  ReturnType<typeof setupCleanFirstChapterWiki>
>;

export type RawReopenRow = {
  readonly record_id: string;
  readonly chapter_key: string;
  readonly state: string;
  readonly reason: string;
  readonly proposed_lines: string;
  readonly target_seal: string;
  readonly revised_after_log_row: number | null;
  readonly opened_at: string;
  readonly updated_at: string;
  readonly closed_at: string | null;
  readonly operation_id: string;
};

export type ReopenFixture = {
  readonly applyFixture: ChapterApplyFixture;
  readonly wiki: string;
  readonly stateHome: string;
  readonly notePath: string;
  readonly storePath: string;
  readonly chapterKey: string;
  readonly cleanNoteText: string;
  readonly cleanNoteBytes: Buffer;
};

export async function setupApprovedChapterForReopen(): Promise<ReopenFixture> {
  const applyFixture = await setupCleanFirstChapterWiki({
    includeStandingFacts: true,
  });
  const applied = await runChapterApplyInProcess(
    applyFixture.cli,
    applyFixture.wiki,
    applyFixture.draftPath,
  );
  expect(applied.exitCode, applied.envelope.message).toBe(0);
  const storePath = storePathIn(applyFixture.stateHome);
  const cleanNoteBytes = readFileSync(applyFixture.notePath);
  const cleanNoteText = cleanNoteBytes.toString("utf8");
  return {
    applyFixture,
    wiki: applyFixture.wiki,
    stateHome: applyFixture.stateHome,
    notePath: applyFixture.notePath,
    storePath,
    chapterKey: applyFixture.stems.chapterKey,
    cleanNoteText,
    cleanNoteBytes,
  };
}

export function writeReasonFile(
  folder: string,
  content: string | Uint8Array,
  name = "reason.txt",
): string {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
}

export async function runChapterReopenInProcess(
  cli: ChapterApplyFixture["cli"],
  args: readonly string[],
) {
  const result = await cli.inProcess(["chapter", "reopen", ...args]);
  expect(result.kind).toBe("envelope");
  if (result.kind !== "envelope") {
    throw new Error("Expected envelope result from chapter reopen");
  }
  return result;
}

export function readRawReopenRows(storePath: string): readonly RawReopenRow[] {
  const db = new Database(storePath, { readonly: true });
  try {
    const exists = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'reopen_requests'",
      )
      .get();
    if (exists === null) return [];
    return db
      .query<RawReopenRow, []>(
        "SELECT record_id, chapter_key, state, reason, proposed_lines, target_seal, revised_after_log_row, opened_at, updated_at, closed_at, operation_id FROM reopen_requests ORDER BY record_id, chapter_key",
      )
      .all();
  } finally {
    db.close();
  }
}

export function attendedEnvironment(): Readonly<
  Record<string, string | undefined>
> {
  const entries = Object.entries(process.env).filter(
    ([key]) => key !== "WIKI_UNATTENDED",
  );
  return Object.fromEntries(entries);
}
