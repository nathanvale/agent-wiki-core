import { Database } from "bun:sqlite";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  type FixtureProcessRun,
  minimalEnvironment,
  runFixtureCliProcess,
  runProcess,
  testTimeoutForCommands,
} from "./fixture-process.ts";
import { newStateHome, storePathIn } from "./ingestion-wiki.ts";
import { processGone } from "./process-probe.ts";
import {
  bytesOfFolders,
  rhythmProcessEnvironment,
  rhythmWiki,
} from "./rhythm-status.ts";
import { testFolder } from "./test-folder.ts";

export const nightlyChildrenPerRun = 14;

export type NightlyRunFixture = {
  readonly wiki: string;
  readonly stateHome: string;
  readonly folder: string;
  readonly environment: Readonly<Record<string, string>>;
};

export function nightlyRunFixture(
  otherPeople: readonly {
    readonly recordId: string;
    readonly name: string;
  }[] = [],
): NightlyRunFixture {
  const wiki = rhythmWiki([
    { recordId: "person_ada", name: "Ada Mercer" },
    { recordId: "person_grace", name: "Grace Hopper" },
    ...otherPeople,
  ]);
  const stateHome = newStateHome();
  const folder = testFolder("nightly-run-");
  const runTemp = join(folder, "tmp");
  mkdirSync(runTemp);
  return {
    wiki,
    stateHome,
    folder,
    environment: { ...rhythmProcessEnvironment(stateHome), TMPDIR: runTemp },
  };
}

export function runFoldersLeft(fixture: NightlyRunFixture): readonly string[] {
  const runTemp = join(fixture.folder, "tmp");
  return existsSync(runTemp)
    ? readdirSync(runTemp).filter((name) => name.startsWith("nightly-run-"))
    : [];
}

export async function childrenLeft(
  pidFolder: string,
): Promise<readonly number[]> {
  const path = join(pidFolder, "children");
  const pids = existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map(Number)
    : [];
  const left: number[] = [];
  for (const pid of pids) {
    if (!(await processGone(pid))) left.push(pid);
  }
  return left;
}

export function notePathOf(wiki: string, name: string): string {
  return join(wiki, "wiki/people", `${name}.md`);
}

function writeBatch(folder: string, name: string, batch: unknown): string {
  const path = join(folder, name);
  writeFileSync(path, `${JSON.stringify(batch, null, 2)}\n`, "utf8");
  return path;
}

const chatItems = [
  {
    id: "ada-1",
    kind: "interaction",
    record: "person_ada",
    locator: "chat:ada-1",
    occurred: "2025-11-10T09:00:00Z",
    channel: "direct",
  },
  {
    id: "grace-1",
    kind: "interaction",
    record: "person_grace",
    locator: "chat:grace-1",
    occurred: "2025-11-11T10:00:00Z",
    channel: "direct",
  },
] as const;

export function chatBatchFile(
  folder: string,
  records: readonly string[] = ["person_ada", "person_grace"],
): string {
  return writeBatch(folder, "chat.json", {
    version: 1,
    source: "chat",
    window: { from: "2025-11-01T00:00:00Z", through: "2025-12-01T00:00:00Z" },
    records,
    items: chatItems.filter((item) => records.includes(item.record)),
  });
}

export function calendarBatchFile(
  folder: string,
  name: string,
  items: readonly {
    readonly id: string;
    readonly record: string;
    readonly occurred: string;
  }[],
): string {
  return writeBatch(folder, name, {
    version: 1,
    source: "calendar",
    window: { from: "2026-05-01T00:00:00Z", through: "2026-07-01T00:00:00Z" },
    records: [...new Set(items.map((item) => item.record))],
    items: items.map((item) => ({
      ...item,
      kind: "interaction",
      locator: `calendar:${item.id}`,
      channel: "meeting",
    })),
  });
}

