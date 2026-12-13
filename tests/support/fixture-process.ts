import { join } from "node:path";
import {
  type Finished,
  runChildAndWait,
  startChild,
  type StreamName,
  streamErrorMessage,
} from "../../scripts/process-runner.ts";
import {
  commandTimeoutMilliseconds,
  testTimeoutBufferMilliseconds,
} from "../../scripts/test-timeout.ts";
import { boundedWait } from "./bounded-wait.ts";
import { signalGroup } from "./process-groups.ts";
import { captureByteLimit, captureLimitMessage } from "./process-output.ts";
import type { CappedText } from "./process-output.ts";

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
const forwardedTempNames = ["TMPDIR", "TMP", "TEMP", "STATE_TEST_DIR"] as const;
const longestTimerMilliseconds = 2_147_483_647;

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

function holderOf(pid: number): PipeHolder {
  try {
    process.kill(pid, 0);
    return "child";
  } catch (error) {
    if (Reflect.get(Object(error), "code") === "ESRCH") return "grandchild";
    throw error;
  }
}

function timerMilliseconds(milliseconds: number): number {
  return Math.min(milliseconds, longestTimerMilliseconds);
}

async function settleWithin<T>(
  events: [Promise<T>, ...Promise<T>[]],
  input: { readonly limitMilliseconds: number; readonly what: string },
): Promise<T> {
  try {
    return await boundedWait(events, input);
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)} Repair: the Process runner did not settle within its own stop ladder (time limit, stop grace, stream close); look for a process outside the child's group that holds its output open, read the child's stderr, then rerun the test.`,
      { cause: error },
    );
  }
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

function fixtureProcessRunFrom(
  finished: Finished,
  input: {
    readonly label: string;
    readonly timeoutMilliseconds: number;
    readonly passedCap: ReadonlySet<StreamName>;
    readonly holderAtLimit: PipeHolder | null;
  },
): FixtureProcessRun {
  if (finished.kind === "stream-error" && !input.passedCap.has(finished.stream))
    throw new Error(`${input.label} ${streamErrorMessage(finished)}`);
  const capped = (stream: StreamName, text: string): CappedText => ({
    text,
    truncated: input.passedCap.has(stream),
  });
  const ended =
    finished.kind === "exited"
      ? finished
      : { exitCode: null, signalCode: null, timedOut: false };
  const signalCode =
    ended.signalCode === null ? null : String(ended.signalCode);
  return fixtureProcessRunOf({
    label: input.label,
    timeout: ended.timedOut
      ? {
          holder:
            input.holderAtLimit ??
            (signalCode === null ? "grandchild" : "child"),
          timeoutMilliseconds: input.timeoutMilliseconds,
        }
      : null,
    signalCode,
    exitCode: ended.exitCode,
    stdout: capped("stdout", finished.stdout),
    stderr: capped("stderr", finished.stderr),
  });
}

export function captureProcess(
  input: ProcessCommand & { readonly stdin?: Uint8Array },
): FixtureProcessRun {
  const timeoutMilliseconds =
    input.timeoutMilliseconds ?? commandTimeoutMilliseconds;
  const finished = runChildAndWait(input.command, {
    cwd: input.cwd ?? root,
    env: input.env,
    input: input.stdin,
    limitMilliseconds: timeoutMilliseconds,
    outputLimitBytes: captureByteLimit,
  });
  if (finished.kind === "stream-error")
    throw new Error(captureLimitMessage(input.label));
  return fixtureProcessRunFrom(finished, {
    label: input.label,
    timeoutMilliseconds,
    passedCap: new Set(),
    holderAtLimit: null,
  });
}

type BarrierOutcome =
  | { readonly kind: "reached"; readonly text: string }
  | { readonly kind: "ended"; readonly ended: Finished };

function endingText(finished: Finished): string {
  if (finished.kind === "stream-error") return `${finished.stream} failed`;
  return finished.signalCode === null
    ? `exit code ${String(finished.exitCode)}`
    : `signal ${String(finished.signalCode)}`;
}

function barrierRefusal(
  finished: Finished,
  input: {
    readonly label: string;
    readonly barrier: string;
    readonly timeoutMilliseconds: number;
    readonly passedCap: ReadonlySet<StreamName>;
  },
): Error {
  const { label, barrier } = input;
  if (finished.kind === "stream-error" && input.passedCap.has(finished.stream))
    return new Error(
      `${label} passed the ${String(captureByteLimit)}-byte capture limit before "${barrier}". Repair: reduce what it writes to ${finished.stream} before its pause point, or raise captureByteLimit in tests/support/process-output.ts.`,
    );
  if (finished.kind === "stream-error")
    return new Error(`${label} ${streamErrorMessage(finished)}`);
  if (finished.timedOut)
    return new Error(
      `${label} timed out after ${String(input.timeoutMilliseconds)} ms before "${barrier}", so its whole process group was stopped. Repair: find the wait it never left before its pause point, or raise its timeoutMilliseconds.`,
    );
  return new Error(
    `${label} ended (${endingText(finished)}) before "${barrier}". Repair: read its stderr below for what ended it, check that it still writes "${barrier}" at its pause point (for tests/fixtures/crash-consumer-cli.ts, that FIXTURE_PAUSE_AT names one), or raise timeoutMilliseconds if it was still running; stderr so far: ${finished.stderr}`,
  );
}

export function startProcess(input: ProcessCommand): RunningProcess {
  const timeoutMilliseconds =
    input.timeoutMilliseconds ?? commandTimeoutMilliseconds;
  const passedCap = new Set<StreamName>();
  const streamBytes = { stdout: 0, stderr: 0 };
  const decoder = new TextDecoder();
  let stderrSoFar = "";
  let barrierWatch: {
    readonly barrier: string;
    readonly reached: (text: string) => void;
  } | null = null;
  const stdin = new TransformStream<Uint8Array, Uint8Array>();
  let holderAtLimit: PipeHolder | null = null;
  const limitWatch = setTimeout(() => {
    holderAtLimit = holderOf(child.pid);
  }, timerMilliseconds(timeoutMilliseconds));
  const child = (() => {
    try {
      return startChild(input.command, {
        cwd: input.cwd ?? root,
        env: input.env,
        input: stdin.readable,
        limitMilliseconds: timerMilliseconds(timeoutMilliseconds),
        graceMilliseconds: stopGraceMilliseconds,
        streamCloseMilliseconds: pipeCloseMilliseconds,
        outputLimitBytes: captureByteLimit,
        onOutput: (stream, chunk) => {
          streamBytes[stream] += chunk.byteLength;
          if (streamBytes[stream] > captureByteLimit) passedCap.add(stream);
          if (stream !== "stderr" || passedCap.has("stderr")) return;
          stderrSoFar += decoder.decode(chunk, { stream: true });
          if (
            barrierWatch !== null &&
            stderrSoFar.includes(barrierWatch.barrier)
          )
            barrierWatch.reached(stderrSoFar);
        },
      });
    } catch (error) {
      clearTimeout(limitWatch);
      throw error;
    }
  })();
  const finished = child.finished.then((ended) => {
    clearTimeout(limitWatch);
    signalGroup(child.pid, "SIGKILL");
    return ended;
  });
  const settleLimitMilliseconds = timerMilliseconds(
    timeoutMilliseconds + stopGraceMilliseconds + pipeCloseMilliseconds,
  );
  const what = `${input.label} ending`;
  const stop = async (): Promise<void> => {
    child.stop();
    await settleWithin([finished], {
      limitMilliseconds: settleLimitMilliseconds,
      what,
    });
  };
  const ending = async (): Promise<FixtureProcessRun> =>
    fixtureProcessRunFrom(
      await settleWithin([finished], {
        limitMilliseconds: settleLimitMilliseconds,
        what,
      }),
      { label: input.label, timeoutMilliseconds, passedCap, holderAtLimit },
    );
  return {
    untilStderr: async (barrier) => {
      if (stderrSoFar.includes(barrier)) return stderrSoFar;
      const reached = Promise.withResolvers<string>();
      barrierWatch = { barrier, reached: reached.resolve };
      try {
        const outcome = await settleWithin<BarrierOutcome>(
          [
            reached.promise.then((text) => ({ kind: "reached", text })),
            finished.then((ended) => ({ kind: "ended", ended })),
          ],
          {
            limitMilliseconds: settleLimitMilliseconds,
            what: `${input.label} writing "${barrier}" on stderr`,
          },
        );
        if (outcome.kind === "reached") return outcome.text;
        throw barrierRefusal(outcome.ended, {
          label: input.label,
          barrier,
          timeoutMilliseconds,
          passedCap,
        });
      } finally {
        barrierWatch = null;
      }
    },
    send: async (text) => {
      const writer = stdin.writable.getWriter();
      try {
        await boundedWait(
          [
            (async () => {
              if (text !== "")
                await writer.write(new TextEncoder().encode(text));
              await writer.close();
            })(),
          ],
          {
            limitMilliseconds: timerMilliseconds(timeoutMilliseconds),
            what: `${input.label} reading its input`,
          },
        );
      } catch (error) {
        await stop();
        throw new Error(
          `Could not send input to ${input.label}: ${error instanceof Error ? error.message : String(error)}. Repair: read its stderr for why it ended before reading its input.`,
          { cause: error },
        );
      } finally {
        writer.releaseLock();
      }
    },
    ending,
    stop,
    signal: (name) => {
      child.signal(name);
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
