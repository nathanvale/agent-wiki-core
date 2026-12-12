import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runHookCommand } from "./support/agent-guard.ts";
import {
  captureProcess,
  exitCodeOf,
  runProcess,
  startProcess,
} from "./support/fixture-process.ts";
import type { FixtureProcessRun } from "./support/fixture-process.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  runBunEvalAsync,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const shell = "/bin/sh";

async function processGone(pid: number): Promise<boolean> {
  const watch = await runProcess({
    command: [
      shell,
      "-c",
      `while kill -0 ${String(pid)} 2>/dev/null; do sleep 0.02; done`,
    ],
    label: `Watch for process ${String(pid)} to end`,
    env: process.env,
    timeoutMilliseconds: 2_000,
  });
  return watch.kind === "exited" && watch.exitCode === 0;
}

function shellCommand(script: string, timeoutMilliseconds: number) {
  return {
    command: [shell, "-c", script],
    label: "Probe shell",
    env: process.env,
    timeoutMilliseconds,
  } as const;
}

const grandchildHoldsPipe = "sleep 600 & echo $!";

describe("the spawn owner bounds a wait on a grandchild that holds the output pipe", () => {
  test(
    "an async run ends at its timeout, names the grandchild, and stops the grandchild with its group",
    async () => {
      const run = await runProcess(shellCommand(grandchildHoldsPipe, 300));
      expect(run).toMatchObject({
        kind: "timed-out",
        holder: "grandchild",
        timeoutMilliseconds: 300,
      });
      expect(() => exitCodeOf(run, "Probe shell")).toThrow(
        "Probe shell timed out after 300 ms: it had exited, but a grandchild in its process group still held its output pipe open, so the whole group was stopped.",
      );
      expect(await processGone(Number(run.stdout.trim()))).toBe(true);
    },
    testTimeoutForCommands(1),
  );

  test(
    "a sync capture ends at its timeout, names the grandchild, and stops the grandchild with its group",
    async () => {
      const run = captureProcess(shellCommand(grandchildHoldsPipe, 300));
      expect(run).toMatchObject({
        kind: "timed-out",
        holder: "grandchild",
        timeoutMilliseconds: 300,
      });
      expect(await processGone(Number(run.stdout.trim()))).toBe(true);
    },
    testTimeoutForCommands(1),
  );

  test(
    "runBunEvalAsync refuses a grandchild that holds its pipe instead of waiting for it",
    async () => {
      const failure = await runBunEvalAsync(
        `${["Bun", "spawn"].join(".")}(["sleep", "600"], { stdout: "inherit", stderr: "inherit" }).unref();`,
        { timeoutMilliseconds: 300 },
      ).then(
        () => "returned",
        (error: unknown) =>
          error instanceof Error ? error.message : String(error),
      );
      expect(failure).toContain(
        "Bun eval timed out after 300 ms: it had exited, but a grandchild in its process group still held its output pipe open",
      );
    },
    testTimeoutForCommands(1),
  );
});

describe("the spawn owner runs each child as its own process group leader on the pinned Bun", () => {
  const groupProbe = "echo $$ $(ps -o pgid= -p $$)";

  test("a sync capture's child leads its own group", () => {
    const run = captureProcess(shellCommand(groupProbe, 5_000));
    const [pid, pgid] = run.stdout.trim().split(/\s+/);
    expect(run.kind).toBe("exited");
    expect(pgid).toBe(pid);
  });

  test("an async run's child leads its own group", async () => {
    const run = await runProcess(shellCommand(groupProbe, 5_000));
    const [pid, pgid] = run.stdout.trim().split(/\s+/);
    expect(run.kind).toBe("exited");
    expect(pgid).toBe(pid);
  });
});

