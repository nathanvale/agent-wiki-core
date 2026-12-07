import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import { Database } from "bun:sqlite";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FixtureStateHandle } from "../fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  pushAprilChatBatch,
} from "./chapter-apply.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./draft-audit.ts";
import {
  parseProcessEnvelope,
  runCrashFixtureProcess,
  runFixtureProcess,
  secondStoreId,
} from "./ingestion-wiki.ts";
import { readObject, readString } from "./json.ts";
import { readFamilyCheckFindings } from "./seal-check.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./wiki.ts";

const maxCapturedBytes = 256 * 1024;
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");

export function stateHandleFor(stateHome: string) {
  const folders = wikiStateFolders("fixture-wiki", {
    XDG_STATE_HOME: stateHome,
  });
  return stateAddon({
    root: folders.state,
    report: stateReportIdentity("fixture-wiki"),
  });
}

export async function familyCheckCount(
  cli: ReturnType<typeof createChapterApplyCli>,
  wiki: string,
): Promise<number> {
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  if (outcome.kind !== "envelope") return -1;
  return readFamilyCheckFindings(outcome.envelope.result.data).length;
}

function transactionHoldingHandle(
  onHeld: () => Promise<void>,
): (
  state: Parameters<
    NonNullable<Parameters<typeof createChapterApplyCli>[0]["stateHandle"]>
  >[0],
) => FixtureStateHandle {
  return (state) => ({
    descriptor: state.descriptor,
    report: state.report,
    history: state.history,
    transaction: (context, declaration, work) =>
      state.transaction(
        context,
        declaration,
        async (transaction, published) => {
          await onHeld();
          await work(transaction, published);
        },
      ),
  });
}

export async function runWithHeldTransaction<T>(
  runHolder: (
    handle: ReturnType<typeof transactionHoldingHandle>,
  ) => Promise<void>,
  runContender: () => Promise<T>,
): Promise<T> {
  const box: { outcome: T | null } = { outcome: null };
  await runHolder(
    transactionHoldingHandle(async () => {
      box.outcome = await runContender();
    }),
  );
  if (box.outcome === null) {
    throw new Error("Expected contender run inside held transaction.");
  }
  return box.outcome;
}

