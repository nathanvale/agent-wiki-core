import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runHookCommand } from "./support/agent-guard.ts";
import {
  captureProcess,
  exitCodeOf,
  runProcess,
  startProcess,
} from "./support/fixture-process.ts";
import type { FixtureProcessRun } from "./support/fixture-process.ts";
import { processGone } from "./support/process-probe.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  runBunEvalAsync,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const shell = "/bin/sh";

function reapedState(pid: number): string {
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error(
      `Expected the probe to print a process id, got ${String(pid)}. Repair: read the probe's stderr, then rerun bun run test tests/fixture-process-group.test.ts.`,
    );
  }
  try {
    process.kill(pid, 0);
    return "still there";
  } catch (error) {
    return String(Reflect.get(Object(error), "code"));
  }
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
const grandchildTimeoutMilliseconds = 3_000;

describe("the spawn owner bounds a wait on a grandchild that holds the output pipe", () => {
  test(
    "an async run ends at its timeout, names the grandchild, and stops the grandchild with its group",
    async () => {
      const run = await runProcess(
        shellCommand(grandchildHoldsPipe, grandchildTimeoutMilliseconds),
      );
      expect(run).toMatchObject({
        kind: "timed-out",
        holder: "grandchild",
        timeoutMilliseconds: grandchildTimeoutMilliseconds,
      });
      expect(() => exitCodeOf(run, "Probe shell")).toThrow(
        "Probe shell timed out after 3000 ms: it had exited, but a grandchild in its process group still held its output pipe open, so the whole group was stopped.",
      );
      expect(await processGone(Number(run.stdout.trim()))).toBe(true);
    },
    testTimeoutForCommands(1),
  );

  test(
    "a sync capture ends at its timeout, names the grandchild, and stops the grandchild with its group",
    async () => {
      const run = captureProcess(
        shellCommand(grandchildHoldsPipe, grandchildTimeoutMilliseconds),
      );
      expect(run).toMatchObject({
        kind: "timed-out",
        holder: "grandchild",
        timeoutMilliseconds: grandchildTimeoutMilliseconds,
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
        { timeoutMilliseconds: grandchildTimeoutMilliseconds },
      ).then(
        () => "returned",
        (error: unknown) =>
          error instanceof Error ? error.message : String(error),
      );
      expect(failure).toContain(
        "Bun eval timed out after 3000 ms: it had exited, but a grandchild in its process group still held its output pipe open",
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
    "a child that is still running at its timeout is named as the holder and its group is stopped",
    async () => {
      const run = await runProcess(shellCommand("sleep 600", 300));
      expect(run).toMatchObject({
        kind: "timed-out",
        holder: "child",
        timeoutMilliseconds: 300,
      });
      expect(() => exitCodeOf(run, "Probe shell")).toThrow(
        "Probe shell timed out after 300 ms while still running, so its whole process group was stopped. Repair: find the wait it never left, or raise its timeoutMilliseconds.",
      );
    },
    testTimeoutForCommands(1),
  );

  test(
    "a child that handles SIGTERM hears it before the group is killed",
    async () => {
      const running = startProcess(
        shellCommand(
          'trap "echo heard-sigterm >&2; exit 0" TERM; echo trapped >&2; sleep 600 & wait',
          60_000,
        ),
      );
      await running.untilStderr("trapped\n");
      await running.stop();
      const run = await running.ending();
      expect(run).toMatchObject({ kind: "exited", exitCode: 0 });
      expect(run.stderr).toBe("trapped\nheard-sigterm\n");
    },
    testTimeoutForCommands(1),
  );

  test(
    "a group that ignores SIGTERM is killed after the grace",
    async () => {
      const running = startProcess(
        shellCommand(
          'trap "" TERM; echo trapped >&2; sleep 600 & wait',
          60_000,
        ),
      );
      await running.untilStderr("trapped\n");
      await running.stop();
      const run = await running.ending();
      expect(run).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });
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
      expect(reapedState(pid)).toBe("ESRCH");
    },
    testTimeoutForCommands(1),
  );

  test(
    "stop on a paused child that ignores SIGTERM returns only after the SIGKILL stage has reaped it",
    async () => {
      const running = startProcess(
        shellCommand(
          'trap "" TERM; echo $$ paused >&2; while :; do :; done',
          60_000,
        ),
      );
      const before = await running.untilStderr("paused");
      await running.stop();
      expect(reapedState(Number(before.trim().split(" ")[0]))).toBe("ESRCH");
    },
    testTimeoutForCommands(1),
  );

  test(
    "a child that exits normally has the background process it left in its group stopped",
    async () => {
      const run = await runProcess(
        shellCommand("sleep 600 >/dev/null 2>&1 </dev/null & echo $!", 5_000),
      );
      expect(run).toMatchObject({ kind: "exited", exitCode: 0 });
      expect(await processGone(Number(run.stdout.trim()))).toBe(true);
    },
    testTimeoutForCommands(1),
  );
});

describe("a paused child that ends before its barrier is refused with how it ended", () => {
  test.each([
    { script: "kill -KILL $$", ending: "signal SIGKILL" },
    { script: "echo boom >&2; exit 3", ending: "exit code 3" },
  ])("$ending is named", async ({ script, ending }) => {
    const running = startProcess(shellCommand(script, 60_000));
    const failure = await running.untilStderr("paused").then(
      () => "reached",
      (error: unknown) =>
        error instanceof Error ? error.message : String(error),
    );
    expect(failure).toContain(`Probe shell ended (${ending}) before "paused".`);
  });
});

describe("a paused child that writes past the capture limit before its barrier is stopped and refused", () => {
  test(
    "the refusal names the capture limit, the barrier and the stream, at the cap rather than at the timeout",
    async () => {
      const running = startProcess(
        shellCommand("head -c 1000001 /dev/zero >&2; sleep 600", 60_000),
      );
      const failure = await running.untilStderr("paused").then(
        () => "reached",
        (error: unknown) =>
          error instanceof Error ? error.message : String(error),
      );
      expect(failure).toBe(
        'Probe shell passed the 1000000-byte capture limit before "paused". Repair: reduce what it writes to stderr before its pause point, or raise captureByteLimit in tests/support/process-output.ts.',
      );
    },
    testTimeoutForCommands(1),
  );
});

const endingsSeed = 793_669;
const generatedSignals = ["SIGKILL", "SIGTERM", "SIGHUP", "SIGUSR1"] as const;

function generatedEndings(seed: number, count: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return state;
  };
  return Array.from({ length: count }, (_, index) => {
    const pick = next();
    if (index % 3 === 2) {
      const signalCode =
        generatedSignals[pick % generatedSignals.length] ?? "SIGKILL";
      return {
        script: `echo out-${String(index)}; echo err-${String(index)} >&2; kill -${signalCode.slice(3)} $$`,
        expected: {
          kind: "signalled",
          signalCode,
          stdout: `out-${String(index)}\n`,
          stderr: `err-${String(index)}\n`,
        },
      } as const;
    }
    const exitCode = pick % 126;
    return {
      script: `echo out-${String(index)}; echo err-${String(index)} >&2; exit ${String(exitCode)}`,
      expected: {
        kind: "exited",
        exitCode,
        stdout: `out-${String(index)}\n`,
        stderr: `err-${String(index)}\n`,
      },
    } as const;
  });
}