describe("the spawn owner stops a group in two stages and awaits the child", () => {
  test(
    "a child that handles SIGTERM hears it before the group is killed",
    async () => {
      const run = await runProcess(
        shellCommand(
          'trap "echo heard-sigterm >&2; exit 0" TERM; sleep 600 & wait',
          300,
        ),
      );
      expect(run).toMatchObject({ kind: "timed-out", holder: "child" });
      expect(run.stderr).toContain("heard-sigterm");
    },
    testTimeoutForCommands(1),
  );

  test(
    "a group that ignores SIGTERM is killed after the grace",
    async () => {
      const run = await runProcess(
        shellCommand('trap "" TERM; sleep 600 & wait', 300),
      );
      expect(run).toMatchObject({ kind: "timed-out", holder: "child" });
    },
    testTimeoutForCommands(1),
  );

  test(
    "stop on a paused child returns only after the child has exited and been reaped",
    async () => {
      const running = startProcess(
        shellCommand("echo $$ paused >&2; sleep 600", 60_000),
      );
      const before = await running.untilStderr("paused");
      await running.stop();
      const pid = Number(before.trim().split(" ")[0]);
      expect(() => process.kill(pid, 0)).toThrow(
        "kill() failed: ESRCH: No such process",
      );
    },
    testTimeoutForCommands(1),
  );
});

describe("the spawn owner stops a child at the capture limit, not at its timeout", () => {
  const pastCap = "head -c 1000001 /dev/zero; sleep 600";

  test(
    "an async run is stopped and refused at the cap, naming the stream and the cap",
    async () => {
      const failure = await runProcess(shellCommand(pastCap, 600_000)).then(
        () => "returned",
        (error: unknown) =>
          error instanceof Error ? error.message : String(error),
      );
      expect(failure).toBe(
        "Probe shell stdout passed the 1000000-byte capture limit. Repair: reduce what the command writes, or raise captureByteLimit in tests/support/process-output.ts.",
      );
    },
    testTimeoutForCommands(1),
  );

  test(
    "a sync capture is stopped and refused at the cap, naming the cap",
    () => {
      expect(() => captureProcess(shellCommand(pastCap, 600_000))).toThrow(
        "Probe shell passed the 1000000-byte capture limit.",
      );
    },
    testTimeoutForCommands(1),
  );
});

type ExitCodeReader = {
  readonly name: string;
  readonly read: (script: string, argument: string) => Promise<number>;
};

const exitCodeReaders: readonly ExitCodeReader[] = [
  {
    name: "spawnCliPlain",
    read: async (script, argument) =>
      await Promise.resolve(spawnCliPlain(script, [argument]).exitCode),
  },
  {
    name: "runHookCommand",
    read: async (script, argument) =>
      await Promise.resolve(
        runHookCommand([process.execPath, script, argument], "").exitCode,
      ),
  },
  {
    name: "captureProcess",
    read: async (script, argument) => {
      const command = [process.execPath, script, argument];
      const run = captureProcess({ command, label: "Probe", env: process.env });
      return await Promise.resolve(exitCodeOf(run, "Probe"));
    },
  },
  {
    name: "runProcess",
    read: async (script, argument) => {
      const command = [process.execPath, script, argument];
      const run: FixtureProcessRun = await runProcess({
        command,
        label: "Probe",
        env: process.env,
      });
      return exitCodeOf(run, "Probe");
    },
  },
];

const crashSignals = ["SIGKILL", "SIGTERM", "SIGHUP", "SIGABRT"] as const;

describe("a crashed child never passes an exit-code assertion", () => {
  test(
    `every exit-code reader (${String(exitCodeReaders.length)}) fails "not 0" naming each signal (${crashSignals.join(", ")}), and passes a real refusal`,
    async () => {
      const script = join(testFolder("crash-exit-code-"), "ends.ts");
      writeFileSync(
        script,
        'const how = process.argv[2] ?? "0";\nif (how.startsWith("SIG")) process.kill(process.pid, how);\nelse process.exitCode = Number(how);\n',
      );
      expect(exitCodeReaders.map((reader) => reader.name)).toEqual([
        "spawnCliPlain",
        "runHookCommand",
        "captureProcess",
        "runProcess",
      ]);
      for (const reader of exitCodeReaders) {
        expect(await reader.read(script, "3"), reader.name).not.toBe(0);
        for (const signal of crashSignals) {
          const failure = await reader.read(script, signal).then(
            (exitCode) => `exit ${String(exitCode)}`,
            (error: unknown) =>
              error instanceof Error ? error.message : String(error),
          );
          expect(failure, `${reader.name} ${signal}`).toContain(
            `was ended by signal ${signal}, so it has no exit code, and a crash never passes as a refusal.`,
          );
        }
      }
    },
    testTimeoutForCommands(4),
  );
});
