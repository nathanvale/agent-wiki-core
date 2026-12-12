import { join } from "node:path";
import {
  commandTimeoutMilliseconds,
  testTimeoutBufferMilliseconds,
} from "../../scripts/test-timeout.ts";
import {
  captureByteLimit,
  captureLimitMessage,
  collectCappedText,
  readToBarrier,
  refusePastCaptureLimit,
} from "./process-output.ts";
import type { CappedText } from "./process-output.ts";
import { forgetGroup, signalGroup, trackGroup } from "./process-groups.ts";

export const root = join(import.meta.dir, "../..");

export function testTimeoutForCommands(
  commandCount: number,
  commandLimitMilliseconds = commandTimeoutMilliseconds,
): number {
  return (
    commandCount * commandLimitMilliseconds + testTimeoutBufferMilliseconds
  );
}

type PipeHolder = "child" | "grandchild";

type TimedOut = {
  readonly holder: PipeHolder;
  readonly timeoutMilliseconds: number;
};

export type FixtureProcessRun =
  | {
      readonly kind: "exited";
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  | {
      readonly kind: "signalled";
      readonly signalCode: string;
      readonly stdout: string;
      readonly stderr: string;
    }
  | ({
      readonly kind: "timed-out";
      readonly stdout: string;
      readonly stderr: string;
    } & TimedOut);

type ProcessCommand = {
  readonly command: readonly string[];
  readonly label: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly timeoutMilliseconds?: number;
};

type RunningProcess = {
  readonly untilStderr: (barrier: string) => Promise<string>;
  readonly send: (text: string) => Promise<void>;
  readonly ending: () => Promise<FixtureProcessRun>;
  readonly stop: () => Promise<void>;
  readonly signal: (name: "SIGTERM" | "SIGINT") => void;
};

type FixtureProcessInput = {
  readonly script:
    | "consumer-cli.ts"
    | "crash-consumer-cli.ts"
    | "nightly-run-fixture.ts";
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMilliseconds?: number;
  readonly cwd?: string;
};

type PausedFixtureProcess = {
  readonly release: () => Promise<FixtureProcessRun>;
  readonly stop: () => Promise<void>;
};

const stopGraceMilliseconds = 1_000;
const pipeCloseMilliseconds = 1_000;
const longestTimerMilliseconds = 2_147_483_647;
const forwardedTempNames = ["TMPDIR", "TMP", "TEMP", "STATE_TEST_DIR"] as const;

export function minimalEnvironment(
  extraEnv: Readonly<Record<string, string>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of forwardedTempNames) {
    const value = process.env[name];
    if (value !== undefined && value !== "") env[name] = value;
  }
  const path = process.env["PATH"];
  if (path !== undefined) env["PATH"] = path;
  return { ...env, ...extraEnv };
}

async function endsWithin(
  work: Promise<unknown>,
  milliseconds: number,
): Promise<boolean> {
  let bound: ReturnType<typeof setTimeout> | undefined;
  const boundReached = new Promise<false>((resolve) => {
    bound = setTimeout(() => {
      resolve(false);
    }, milliseconds);
  });
  try {
    return await Promise.race([work.then(() => true as const), boundReached]);
  } finally {
    clearTimeout(bound);
  }
}

async function stopGroup(child: {
  readonly pid: number;
  readonly exited: Promise<number>;
}): Promise<void> {
  signalGroup(child.pid, "SIGTERM");
  await endsWithin(child.exited, stopGraceMilliseconds);
  signalGroup(child.pid, "SIGKILL");
  await child.exited;
}

function stderrText(stderr: string): string {
  return stderr.trim() === "" ? "(empty)" : stderr.trim();
}

export function fixtureProcessRunOf(input: {
  readonly label: string;
  readonly timeout: TimedOut | null;
  readonly signalCode: string | null;
  readonly exitCode: number | null;
  readonly stdout: CappedText;
  readonly stderr: CappedText;
}): FixtureProcessRun {
  const streams = [
    ...(input.stdout.truncated ? ["stdout"] : []),
    ...(input.stderr.truncated ? ["stderr"] : []),
  ];
  if (streams.length > 0) {
    throw new Error(
      captureLimitMessage(`${input.label} ${streams.join(" and ")}`),
    );
  }
  const stdout = input.stdout.text;
  const stderr = input.stderr.text;
  if (input.timeout !== null) {
    return { kind: "timed-out", ...input.timeout, stdout, stderr };
  }
  if (input.signalCode !== null) {
    return { kind: "signalled", signalCode: input.signalCode, stdout, stderr };
  }
  if (input.exitCode === null) {
    throw new Error(
      `${input.label} ended with neither an exit code nor a signal. Repair: check the pinned Bun's Subprocess exitCode and signalCode, then rerun bun run test tests/fixture-process.test.ts.`,
    );
  }
  return { kind: "exited", exitCode: input.exitCode, stdout, stderr };
}