describe("every way a child ends reads the same through each fixture process form", () => {
  test(
    `generated endings (seed ${String(endingsSeed)}): captureProcess, runProcess and startProcess report each exit code or signal with the child's whole output`,
    async () => {
      const endings = generatedEndings(endingsSeed, 12);
      expect(
        endings.filter((ending) => ending.expected.kind === "signalled"),
      ).toHaveLength(4);
      for (const { script, expected } of endings) {
        const command = shellCommand(script, 5_000);
        const running = startProcess(command);
        await running.send("");
        expect(
          {
            captured: captureProcess(command),
            ran: await runProcess(command),
            started: await running.ending(),
          },
          script,
        ).toEqual({ captured: expected, ran: expected, started: expected });
      }
    },
    testTimeoutForCommands(4),
  );
});

const escapedHolder = (pidFile: string) =>
  `perl -MPOSIX -e 'POSIX::setsid(); open(my $f, ">", $ARGV[0]); print $f $$; close($f); exec "sleep", "600"' ${pidFile} & `;

async function withEscapedHolder(
  check: (pidFile: string) => Promise<void>,
): Promise<void> {
  const pidFile = join(testFolder("escaped-holder-"), "pid");
  writeFileSync(pidFile, "");
  try {
    await check(pidFile);
  } finally {
    const pid = Number(readFileSync(pidFile, "utf8"));
    if (pid > 0) process.kill(pid, "SIGKILL");
  }
}

