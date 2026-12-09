import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  assertNoSentinels,
  fixedClock,
  seedStrictestRecordWithSentinels,
} from "./support/highest-level.ts";
import {
  parseJson,
  readNumber,
  readObject,
  readString,
} from "./support/json.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const processTimeout = testTimeoutForCommands(8);

function runConsumerProcess(
  args: readonly string[],
  extraEnv: Readonly<Record<string, string>>,
  timeoutMilliseconds = processTimeout,
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const command = [process.execPath, "--no-env-file", consumerCliPath, ...args];
  const run = Bun.spawnSync(command, {
    cwd: root,
    env: {
      PATH: process.env["PATH"] ?? "",
      ...extraEnv,
    },
    stdout: "pipe",
    stderr: "pipe",
    timeout: timeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  if (run.exitedDueToTimeout) {
    throw new Error(
      `Command timed out after ${String(timeoutMilliseconds)} ms: ${command.join(" ")}`,
    );
  }
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

function readEnvelopeMessageAndData(stdout: string): {
  readonly message: string;
  readonly data: Record<string, unknown> | null;
} {
  return readObject(parseJson(stdout, "envelope"), "envelope", (envelope) => {
    const message = readString(envelope["message"], "envelope.message");
    const result = readObject(
      envelope["result"],
      "envelope.result",
      (fields) => fields,
    );
    const rawData = result["data"];
    const data =
      rawData === null
        ? null
        : readObject(rawData, "envelope.result.data", (fields) => fields);
    return { message, data };
  });
}

function consumerEnvFor(stateHome: string): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: fixedClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  };
}

function pushReflectionSentinelViaCli(
  wiki: string,
  batchPath: string,
  cliEnv: Readonly<Record<string, string>>,
): void {
  const pushRun = runConsumerProcess(
    ["ingestion-batch", "push", "--wiki", wiki, "--batch", batchPath, "--json"],
    cliEnv,
  );
  expect(pushRun.exitCode, pushRun.stderr || pushRun.stdout).toBe(0);
  const pushed = readEnvelopeMessageAndData(pushRun.stdout);
  expect(pushed.data).not.toBeNull();
  if (pushed.data === null) throw new Error("Expected push data");
  expect(readNumber(pushed.data["added"], "push.data.added")).toBe(1);

  const summaryRun = runConsumerProcess(
    ["item-store", "summary", "--wiki", wiki, "--json"],
    cliEnv,
  );
  expect(summaryRun.exitCode, summaryRun.stderr || summaryRun.stdout).toBe(0);
  const summary = readEnvelopeMessageAndData(summaryRun.stdout);
  expect(summary.data).not.toBeNull();
  if (summary.data === null) throw new Error("Expected summary data");
  const counts = readObject(
    summary.data["counts"],
    "summary.data.counts",
    (fields) => fields,
  );
  expect(readNumber(counts["items"], "summary.data.counts.items")).toBe(1);
}

describe("spec M ticket 1: real CLI zero-leak privacy-refused on raw stdout, stderr, and plain output", () => {
  test(
    "JSON mode refuses chapter plan, weekly-log plan, and chapter show with exit 3 and zero sentinel leaks in raw stdout and stderr",
    async () => {
      const { wiki, stateHome, batchPath } =
        await seedStrictestRecordWithSentinels();
      const cliEnv = consumerEnvFor(stateHome);
      pushReflectionSentinelViaCli(wiki, batchPath, cliEnv);

      const commands: readonly (readonly string[])[] = [
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        ["weekly-log", "plan", "--wiki", wiki, "--record", "person_ada"],
        [
          "chapter",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--chapter-key",
          "2026-03",
        ],
      ];

      for (const argv of commands) {
        const result = runConsumerProcess([...argv, "--json"], cliEnv);
        expect(result.exitCode).toBe(3);
        const envelope = readEnvelopeMessageAndData(result.stdout);
        expect(envelope.message).toContain("privacy-refused");
        assertNoSentinels(result.stdout);
        assertNoSentinels(result.stderr);
      }
    },
    processTimeout,
  );

  test(
    "plain mode refuses chapter plan, weekly-log plan, and chapter show with exit 3 and zero sentinel leaks in raw stdout and stderr",
    async () => {
      const { wiki, stateHome, batchPath } =
        await seedStrictestRecordWithSentinels();
      const cliEnv = consumerEnvFor(stateHome);
      pushReflectionSentinelViaCli(wiki, batchPath, cliEnv);

      const commands: readonly (readonly string[])[] = [
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        ["weekly-log", "plan", "--wiki", wiki, "--record", "person_ada"],
        [
          "chapter",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--chapter-key",
          "2026-03",
        ],
      ];

      for (const argv of commands) {
        const result = runConsumerProcess(argv, cliEnv);
        expect(result.exitCode).toBe(3);
        expect(`${result.stdout}\n${result.stderr}`).toContain(
          "privacy-refused",
        );
        assertNoSentinels(result.stdout);
        assertNoSentinels(result.stderr);
      }
    },
    processTimeout,
  );
});
