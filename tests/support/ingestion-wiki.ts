import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import { readItemStore } from "../../src/shared/item-store/read.ts";
import type { ItemStoreContents } from "../../src/shared/item-store/read.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import type { FixtureStateHandle } from "../fixtures/consumer.ts";
import { familyWikiFixture } from "./family-wiki.ts";
import type { FixtureProcessRun } from "./fixture-process.ts";
import { parseJsonRecord } from "./json.ts";
import { testFolder } from "./test-folder.ts";
import { commandTimeoutMilliseconds, root } from "./wiki.ts";

export const firstStoreId = "11111111-1111-4111-8111-111111111111";
export const secondStoreId = "22222222-2222-4222-8222-222222222222";

const defaultTable = {
  baseTag: "example-wiki",
  discoveryTags: ["general"],
  tagLimit: 2,
  summaryMaxLength: 200,
  unfiledFolder: "wiki/inbox/",
  familyFreeFolders: ["wiki/notes/"],
  families: [
    {
      family: "person",
      folder: "wiki/people/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
    {
      family: "research",
      folder: "wiki/research/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
    {
      family: "project",
      folder: "wiki/projects/",
      familyFields: [],
      headings: [{ name: "Overview", optional: false }],
    },
  ],
};

export function personNote(recordId: string, title = "Ada Example"): string {
  return [
    "---",
    "family: person",
    `title: "${title}"`,
    'summary: "Fictional person record."',
    'created: "2026-11-01"',
    "tags: [example-wiki]",
    `record_id: "${recordId}"`,
    "---",
    "",
    `# ${title}`,
    "",
    "## Overview",
    "",
    "Fictional overview.",
    "",
  ].join("\n");
}

export function noteOfFamily(
  family: string,
  recordId: string,
  title = "Sample Record",
): string {
  return [
    "---",
    `family: ${family}`,
    `title: "${title}"`,
    'summary: "Fictional record."',
    'created: "2026-11-01"',
    "tags: [example-wiki]",
    `record_id: "${recordId}"`,
    "---",
    "",
    `# ${title}`,
    "",
    "## Overview",
    "",
    "Fictional overview.",
    "",
  ].join("\n");
}

export function ingestionWiki(
  options: {
    readonly storeId?: string | null;
    readonly notes?: Readonly<Record<string, string>>;
    readonly rawIdentity?: string;
  } = {},
): string {
  const wiki = familyWikiFixture({
    table: defaultTable,
    templates: {},
    notes: options.notes ?? {
      "wiki/people/ada-example.md": personNote("person_ada_example"),
    },
  });
  const identityPath = join(wiki, "item-store-id.json");
  if (options.rawIdentity !== undefined) {
    writeFileSync(identityPath, options.rawIdentity);
  } else if (options.storeId !== null) {
    writeFileSync(
      identityPath,
      JSON.stringify({ version: 1, storeId: options.storeId ?? firstStoreId }),
    );
  }
  return wiki;
}

export function newStateHome(): string {
  const folder = testFolder("ingestion-state-");
  mkdirSync(folder, { recursive: true });
  return folder;
}

export function writeBatchFile(batch: unknown, name = "batch.json"): string {
  const folder = testFolder("ingestion-batch-");
  const filePath = join(folder, name);
  writeFileSync(
    filePath,
    typeof batch === "string" ? batch : JSON.stringify(batch),
  );
  return filePath;
}

export function pushArguments(wiki: string, batch: unknown): readonly string[] {
  return [
    "ingestion-batch",
    "push",
    "--wiki",
    wiki,
    "--batch",
    typeof batch === "string" ? batch : writeBatchFile(batch),
  ];
}

export function planArguments(wiki: string, batch: unknown): readonly string[] {
  return [
    "ingestion-batch",
    "plan",
    "--wiki",
    wiki,
    "--batch",
    typeof batch === "string" ? batch : writeBatchFile(batch),
  ];
}

export function storeFolderIn(stateHome: string): string {
  return join(stateHome, "fixture-wiki", "item-store");
}

export function storePathIn(stateHome: string, storeId = firstStoreId): string {
  return join(storeFolderIn(stateHome), `${storeId}.sqlite`);
}

export function storeSelectionIn(stateHome: string, storeId = firstStoreId) {
  return {
    storeId,
    folder: storeFolderIn(stateHome),
    path: storePathIn(stateHome, storeId),
  } as const;
}

export function storedIn(
  stateHome: string,
  storeId = firstStoreId,
  scheduledSources?: ReadonlySet<string>,
): ItemStoreContents {
  const read = readItemStore(
    storeSelectionIn(stateHome, storeId),
    scheduledSources === undefined ? undefined : { scheduledSources },
  );
  if (read.kind !== "ok")
    throw new Error(`Expected readable item store, got ${read.kind}.`);
  return read.value;
}

type SqlReceiptRow = {
  readonly operation_id: string;
  readonly sequence: number;
  readonly added: number;
  readonly revised: number;
  readonly unchanged: number;
  readonly arrived_at: string | null;
};

export function readSqlReceipts(storePath: string): readonly SqlReceiptRow[] {
  const database = new Database(storePath, { readonly: true });
  try {
    return database
      .query<SqlReceiptRow, []>(
        "SELECT operation_id, sequence, added, revised, unchanged, arrived_at FROM receipts ORDER BY sequence",
      )
      .all();
  } finally {
    database.close();
  }
}

export function readPragmaUserVersion(storePath: string): number {
  const database = new Database(storePath, { readonly: true });
  try {
    const row = database
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get();
    return row?.user_version ?? -1;
  } finally {
    database.close();
  }
}

export function runFixtureInProcess(
  stateHome: string | null,
  argv: readonly string[],
  options: {
    readonly ingestion?: boolean;
    readonly ingestionClock?: () => Date;
    readonly ingestionSources?: IngestionDeclarations["sources"];
    readonly stateHandle?: (
      state: Parameters<
        NonNullable<Parameters<typeof fixtureWiki>[0]["stateHandle"]>
      >[0],
    ) => FixtureStateHandle;
  } = {},
) {
  const environment = stateHome === null ? {} : { XDG_STATE_HOME: stateHome };
  return fixtureWiki({
    environment,
    ingestion: options.ingestion ?? true,
    ...(options.ingestionClock === undefined
      ? {}
      : { ingestionClock: options.ingestionClock }),
    ...(options.ingestionSources === undefined
      ? {}
      : { ingestionSources: options.ingestionSources }),
    ...(options.stateHandle === undefined
      ? {}
      : { stateHandle: options.stateHandle }),
  }).inProcess(argv);
}

type ProcessRun = {
  readonly exitCode: number;
  readonly signalCode?: string | null;
  readonly stdout: string;
  readonly stderr: string;
};

export type EndedProcess = {
  readonly exitCode: number | null;
  readonly signalCode?: string | null;
  readonly stdout: string;
  readonly stderr: string;
};

function recordField(value: unknown, field: string): unknown {
  return typeof value === "object" && value !== null
    ? Reflect.get(value, field)
    : undefined;
}

function envelopeCauseCode(stdout: string): string | null {
  let envelope: unknown;
  try {
    envelope = JSON.parse(stdout);
  } catch {
    return null;
  }
  const causeCode = recordField(recordField(envelope, "result"), "causeCode");
  return typeof causeCode === "string" ? causeCode : null;
}

export function processEnding(run: EndedProcess) {
  return {
    exitCode: run.exitCode,
    signalCode: run.signalCode ?? null,
    causeCode: envelopeCauseCode(run.stdout),
    stderr: run.stderr,
    stdout: run.stdout,
  } as const;
}

function endingText(run: EndedProcess): string {
  return `exit code ${String(run.exitCode)}, signal ${run.signalCode ?? "none"}, stderr: ${run.stderr.trim() === "" ? "(empty)" : run.stderr.trim()}`;
}

export function parseProcessJson(
  run: EndedProcess,
  label: string,
): Record<string, unknown> {
  return parseJsonRecord(run.stdout, `${label} (${endingText(run)})`);
}

export function endedProcessOf(run: FixtureProcessRun): EndedProcess {
  switch (run.kind) {
    case "exited":
      return {
        exitCode: run.exitCode,
        signalCode: null,
        stdout: run.stdout,
        stderr: run.stderr,
      };
    case "signalled":
      return {
        exitCode: null,
        signalCode: run.signalCode,
        stdout: run.stdout,
        stderr: run.stderr,
      };
    case "timed-out":
      throw new Error(
        `Fixture process timed out; stderr: ${run.stderr}. Repair: raise timeoutMilliseconds or find the pause it never left.`,
      );
    default: {
      const unhandled: never = run;
      return unhandled;
    }
  }
}

function fixtureEnvironment(
  stateHome: string | null,
  options: {
    readonly ingestion?: boolean;
    readonly extraEnv?: Readonly<Record<string, string>>;
  },
): Record<string, string | undefined> {
  const baseEnv: Record<string, string | undefined> = { ...process.env };
  if (stateHome === null) {
    delete baseEnv["XDG_STATE_HOME"];
    delete baseEnv["HOME"];
  } else {
    baseEnv["XDG_STATE_HOME"] = stateHome;
  }
  return {
    ...baseEnv,
    FIXTURE_WIKI_INGESTION: options.ingestion === false ? "off" : "on",
    ...options.extraEnv,
  };
}

export function runFixtureProcess(
  stateHome: string | null,
  argv: readonly string[],
  options: {
    readonly ingestion?: boolean;
    readonly extraEnv?: Readonly<Record<string, string>>;
  } = {},
): ProcessRun {
  const run = Bun.spawnSync(
    [
      process.execPath,
      "run",
      join(root, "tests/fixtures/consumer-cli.ts"),
      ...argv,
    ],
    {
      cwd: root,
      env: fixtureEnvironment(stateHome, options),
      stdout: "pipe",
      stderr: "pipe",
      timeout: commandTimeoutMilliseconds,
      killSignal: "SIGKILL",
    },
  );
  if (run.exitedDueToTimeout)
    throw new Error(
      `Fixture CLI timed out: ${argv.join(" ")}; stderr: ${run.stderr.toString()}`,
    );
  return {
    exitCode: run.exitCode,
    signalCode: run.signalCode === undefined ? null : String(run.signalCode),
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

export async function runBoundedScriptAsync(
  scriptRelativePath: string,
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ProcessRun> {
  const child = Bun.spawn(
    [process.execPath, "run", join(root, scriptRelativePath), ...argv],
    {
      cwd: root,
      env,
      stdout: "pipe",
      stderr: "pipe",
      timeout: commandTimeoutMilliseconds,
      killSignal: "SIGKILL",
    },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (child.signalCode === "SIGKILL")
    throw new Error(
      `Child process timed out or was killed: ${scriptRelativePath} ${argv.join(" ")}; stderr: ${stderr}`,
    );
  return {
    exitCode,
    signalCode: child.signalCode === null ? null : String(child.signalCode),
    stdout,
    stderr,
  };
}

export function runFixtureProcessAsync(
  stateHome: string | null,
  argv: readonly string[],
  options: {
    readonly ingestion?: boolean;
    readonly extraEnv?: Readonly<Record<string, string>>;
  } = {},
): Promise<ProcessRun> {
  return runBoundedScriptAsync(
    "tests/fixtures/consumer-cli.ts",
    argv,
    fixtureEnvironment(stateHome, options),
  );
}

export function runCrashFixtureProcess(
  stateHome: string,
  argv: readonly string[],
  crashAt: string | null,
  extraEnv: Readonly<Record<string, string>> = {},
): ProcessRun & { readonly killed: boolean } {
  const run = Bun.spawnSync(
    [
      process.execPath,
      "run",
      join(root, "tests/fixtures/crash-consumer-cli.ts"),
      ...argv,
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        XDG_STATE_HOME: stateHome,
        HOME: stateHome,
        FIXTURE_CRASH_AT: crashAt ?? "never",
        ...extraEnv,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: commandTimeoutMilliseconds,
      killSignal: "SIGKILL",
    },
  );
  if (run.exitedDueToTimeout)
    throw new Error(`Crash fixture CLI timed out: ${argv.join(" ")}`);
  return {
    killed: run.signalCode === "SIGKILL",
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

export function parseProcessEnvelope(
  run: EndedProcess,
): Record<string, unknown> {
  return parseProcessJson(run, "fixture CLI stdout");
}

export function recordOfSubject(subject: {
  readonly kind: string;
  readonly record?: string;
}): string | null {
  return subject.kind === "record" ? (subject.record ?? null) : null;
}

export async function unfinishedCountIn(stateHome: string): Promise<number> {
  const report = await runFixtureInProcess(stateHome, ["state", "report"]);
  expect(report.kind).toBe("envelope");
  if (report.kind !== "envelope") return -1;
  const data = report.envelope.result.data;
  if (typeof data !== "object" || data === null) return -1;
  const unfinished: unknown = Reflect.get(data, "unfinished");
  return Array.isArray(unfinished) ? unfinished.length : -1;
}

export function storeExists(
  stateHome: string,
  storeId = firstStoreId,
): boolean {
  return existsSync(storePathIn(stateHome, storeId));
}
