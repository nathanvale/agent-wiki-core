import { join } from "node:path";
import {
  captureByteLimit,
  readCappedText,
  readToBarrier,
} from "./process-output.ts";
import type { CappedText } from "./process-output.ts";
import { root, testTimeoutForCommands } from "./wiki.ts";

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
  | {
      readonly kind: "timed-out";
      readonly stdout: string;
      readonly stderr: string;
    };

type FixtureProcessInput = {
  readonly script: "consumer-cli.ts" | "crash-consumer-cli.ts";
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMilliseconds?: number;
};

type PausedFixtureProcess = {
  readonly release: () => Promise<FixtureProcessRun>;
  readonly stop: () => void;
};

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

function killGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch (error) {
    if (
      !(
        error instanceof Error &&
        Object.hasOwn(error, "code") &&
        Reflect.get(error, "code") === "ESRCH"
      )
    ) {
      throw error;
    }
  }
}

function spawnFixture(input: FixtureProcessInput) {
  return Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "run",
      join(root, "tests/fixtures", input.script),
      ...input.argv,
    ],
    {
      cwd: root,
      env: minimalEnvironment(input.env),
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    },
  );
}

export function fixtureProcessRunOf(input: {
  readonly timedOut: boolean;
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
      `Fixture process output passed the ${String(captureByteLimit)}-byte capture limit on ${streams.join(" and ")}. Repair: reduce the command's output, or raise captureByteLimit in tests/support/process-output.ts.`,
    );
  }
  const stdout = input.stdout.text;
  const stderr = input.stderr.text;
  if (input.timedOut) return { kind: "timed-out", stdout, stderr };
  if (input.signalCode !== null) {
    return { kind: "signalled", signalCode: input.signalCode, stdout, stderr };
  }
  return { kind: "exited", exitCode: input.exitCode ?? -1, stdout, stderr };
}

async function settleChild(
  child: ReturnType<typeof spawnFixture>,
  stderrBefore: Uint8Array,
  timedOut: () => boolean,
): Promise<FixtureProcessRun> {
  const [stdout, stderr] = await Promise.all([
    readCappedText(child.stdout, { maxBytes: captureByteLimit }),
    readCappedText(child.stderr, {
      maxBytes: captureByteLimit,
      before: stderrBefore,
    }),
  ]);
  await child.exited;
  return fixtureProcessRunOf({
    timedOut: timedOut(),
    signalCode: child.signalCode === null ? null : String(child.signalCode),
    exitCode: child.exitCode,
    stdout,
    stderr,
  });
}

export async function runFixtureCliProcess(
  input: FixtureProcessInput,
): Promise<FixtureProcessRun> {
  const child = spawnFixture(input);
  await child.stdin.end();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killGroup(child.pid);
  }, input.timeoutMilliseconds ?? testTimeoutForCommands(1));
  try {
    return await settleChild(child, new Uint8Array(), () => timedOut);
  } finally {
    clearTimeout(timer);
    killGroup(child.pid);
  }
}

export async function readUntilBarrier(
  stream: ReadableStream<Uint8Array>,
  barrier: string,
): Promise<Uint8Array> {
  const read = await readToBarrier(stream, {
    barrier,
    maxBytes: captureByteLimit,
  });
  switch (read.kind) {
    case "reached":
      return read.bytes;
    case "ended":
      throw new Error(
        `Fixture process ended before "${barrier}". Repair: check that FIXTURE_PAUSE_AT names a pause point that tests/fixtures/crash-consumer-cli.ts still writes "${barrier}" for, or raise timeoutMilliseconds if it was still running; stderr so far: ${read.text}`,
      );
    case "over-limit":
      throw new Error(
        `Fixture process passed the ${String(captureByteLimit)}-byte capture limit before "${barrier}". Repair: reduce what the fixture writes to stderr before its pause point, or raise captureByteLimit in tests/support/process-output.ts.`,
      );
    default: {
      const unhandled: never = read;
      return unhandled;
    }
  }
}

export async function startPausedFixtureProcess(
  input: FixtureProcessInput & { readonly barrier: string },
): Promise<PausedFixtureProcess> {
  const child = spawnFixture(input);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killGroup(child.pid);
  }, input.timeoutMilliseconds ?? testTimeoutForCommands(6));
  const stop = (): void => {
    clearTimeout(timer);
    killGroup(child.pid);
  };
  try {
    const prefix = await readUntilBarrier(child.stderr, input.barrier);
    return {
      stop,
      release: async () => {
        try {
          await child.stdin.write("go\n");
          await child.stdin.flush();
          await child.stdin.end();
          return await settleChild(child, prefix, () => timedOut);
        } finally {
          stop();
        }
      },
    };
  } catch (error) {
    stop();
    throw error;
  }
}
