import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WikiWriteSeam } from "../../src/shared/wiki-write.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import type { FixtureStateHandle } from "../fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./chapter-plan.ts";
import { parseProcessEnvelope } from "./ingestion-wiki.ts";
import { readObject, readString } from "./json.ts";
import { writeRecordedBlocks } from "./relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";
import { testFolder } from "./test-folder.ts";
import { root } from "./wiki.ts";

export function readWeeklyLogProcessResult(run: {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}) {
  const envelope = parseProcessEnvelope(run);
  return readObject(envelope["result"], "result", (r, p) => ({
    causeCode: readString(r["causeCode"], `${p}.causeCode`),
    data: r["data"],
  }));
}

export function readWeeklyLogFindingsFromData(data: unknown) {
  const record = readObject(data, "refusal data", (r) => r);
  const raw = record["findings"];
  if (!Array.isArray(raw)) {
    throw new Error("Expected findings array.");
  }
  return raw.map((entry, index) =>
    readObject(entry, `findings[${String(index)}]`, (r, p) => ({
      check: readString(r["check"], `${p}.check`),
      kind: readString(r["kind"], `${p}.kind`),
      detail: readString(r["detail"], `${p}.detail`),
    })),
  );
}

const weeklyLogApplyClock = "2026-05-15T12:00:00Z";
export const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const crashCliPath = join(root, "tests/fixtures/crash-consumer-cli.ts");

export function createWeeklyLogApplyCli(options: {
  readonly stateHome: string;
  readonly clockIso?: string;
  readonly weeklyLogApplyFileSeam?: WikiWriteSeam;
  readonly stateHandle?: (
    state: Parameters<
      NonNullable<Parameters<typeof fixtureWiki>[0]["stateHandle"]>
    >[0],
  ) => FixtureStateHandle;
}) {
  const clock = options.clockIso ?? weeklyLogApplyClock;
  return fixtureWiki({
    environment: { XDG_STATE_HOME: options.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clock),
    },
    ...(options.weeklyLogApplyFileSeam === undefined
      ? {}
      : { weeklyLogApplyFileSeam: options.weeklyLogApplyFileSeam }),
    ...(options.stateHandle === undefined
      ? {}
      : { stateHandle: options.stateHandle }),
  });
}

export async function seedWeeklyLogApplyWiki(options?: {
  readonly clockIso?: string;
}) {
  const seeded = await writeRecordedBlocks([
    recordedChapter({
      key: "2026-04 April",
      heading: "2026-04 April · Spring notes",
      summaryLine:
        "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
      window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
      approved: "2026-05-01 by Ada",
      appearance: "approved",
    }),
  ]);
  const cli = createWeeklyLogApplyCli({
    stateHome: seeded.stateHome,
    ...(options?.clockIso === undefined ? {} : { clockIso: options.clockIso }),
  });
  await pushBatchInProcess(cli, seeded.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-05-01T00:00:00Z",
      through: "2026-05-15T12:00:00Z",
    },
    records: ["person_ada"],
    items: [
      {
        id: "c1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:c1",
        occurred: "2026-05-10T10:00:00Z",
        channel: "direct",
      },
      {
        id: "c2",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:c2",
        occurred: "2026-05-12T10:00:00Z",
        channel: "direct",
      },
    ],
  });
  return { wiki: seeded.wiki, stateHome: seeded.stateHome, cli };
}

export function writeWeeklyLogDraft(
  lines: readonly string[],
  trailingNewline = true,
): string {
  const dir = testFolder("weekly-log-apply-draft-");
  const draftPath = join(dir, "draft.tsv");
  const content =
    lines.length === 0
      ? ""
      : `${lines.join("\n")}${trailingNewline ? "\n" : ""}`;
  writeFileSync(draftPath, content, "utf8");
  return draftPath;
}

const defaultDraftRowFields = {
  id: "L1",
  date: "2026-05-10",
  week: "2026-W19",
  record: "person_ada",
  kind: "interaction",
  what: "Walked by the harbour.",
  event: "-",
  evidence: "chat:c1",
  refs: "-",
  archetype: "-",
  level: "normal",
  seal: "-",
} as const;

export function cleanDraftRow(
  overrides?: Partial<Record<keyof typeof defaultDraftRowFields, string>>,
): string {
  const row = { ...defaultDraftRowFields, ...overrides };
  return [
    row.id,
    row.date,
    row.week,
    row.record,
    row.kind,
    row.what,
    row.event,
    row.evidence,
    row.refs,
    row.archetype,
    row.level,
    row.seal,
  ].join("\t");
}

export function crashProcessEnv(
  stateHome: string,
  extra?: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const pathEnv = process.env["PATH"];
  const homeEnv = process.env["HOME"];
  const tmpEnv = process.env["TMPDIR"];
  return {
    ...(pathEnv === undefined ? {} : { PATH: pathEnv }),
    ...(homeEnv === undefined ? {} : { HOME: homeEnv }),
    ...(tmpEnv === undefined ? {} : { TMPDIR: tmpEnv }),
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: weeklyLogApplyClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
    ...extra,
  };
}

export async function spawnCrashProcess(input: {
  readonly cliPath?: string;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}) {
  const proc = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "run",
      input.cliPath ?? crashCliPath,
      ...input.argv,
    ],
    {
      cwd: root,
      env: input.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return {
    exitCode,
    signalCode: proc.signalCode,
    stdout,
    stderr,
  };
}

export async function spawnPausedInTransaction(input: {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}) {
  const proc = Bun.spawn(
    [process.execPath, "--no-env-file", "run", crashCliPath, ...input.argv],
    {
      cwd: root,
      env: { ...input.env, FIXTURE_PAUSE_AT: "in-transaction" },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const stderrReader = proc.stderr.getReader();
  const decoder = new TextDecoder();
  let bufferedStderr = "";
  let stderrClosed = false;
  try {
    for (;;) {
      const chunk = await stderrReader.read();
      if (chunk.done) {
        stderrClosed = true;
        throw new Error(
          `Paused child exited before signalling pause. stderr=${bufferedStderr}`,
        );
      }
      bufferedStderr += decoder.decode(chunk.value, { stream: true });
      if (bufferedStderr.includes("paused in transaction\n")) break;
    }
  } catch (error) {
    stderrReader.releaseLock();
    throw error;
  }
  const drainStderr = async (): Promise<string> => {
    try {
      while (!stderrClosed) {
        const chunk = await stderrReader.read();
        if (chunk.done) break;
        bufferedStderr += decoder.decode(chunk.value, { stream: true });
      }
      bufferedStderr += decoder.decode();
    } finally {
      stderrReader.releaseLock();
    }
    return bufferedStderr;
  };
  const release = async () => {
    await proc.stdin.write("\n");
    await proc.stdin.flush();
    await proc.stdin.end();
    const [exitCode, stdout, stderr] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      drainStderr(),
    ]);
    return {
      exitCode,
      signalCode: proc.signalCode,
      stdout,
      stderr,
    };
  };
  const cleanup = async () => {
    if (proc.exitCode === null) {
      proc.kill("SIGKILL");
      await proc.exited;
    }
    await stderrReader.cancel().catch(() => undefined);
    try {
      stderrReader.releaseLock();
    } catch {
      void 0;
    }
  };
  return { release, cleanup };
}
