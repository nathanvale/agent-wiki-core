import { Database, type SQLQueryBindings } from "bun:sqlite";
import { expect } from "bun:test";
import { chmodSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FixtureStateHandle } from "../fixtures/consumer.ts";
import {
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./chapter-apply.ts";
import { runFixtureCliProcess } from "./fixture-process.ts";
import { storePathIn } from "./ingestion-wiki.ts";
import { parseJsonRecord, readObject } from "./json.ts";
import { commandTimeoutMilliseconds } from "./wiki.ts";

type ChapterApplyFixture = Awaited<
  ReturnType<typeof setupCleanFirstChapterWiki>
>;

type RawReopenRow = {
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

type ReopenFixture = {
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

export function readPendingPublicationsCount(storePath: string): number {
  const db = new Database(storePath, { readonly: true });
  try {
    return (
      db
        .query<{ c: number }, []>(
          "SELECT COUNT(*) AS c FROM pending_publications",
        )
        .get()?.c ?? -1
    );
  } finally {
    db.close();
  }
}

export function copyBlockEntriesToStore(
  sourceStorePath: string,
  targetStorePath: string,
): void {
  const columns =
    "record_id, section, block_key, version, seal, fields, written_at, route, operation_id, state, adapter_key, plain_text";
  let rows: readonly (readonly SQLQueryBindings[])[];
  const srcDb = new Database(sourceStorePath, { readonly: true });
  try {
    rows = srcDb.query(`SELECT ${columns} FROM block_entries`).values();
  } finally {
    srcDb.close();
  }
  const dstDb = new Database(targetStorePath, {
    create: false,
    readwrite: true,
  });
  try {
    const insert = dstDb.query(
      `INSERT INTO block_entries (${columns}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of rows) {
      insert.run(...row);
    }
  } finally {
    dstDb.close();
  }
}

export function reopenProcessEnv(
  stateHome: string,
  extra: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_TIME_ZONE: "Europe/Lisbon",
    ...extra,
  };
}

export function parseEnvelopeData(
  stdout: string,
  label: string,
): Record<string, unknown> {
  const envelope = parseJsonRecord(stdout, label);
  return readObject(
    readObject(envelope["result"], `${label} result`, (value) => value)["data"],
    `${label} data`,
    (value) => value,
  );
}

export async function assertUnfinishedReopenInStateReport(
  fixture: Pick<ReopenFixture, "wiki" | "stateHome" | "storePath">,
  options: {
    readonly includePlainAndSummaryChecks?: boolean;
    readonly commandIdentity?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly expectedNextStep?: string;
  } = {},
): Promise<void> {
  const processEnv = options.env ?? reopenProcessEnv(fixture.stateHome);
  const expectedIdentity =
    options.commandIdentity ?? "fixture-wiki.chapter.reopen";
  const expectedNextStep =
    options.expectedNextStep ?? "Next step: run the same command again.";
  chmodSync(fixture.storePath, 0o000);
  try {
    if (options.includePlainAndSummaryChecks === true) {
      const summary = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: ["item-store", "summary", "--wiki", fixture.wiki, "--json"],
        env: processEnv,
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(summary.kind).toBe("exited");
      if (summary.kind === "exited") {
        expect(summary.exitCode, summary.stderr).not.toBe(0);
      }
    }

    const report = await runFixtureCliProcess({
      script: "consumer-cli.ts",
      argv: ["state", "report", "--json"],
      env: processEnv,
      timeoutMilliseconds: commandTimeoutMilliseconds,
    });
    if (report.kind !== "exited") {
      throw new Error(`Expected exited report, got ${report.kind}`);
    }
    expect(report.exitCode, report.stderr).toBe(0);
    const data = parseEnvelopeData(report.stdout, "state report json");
    expect(data["unfinished"]).toEqual([
      expect.objectContaining({
        commandIdentity: expectedIdentity,
        store: null,
        resource: {
          kind: "wiki",
          path: realpathSync.native(fixture.wiki),
        },
      }),
    ]);

    if (options.includePlainAndSummaryChecks === true) {
      const plain = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: ["state", "report"],
        env: processEnv,
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(plain.kind).toBe("exited");
      if (plain.kind === "exited") {
        expect(plain.exitCode, plain.stderr).toBe(0);
        expect(plain.stdout).toContain(expectedNextStep);
      }
    }
  } finally {
    chmodSync(fixture.storePath, 0o600);
  }
}

export function stateHandleInjectingBeforeRecord(
  inject: () => void,
): (state: FixtureStateHandle) => FixtureStateHandle {
  return (state) => ({
    ...state,
    transaction: (context, declaration, work) =>
      state.transaction(context, declaration, (transaction, published) =>
        work(
          {
            ...transaction,
            record: (effect, operation, readBack) =>
              transaction.record(
                effect,
                async (recorded) => {
                  inject();
                  return await operation(recorded);
                },
                readBack,
              ),
          },
          published,
        ),
      ),
  });
}

export function attendedEnvironment(): Readonly<
  Record<string, string | undefined>
> {
  const entries = Object.entries(process.env).filter(
    ([key]) => key !== "WIKI_UNATTENDED",
  );
  return Object.fromEntries(entries);
}