export function timedOutMessage(
  run: Extract<FixtureProcessRun, { readonly kind: "timed-out" }>,
  label: string,
): string {
  const after = `${label} timed out after ${String(run.timeoutMilliseconds)} ms`;
  const cause =
    run.holder === "grandchild"
      ? `${after}: it had exited, but a grandchild in its process group still held its output pipe open, so the whole group was stopped. Repair: make the command stop the background process it starts, or close that process's output.`
      : `${after} while still running, so its whole process group was stopped. Repair: find the wait it never left, or raise its timeoutMilliseconds.`;
  return `${cause} stderr: ${stderrText(run.stderr)}`;
}

export function exitCodeOf(run: FixtureProcessRun, label: string): number {
  switch (run.kind) {
    case "exited":
      return run.exitCode;
    case "signalled":
      throw new Error(
        `${label} was ended by signal ${run.signalCode}, so it has no exit code, and a crash never passes as a refusal. Repair: read its stderr for what killed it, then rerun the test. stderr: ${stderrText(run.stderr)}`,
      );
    case "timed-out":
      throw new Error(timedOutMessage(run, label));
    default: {
      const unhandled: never = run;
      return unhandled;
    }
  }
}

export function captureProcess(
  input: ProcessCommand & { readonly stdin?: Uint8Array },
): FixtureProcessRun {
  const timeoutMilliseconds =
    input.timeoutMilliseconds ?? commandTimeoutMilliseconds;
  const run = Bun.spawnSync([...input.command], {
    cwd: input.cwd ?? root,
    env: { ...input.env },
    stdin: input.stdin ?? "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: Math.min(timeoutMilliseconds, longestTimerMilliseconds),
    killSignal: "SIGKILL",
    maxBuffer: captureByteLimit,
    detached: true,
  });
  signalGroup(run.pid, "SIGKILL");
  refusePastCaptureLimit(run, input.label);
  const signalCode =
    run.signalCode === undefined ? null : String(run.signalCode);
  return fixtureProcessRunOf({
    label: input.label,
    timeout:
      run.exitedDueToTimeout === true
        ? {
            holder: signalCode === null ? "grandchild" : "child",
            timeoutMilliseconds,
          }
        : null,
    signalCode,
    exitCode: run.exitCode,
    stdout: { text: run.stdout.toString(), truncated: false },
    stderr: { text: run.stderr.toString(), truncated: false },
  });
}

