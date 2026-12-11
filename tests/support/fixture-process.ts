import { join } from "node:path";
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

type CappedText = { readonly text: string; readonly truncated: boolean };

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

const fixtureOutputByteLimit = 1_000_000;

const forwardedTempNames = ["TMPDIR", "TMP", "TEMP", "STATE_TEST_DIR"] as const;

function wholeCharacterEnd(bytes: Uint8Array, end: number): number {
  let cut = end;
  while (cut > 0 && cut > end - 4) {
    if (cut === bytes.length || ((bytes[cut] ?? 0) & 0xc0) !== 0x80) return cut;
    cut -= 1;
  }
  return cut;
}

function capUtf8Text(
  chunks: readonly Uint8Array[],
  maxBytes: number,
): CappedText {
  const joined = Buffer.concat(chunks);
  if (joined.byteLength <= maxBytes) {
    return { text: new TextDecoder().decode(joined), truncated: false };
  }
  const end = wholeCharacterEnd(joined, maxBytes);
  return {
    text: new TextDecoder().decode(joined.subarray(0, end)),
    truncated: true,
  };
}

async function drainCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<CappedText> {
  const kept: Uint8Array[] = [];
  let keptBytes = 0;
  let overflow = false;
  for await (const chunk of stream) {
    if (keptBytes > maxBytes) {
      overflow = true;
      continue;
    }
    kept.push(chunk);
    keptBytes += chunk.byteLength;
  }
  const capped = capUtf8Text(kept, maxBytes);
  return { text: capped.text, truncated: capped.truncated || overflow };
}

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
      `Fixture process output passed the ${String(fixtureOutputByteLimit)}-byte capture limit on ${streams.join(" and ")}. Repair: reduce the command's output, or raise fixtureOutputByteLimit in tests/support/fixture-process.ts.`,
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
  stderrPrefix: string,
  stderrStream: ReadableStream<Uint8Array>,
  timedOut: () => boolean,
): Promise<FixtureProcessRun> {
  const [stdout, stderrRest] = await Promise.all([
    drainCapped(child.stdout, fixtureOutputByteLimit),
    drainCapped(stderrStream, fixtureOutputByteLimit),
  ]);
  await child.exited;
  return fixtureProcessRunOf({
    timedOut: timedOut(),
    signalCode: child.signalCode === null ? null : String(child.signalCode),
    exitCode: child.exitCode,
    stdout,
    stderr: {
      text: stderrPrefix + stderrRest.text,
      truncated: stderrRest.truncated,
    },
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
    return await settleChild(child, "", child.stderr, () => timedOut);
  } finally {
    clearTimeout(timer);
    killGroup(child.pid);
  }
}

export async function readUntilBarrier(
  stream: ReadableStream<Uint8Array>,
  barrier: string,
): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let prefix = "";
  try {
    while (!prefix.includes(barrier)) {
      const chunk = await reader.read();
      if (chunk.done) {
        throw new Error(
          `Fixture process ended before "${barrier}". Repair: check that FIXTURE_PAUSE_AT names a pause point that tests/fixtures/crash-consumer-cli.ts still writes "${barrier}" for, or raise timeoutMilliseconds if it was still running; stderr so far: ${prefix}`,
        );
      }
      prefix += decoder.decode(chunk.value, { stream: true });
      if (Buffer.byteLength(prefix, "utf8") > fixtureOutputByteLimit) {
        throw new Error(
          `Fixture process passed the ${String(fixtureOutputByteLimit)}-byte capture limit before "${barrier}". Repair: reduce what the fixture writes to stderr before its pause point, or raise fixtureOutputByteLimit in tests/support/fixture-process.ts.`,
        );
      }
    }
    return prefix + decoder.decode();
  } finally {
    reader.releaseLock();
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
          return await settleChild(child, prefix, child.stderr, () => timedOut);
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