describe("a pipe holder that left the group cannot hold the owner past its timeout", () => {
  test(
    "a run ends at its timeout once the pipes stay open past the stop",
    async () => {
      await withEscapedHolder(async (pidFile) => {
        const run = await runProcess(
          shellCommand(`${escapedHolder(pidFile)}sleep 600`, 300),
        );
        expect(run).toMatchObject({ kind: "timed-out", holder: "child" });
      });
    },
    testTimeoutForCommands(1),
  );

  test(
    "a wait for a barrier ends at the timeout and names it",
    async () => {
      await withEscapedHolder(async (pidFile) => {
        const running = startProcess(
          shellCommand(`${escapedHolder(pidFile)}sleep 600`, 300),
        );
        const failure = await running.untilStderr("paused").then(
          () => "reached",
          (error: unknown) =>
            error instanceof Error ? error.message : String(error),
        );
        expect(failure).toBe(
          'Probe shell timed out after 300 ms before "paused", so its whole process group was stopped. Repair: find the wait it never left before its pause point, or raise its timeoutMilliseconds.',
        );
      });
    },
    testTimeoutForCommands(1),
  );
});

describe("the spawn owner stops a child at the capture limit, not at its timeout", () => {
  const pastCap = "head -c 1000001 /dev/zero; sleep 600";
  const pastThisTestsTimeout = testTimeoutForCommands(2);

  test(
    "an async run is stopped and refused at the cap, naming the stream and the cap",
    async () => {
      const failure = await runProcess(
        shellCommand(pastCap, pastThisTestsTimeout),
      ).then(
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
      expect(() =>
        captureProcess(shellCommand(pastCap, pastThisTestsTimeout)),
      ).toThrow("Probe shell passed the 1000000-byte capture limit.");
    },
    testTimeoutForCommands(1),
  );
});

const crashSignals = ["SIGKILL", "SIGTERM", "SIGHUP", "SIGABRT"] as const;
type CrashSignal = (typeof crashSignals)[number];

type ExitCodeReader = {
  readonly name: string;
  readonly signals: readonly CrashSignal[];
  readonly read: (script: string, ending: string) => Promise<number>;
};

function shellEnding(ending: string): readonly string[] {
  const how = ending.startsWith("SIG")
    ? `kill -${ending.slice(3)} $$`
    : `exit ${ending}`;
  return [shell, "-c", how];
}

const exitCodeReaders: readonly ExitCodeReader[] = [
  {
    name: "spawnCliPlain",
    signals: ["SIGKILL", "SIGTERM", "SIGHUP"],
    read: async (script, ending) =>
      await Promise.resolve(spawnCliPlain(script, [ending]).exitCode),
  },
  {
    name: "runHookCommand",
    signals: crashSignals,
    read: async (_script, ending) =>
      await Promise.resolve(runHookCommand(shellEnding(ending), "").exitCode),
  },
  {
    name: "captureProcess",
    signals: crashSignals,
    read: async (_script, ending) => {
      const command = shellEnding(ending);
      const run = captureProcess({ command, label: "Probe", env: process.env });
      return await Promise.resolve(exitCodeOf(run, "Probe"));
    },
  },
  {
    name: "runProcess",
    signals: crashSignals,
    read: async (_script, ending) => {
      const run: FixtureProcessRun = await runProcess({
        command: shellEnding(ending),
        label: "Probe",
        env: process.env,
      });
      return exitCodeOf(run, "Probe");
    },
  },
];

describe("a crashed child never passes an exit-code assertion", () => {
  test(
    `every exit-code reader (${String(exitCodeReaders.length)}) fails naming each signal (${crashSignals.join(", ")}; spawnCliPlain, whose child is always Bun, skips SIGABRT, which enters Bun's crash handler), and passes a real refusal`,
    async () => {
      const script = join(testFolder("crash-exit-code-"), "ends.ts");
      writeFileSync(
        script,
        'const how = process.argv[2] ?? "0";\nif (how.startsWith("SIG")) process.kill(process.pid, how);\nelse process.exitCode = Number(how);\n',
      );
      expect(
        exitCodeReaders.map((reader) => [reader.name, reader.signals.length]),
      ).toEqual([
        ["spawnCliPlain", 3],
        ["runHookCommand", 4],
        ["captureProcess", 4],
        ["runProcess", 4],
      ]);
      for (const reader of exitCodeReaders) {
        expect(await reader.read(script, "3"), reader.name).toBe(3);
        for (const signal of reader.signals) {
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