export async function readUntilBarrier(
  stream: ReadableStream<Uint8Array>,
  pause: {
    readonly barrier: string;
    readonly label: string;
    readonly giveUp: AbortSignal;
    readonly howEnded: () => Promise<string>;
  },
): Promise<Uint8Array> {
  const { barrier, label } = pause;
  const read = await readToBarrier(stream, {
    barrier,
    maxBytes: captureByteLimit,
    giveUp: pause.giveUp,
  });
  switch (read.kind) {
    case "reached":
      return read.bytes;
    case "ended":
      throw new Error(
        `${label} ended (${await pause.howEnded()}) before "${barrier}". Repair: read its stderr below for what ended it, check that it still writes "${barrier}" at its pause point (for tests/fixtures/crash-consumer-cli.ts, that FIXTURE_PAUSE_AT names one), or raise timeoutMilliseconds if it was still running; stderr so far: ${read.text}`,
      );
    case "over-limit":
      throw new Error(
        `${label} passed the ${String(captureByteLimit)}-byte capture limit before "${barrier}". Repair: reduce what it writes to stderr before its pause point, or raise captureByteLimit in tests/support/process-output.ts.`,
      );
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}

export function startProcess(input: ProcessCommand): RunningProcess {
  const timeoutMilliseconds =
    input.timeoutMilliseconds ?? commandTimeoutMilliseconds;
  const child = Bun.spawn([...input.command], {
    cwd: input.cwd ?? root,
    env: { ...input.env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
  });
  trackGroup(child.pid);
  const stopRequested = Promise.withResolvers<void>();
  let stopping: Promise<void> | null = null;
  const stop = (): Promise<void> => {
    if (stopping === null) {
      stopRequested.resolve();
      stopping = stopGroup(child).finally(() => {
        forgetGroup(child.pid);
      });
    }
    return stopping;
  };
  const howEnded = async (): Promise<string> => {
    await stop();
    return child.signalCode === null
      ? `exit code ${String(child.exitCode)}`
      : `signal ${String(child.signalCode)}`;
  };
  let timeout: TimedOut | null = null;
  const timer = setTimeout(
    () => {
      const childEnded = child.exitCode !== null || child.signalCode !== null;
      timeout = {
        holder: childEnded ? "grandchild" : "child",
        timeoutMilliseconds,
      };
      void stop();
    },
    Math.min(timeoutMilliseconds, longestTimerMilliseconds),
  );
  let stderrBefore: Uint8Array = new Uint8Array();
  const settle = async (): Promise<FixtureProcessRun> => {
    const passCap = (): void => {
      void stop();
    };
    const out = collectCappedText(child.stdout, {
      maxBytes: captureByteLimit,
      onPastCap: passCap,
    });
    const err = collectCappedText(child.stderr, {
      maxBytes: captureByteLimit,
      before: stderrBefore,
      onPastCap: passCap,
    });
    try {
      await Promise.race([
        Promise.allSettled([out.closed, err.closed, child.exited]),
        stopRequested.promise,
      ]);
      if (stopping === null) {
        signalGroup(child.pid, "SIGKILL");
        forgetGroup(child.pid);
        stopping = Promise.resolve();
      } else {
        await stopping;
        const closed = Promise.all([out.closed, err.closed]);
        if (!(await endsWithin(closed, pipeCloseMilliseconds))) {
          out.cancel();
          err.cancel();
        }
      }
      await Promise.all([out.closed, err.closed, child.exited]);
      return fixtureProcessRunOf({
        label: input.label,
        timeout,
        signalCode: child.signalCode === null ? null : String(child.signalCode),
        exitCode: child.exitCode,
        stdout: out.captured(),
        stderr: err.captured(),
      });
    } finally {
      clearTimeout(timer);
    }
  };
  let settled: Promise<FixtureProcessRun> | null = null;
  return {
    untilStderr: async (barrier) => {
      const giveUp = new AbortController();
      const read = readUntilBarrier(child.stderr, {
        barrier,
        label: input.label,
        giveUp: giveUp.signal,
        howEnded,
      });
      const readSettled = read.then(
        () => undefined,
        () => undefined,
      );
      void Promise.race([stopRequested.promise, readSettled])
        .then(async () => {
          await stopping;
          if (!(await endsWithin(readSettled, pipeCloseMilliseconds))) {
            giveUp.abort();
          }
        })
        .catch(() => undefined);
      try {
        stderrBefore = await read;
        return new TextDecoder().decode(stderrBefore);
      } catch (error) {
        clearTimeout(timer);
        await stop();
        if (timeout === null) throw error;
        throw new Error(
          `${input.label} timed out after ${String(timeout.timeoutMilliseconds)} ms before "${barrier}", so its whole process group was stopped. Repair: find the wait it never left before its pause point, or raise its timeoutMilliseconds.`,
          { cause: error },
        );
      }
    },
    send: async (text) => {
      try {
        if (text !== "") {
          await child.stdin.write(text);
          await child.stdin.flush();
        }
        await child.stdin.end();
      } catch (error) {
        clearTimeout(timer);
        await stop();
        throw new Error(
          `Could not send input to ${input.label}: ${error instanceof Error ? error.message : String(error)}. Repair: read its stderr for why it ended before reading its input.`,
          { cause: error },
        );
      }
    },
    ending: () => {
      settled ??= settle();
      return settled;
    },
    stop: async () => {
      clearTimeout(timer);
      await stop();
    },
    signal: (name) => {
      process.kill(child.pid, name);
    },
  };
}

export async function runProcess(
  input: ProcessCommand,
): Promise<FixtureProcessRun> {
  const running = startProcess(input);
  await running.send("");
  return await running.ending();
}

function fixtureCommand(input: FixtureProcessInput): ProcessCommand {
  return {
    command: [
      process.execPath,
      "--no-env-file",
      "run",
      join(root, "tests/fixtures", input.script),
      ...input.argv,
    ],
    label: `Fixture process ${input.script} ${input.argv.join(" ")}`,
    env: minimalEnvironment(input.env),
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
  };
}

export async function runFixtureCliProcess(
  input: FixtureProcessInput,
): Promise<FixtureProcessRun> {
  return await runProcess({
    ...fixtureCommand(input),
    timeoutMilliseconds: input.timeoutMilliseconds ?? testTimeoutForCommands(1),
  });
}

export async function startPausedFixtureProcess(
  input: FixtureProcessInput & { readonly barrier: string },
): Promise<PausedFixtureProcess> {
  const running = startProcess({
    ...fixtureCommand(input),
    timeoutMilliseconds: input.timeoutMilliseconds ?? testTimeoutForCommands(6),
  });
  await running.untilStderr(input.barrier);
  return {
    stop: running.stop,
    release: async () => {
      await running.send("go\n");
      return await running.ending();
    },
  };
}