export async function createSecondWikiInStateHome(
  stateHome: string,
): Promise<{ readonly wiki: string; readonly draftPath: string }> {
  const wiki = createChapterApplyWiki();
  writeFileSync(
    join(wiki, "item-store-id.json"),
    `${JSON.stringify({ version: 1, storeId: secondStoreId })}\n`,
  );
  const cli = createChapterApplyCli({ stateHome });
  await pushAprilChatBatch(cli, wiki);
  const stems = await readPlanStems(cli, wiki);
  const closingDay = draftAuditClock.slice(0, 10);
  const monthName = stems.chapterKey === "2025-11" ? "November" : "April";
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(
      "Ada is a friend from the allotment who traded tomato seedlings in spring.",
      [
        buildChapterBlock({
          heading: `${stems.chapterKey} ${monthName} · Seedlings planted`,
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We traded tomato seedlings on Saturday morning.",
          ],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${closingDay} by Ada`,
        }),
      ],
    ),
  );
  return { wiki, draftPath };
}

function relationshipProcessEnv(
  clock = draftAuditClock,
): Readonly<Record<string, string>> {
  return {
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
    FIXTURE_WIKI_CLOCK: clock,
  };
}

export function chapterApplyArgs(
  wiki: string,
  draftPath: string,
  record = "person_ada",
): readonly string[] {
  return [
    "chapter",
    "apply",
    "--wiki",
    wiki,
    "--record",
    record,
    "--draft",
    draftPath,
    "--json",
  ];
}

export function chapterRepairArgs(
  wiki: string,
  record = "person_ada",
): readonly string[] {
  return [
    "chapter",
    "apply",
    "--wiki",
    wiki,
    "--record",
    record,
    "--repair",
    "--json",
  ];
}

export function runChapterApplyCrash(
  stateHome: string,
  argv: readonly string[],
  crashAt: string,
  clock = draftAuditClock,
) {
  return runCrashFixtureProcess(
    stateHome,
    argv,
    crashAt,
    relationshipProcessEnv(clock),
  );
}

export function runChapterApplyProcess(
  stateHome: string,
  argv: readonly string[],
  clock = draftAuditClock,
) {
  const run = runFixtureProcess(stateHome, argv, {
    extraEnv: relationshipProcessEnv(clock),
  });
  const envelope = parseProcessEnvelope(run);
  const result = readObject(envelope["result"], "result", (value) => value);
  return {
    exitCode: run.exitCode,
    stdout: run.stdout,
    stderr: run.stderr,
    envelope,
    result,
  };
}

export async function readSingleUnfinishedEntry(
  cli: ReturnType<typeof createChapterApplyCli>,
): Promise<{
  readonly operationId: string;
  readonly commandIdentity: string;
  readonly store: unknown;
  readonly resource: unknown;
}> {
  const reportJson = await cli.inProcess(["state", "report"]);
  if (reportJson.kind !== "envelope" || reportJson.exitCode !== 0) {
    throw new Error("Expected successful state report envelope.");
  }
  const data = readObject(
    reportJson.envelope.result.data,
    "state report data",
    (value) => value,
  );
  const unfinished = Array.isArray(data["unfinished"])
    ? data["unfinished"]
    : [];
  if (unfinished.length !== 1) {
    throw new Error(
      `Expected 1 unfinished case, got ${String(unfinished.length)}.`,
    );
  }
  const entry = readObject(unfinished[0], "unfinished entry", (value) => value);
  return {
    operationId: readString(entry["operationId"], "operationId"),
    commandIdentity: readString(entry["commandIdentity"], "commandIdentity"),
    store: entry["store"],
    resource: entry["resource"],
  };
}

export function runStateReportPlain(stateHome: string) {
  return spawnCliPlain(consumerCliPath, ["state", "report"], {
    extraEnv: {
      XDG_STATE_HOME: stateHome,
      FIXTURE_WIKI_INGESTION: "on",
    },
  });
}

export function readRawPendingAndEntries(storePath: string): {
  readonly pendingRows: readonly {
    readonly record_id: string;
    readonly section: string;
    readonly operation_id: string;
  }[];
  readonly blockEntries: readonly {
    readonly record_id: string;
    readonly section: string;
    readonly block_key: string;
    readonly state: string;
    readonly operation_id: string;
  }[];
} {
  const database = new Database(storePath, { readonly: true });
  try {
    const pendingRows = database
      .query<
        {
          readonly record_id: string;
          readonly section: string;
          readonly operation_id: string;
        },
        []
      >(
        "SELECT record_id, section, operation_id FROM pending_publications ORDER BY record_id, section",
      )
      .all();
    const blockEntries = database
      .query<
        {
          readonly record_id: string;
          readonly section: string;
          readonly block_key: string;
          readonly state: string;
          readonly operation_id: string;
        },
        []
      >(
        "SELECT record_id, section, block_key, state, operation_id FROM block_entries ORDER BY block_key, version",
      )
      .all();
    return { pendingRows, blockEntries };
  } finally {
    database.close();
  }
}

type CapturedStream = {
  readonly text: string;
  readonly truncated: boolean;
};

export async function readStreamCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  initial = "",
): Promise<CapturedStream> {
  const decoder = new TextDecoder();
  const reader = stream.getReader();
  let bytes = Buffer.byteLength(initial, "utf8");
  let text = initial;
  let truncated = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (truncated) continue;
      if (bytes + chunk.value.byteLength > maxBytes) {
        const remaining = Math.max(0, maxBytes - bytes);
        if (remaining > 0) {
          text += decoder.decode(chunk.value.subarray(0, remaining), {
            stream: false,
          });
        }
        truncated = true;
        continue;
      }
      bytes += chunk.value.byteLength;
      text += decoder.decode(chunk.value, { stream: true });
    }
    if (!truncated) text += decoder.decode();
    return { text, truncated };
  } finally {
    reader.releaseLock();
  }
}

type PausedChapterApplyOutcome = {
  readonly exitCode: number;
  readonly causeCode: string;
  readonly transactionState: string;
  readonly message: string;
};

export function parsePausedChildOutput(input: {
  readonly exitCode: number;
  readonly signalCode: NodeJS.Signals | number | null;
  readonly stdout: CapturedStream;
  readonly stderr: CapturedStream;
}): PausedChapterApplyOutcome {
  if (input.signalCode !== null) {
    throw new Error(
      `Paused chapter apply terminated by signal ${String(input.signalCode)}: ${input.stderr.text}`,
    );
  }
  if (input.stdout.truncated || input.stderr.truncated) {
    const streams = [
      ...(input.stdout.truncated ? ["stdout"] : []),
      ...(input.stderr.truncated ? ["stderr"] : []),
    ];
    throw new Error(
      `Paused chapter apply exceeded ${String(maxCapturedBytes)}-byte capture cap on ${streams.join(" and ")}. Repair: reduce command output or raise maxCapturedBytes in tests/support/chapter-apply-settle.ts.`,
    );
  }
  const envelope = parseProcessEnvelope({
    exitCode: input.exitCode,
    stdout: input.stdout.text,
    stderr: input.stderr.text,
  });
  const result = readObject(
    envelope["result"],
    "paused chapter apply result",
    (value) => value,
  );
  return {
    exitCode: input.exitCode,
    causeCode: readString(result["causeCode"], "causeCode"),
    transactionState: readString(
      result["transactionState"],
      "transactionState",
    ),
    message: readString(envelope["message"], "message"),
  };
}

type PausedChapterApplyRun = {
  readonly release: () => Promise<PausedChapterApplyOutcome>;
  readonly stop: () => Promise<void>;
};

export async function startPausedChapterApply(
  stateHome: string,
  wiki: string,
  draftPath: string,
  clock = draftAuditClock,
): Promise<PausedChapterApplyRun> {
  const child = Bun.spawn(
    [
      process.execPath,
      "run",
      join(root, "tests/fixtures/crash-consumer-cli.ts"),
      ...chapterApplyArgs(wiki, draftPath),
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        XDG_STATE_HOME: stateHome,
        HOME: stateHome,
        FIXTURE_CRASH_AT: "never",
        FIXTURE_PAUSE_AT: "before-rename",
        ...relationshipProcessEnv(clock),
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      timeout: testTimeoutForCommands(6),
      killSignal: "SIGKILL",
    },
  );

  let settled = false;
  const stderrReader = child.stderr.getReader();
  const decoder = new TextDecoder();
  let stderrPrefix = "";

  const stop = async (): Promise<void> => {
    if (settled) return;
    settled = true;
    try {
      stderrReader.releaseLock();
    } catch {
      return;
    } finally {
      child.kill("SIGKILL");
      await child.exited;
    }
  };

  try {
    while (!stderrPrefix.includes("paused before rename")) {
      const chunk = await stderrReader.read();
      if (chunk.done) {
        const stdout = await readStreamCapped(child.stdout, maxCapturedBytes);
        await child.exited;
        throw new Error(
          `Paused chapter apply ended before barrier (signal=${String(child.signalCode)}, exit=${String(child.exitCode)}): stderr=${stderrPrefix} stdout=${stdout.text}`,
        );
      }
      stderrPrefix += decoder.decode(chunk.value, { stream: true });
      if (Buffer.byteLength(stderrPrefix, "utf8") > maxCapturedBytes) {
        throw new Error("Paused chapter apply exceeded stderr cap.");
      }
    }
    stderrReader.releaseLock();
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    release: async () => {
      if (settled) {
        throw new Error(
          "Paused chapter apply was already released or stopped.",
        );
      }
      settled = true;
      try {
        await child.stdin.write("go\n");
        await child.stdin.flush();
        await child.stdin.end();
        const [exitCode, stdoutCap, stderrCap] = await Promise.all([
          child.exited,
          readStreamCapped(child.stdout, maxCapturedBytes),
          readStreamCapped(child.stderr, maxCapturedBytes, stderrPrefix),
        ]);
        return parsePausedChildOutput({
          exitCode,
          signalCode: child.signalCode,
          stdout: stdoutCap,
          stderr: stderrCap,
        });
      } finally {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
          await child.exited;
        }
      }
    },
    stop,
  };
}