export const calendarItems = [
  { id: "cal-ada", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
  { id: "cal-grace", record: "person_grace", occurred: "2026-05-21T09:00:00Z" },
] as const;

export function nightlyBatchFiles(folder: string): readonly string[] {
  return [
    chatBatchFile(folder),
    calendarBatchFile(folder, "calendar.json", calendarItems),
  ];
}

const reportSchema = z.object({
  kind: z.enum(["finished", "stopped"]),
  steps: z.array(
    z.object({
      step: z.string(),
      subject: z.string(),
      outcome: z.object({
        kind: z.string(),
        causeCode: z.string().nullable().optional(),
      }),
    }),
  ),
});

type NightlyRunReport = z.infer<typeof reportSchema>;

type NightlyRunResult = {
  readonly run: FixtureProcessRun;
  readonly lines: readonly string[];
  readonly report: NightlyRunReport | null;
};

export async function runNightlyFixture(
  fixture: NightlyRunFixture,
  options: {
    readonly batchFiles: readonly string[];
    readonly argv?: readonly string[];
    readonly environment?: Readonly<Record<string, string>>;
    readonly runs?: number;
  },
): Promise<NightlyRunResult> {
  const reportPath = join(testFolder("nightly-run-report-"), "report.json");
  const run = await runFixtureCliProcess({
    script: "nightly-run-fixture.ts",
    argv: [
      "--wiki",
      fixture.wiki,
      ...options.batchFiles.flatMap((file) => ["--batch", file]),
      "--report",
      reportPath,
      "--pid-folder",
      fixture.folder,
      ...(options.argv ?? []),
    ],
    env: options.environment ?? fixture.environment,
    cwd: fixture.folder,
    timeoutMilliseconds: testTimeoutForCommands(
      nightlyChildrenPerRun * (options.runs ?? 1),
    ),
  });
  const report = existsSync(reportPath)
    ? reportSchema.parse(JSON.parse(readFileSync(reportPath, "utf8")))
    : null;
  const left = await childrenLeft(fixture.folder);
  if (left.length > 0) {
    throw new Error(
      `The nightly run left ${String(left.length)} of the processes it started running (pids ${left.join(", ")}). Repair: stop each child's whole group when its step ends, then rerun this test file.`,
    );
  }
  rmSync(join(fixture.folder, "children"), { force: true });
  return {
    run,
    lines: run.stdout.split("\n").filter((line) => line !== ""),
    report,
  };
}

export function stepsOf(result: NightlyRunResult): NightlyRunReport["steps"] {
  if (result.report === null) {
    throw new Error(
      `The nightly run wrote no report. Repair: read its stderr: ${result.run.stderr}`,
    );
  }
  return result.report.steps;
}

type RevisionRow = {
  readonly source: string;
  readonly id: string;
  readonly fingerprint: string;
  readonly kind: string;
  readonly record: string | null;
  readonly locator: string;
  readonly occurred: string;
  readonly text: string | null;
};

type ReceiptRow = {
  readonly added: number | null;
  readonly revised: number | null;
  readonly unchanged: number | null;
};

export type StoreRows = {
  readonly revisions: readonly RevisionRow[];
  readonly receipts: readonly ReceiptRow[];
};

export function storeRowsOf(stateHome: string): StoreRows {
  const path = storePathIn(stateHome);
  if (!existsSync(path)) return { revisions: [], receipts: [] };
  const database = new Database(path, { readonly: true });
  try {
    return {
      revisions: database
        .query<RevisionRow, []>(
          "SELECT source, id, fingerprint, kind, record, locator, occurred, text FROM revisions ORDER BY source, id, arrival",
        )
        .all(),
      receipts: database
        .query<ReceiptRow, []>(
          "SELECT added, revised, unchanged FROM receipts ORDER BY sequence",
        )
        .all(),
    };
  } finally {
    database.close();
  }
}

export function logTextOf(wiki: string): string {
  const folder = join(wiki, "weekly-log");
  if (!existsSync(folder)) return "";
  return readdirSync(folder)
    .toSorted()
    .map((name) => `${name}\n${readFileSync(join(folder, name), "utf8")}`)
    .join("");
}

export function wikiBytesOf(
  wiki: string,
): readonly (readonly [string, string])[] {
  return bytesOfFolders([wiki]).map(
    ([key, digest]) => [key.slice(wiki.length + 1), digest] as const,
  );
}

export async function fileAppears(
  path: string,
  timeoutMilliseconds: number,
): Promise<void> {
  const wait = await runProcess({
    command: [
      "/bin/sh",
      "-c",
      'while [ ! -e "$1" ]; do sleep 0.02; done',
      "file-wait",
      path,
    ],
    label: `Wait for ${path}`,
    env: minimalEnvironment({}),
    timeoutMilliseconds,
  });
  if (wait.kind !== "exited" || wait.exitCode !== 0) {
    throw new Error(
      `${path} did not appear within ${String(timeoutMilliseconds)} ms. Repair: read the nightly run's stderr for where it stopped, then rerun bun run test tests/nightly-run-stop.test.ts.`,
    );
  }
}

const namedThings: readonly RegExp[] = [
  /\b(?:Ada|Grace|Mercer|Hopper|Bea|Quill|Nathan)\b/u,
  /\b(?:Obsidian|Claude|Codex|Copilot|ChatGPT|OpenAI|Anthropic)\b/iu,
  /\b(?:cron|crontab|launchd|systemd|launchctl)\b/iu,
  /\b(?:macOS|Mac|Mini|MacBook|laptop|Linux|Windows|iPhone|Android)\b/u,
  /\b(?:Google|Gmail|Apple|iMessage|WhatsApp|Telegram|Slack|Outlook|Discord)\b/u,
];

export function namedThingsIn(text: string): readonly string[] {
  return namedThings.flatMap((pattern) => {
    const found = pattern.exec(text);
    return found === null ? [] : [found[0]];
  });
}

export function nightlyEndState(fixture: NightlyRunFixture) {
  return {
    revisions: storeRowsOf(fixture.stateHome).revisions,
    log: logTextOf(fixture.wiki),
    wiki: wikiBytesOf(fixture.wiki),
  };
}
