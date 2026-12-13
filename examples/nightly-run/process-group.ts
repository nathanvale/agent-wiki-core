type CappedText = { readonly text: string; readonly truncated: boolean };

export type ChildEnd =
  | {
      readonly kind: "ended";
      readonly exitCode: number | null;
      readonly signalCode: string | null;
      readonly stdout: CappedText;
      readonly stderrTruncated: boolean;
    }
  | { readonly kind: "timed-out" }
  | { readonly kind: "stopped" };

type Settled<T> =
  | { readonly kind: "fulfilled"; readonly value: T }
  | { readonly kind: "rejected"; readonly reason: unknown }
  | { readonly kind: "aborted" };

export type CurrentChild = { pid: number | null };

const stdoutBudgetBytes = 4 * 1024 * 1024;
const stderrBudgetBytes = 64 * 1024;
const stopGraceMilliseconds = 10_000;
const pipeCloseMilliseconds = 1_000;
const groupCheckMilliseconds = 50;

export async function settledUnlessAborted<T>(
  work: () => Promise<T>,
  signal: AbortSignal,
): Promise<Settled<T>> {
  if (signal.aborted) return { kind: "aborted" };
  const aborted = Promise.withResolvers<Settled<T>>();
  const onAbort = (): void => {
    aborted.resolve({ kind: "aborted" });
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const settled = Promise.resolve()
      .then(work)
      .then(
        (value): Settled<T> => ({ kind: "fulfilled", value }),
        (reason: unknown): Settled<T> => ({ kind: "rejected", reason }),
      );
    return await Promise.race([settled, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function endsWithin(
  work: Promise<unknown>,
  milliseconds: number,
): Promise<void> {
  const deadline = new AbortController();
  const timer = setTimeout(() => {
    deadline.abort();
  }, milliseconds);
  try {
    await settledUnlessAborted(() => work, deadline.signal);
  } finally {
    clearTimeout(timer);
  }
}

export function signalGroup(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    const code: unknown =
      typeof error === "object" && error !== null
        ? Reflect.get(error, "code")
        : undefined;
    if (code !== "ESRCH" && code !== "EPERM") throw error;
  }
}

const stopLadder = [
  { signal: "SIGTERM", graceMilliseconds: stopGraceMilliseconds },
  { signal: "SIGKILL", graceMilliseconds: null },
] as const;

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    const code: unknown =
      typeof error === "object" && error !== null
        ? Reflect.get(error, "code")
        : undefined;
    return code !== "ESRCH";
  }
}

async function groupGone(
  pid: number,
  exited: Promise<number>,
  graceOver: AbortSignal,
): Promise<void> {
  await exited;
  while (!graceOver.aborted && groupAlive(pid)) {
    await Bun.sleep(groupCheckMilliseconds);
  }
}

async function stopGroup(pid: number, exited: Promise<number>): Promise<void> {
  for (const rung of stopLadder) {
    signalGroup(pid, rung.signal);
    if (rung.graceMilliseconds === null) {
      await exited;
      continue;
    }
    const graceOver = new AbortController();
    const timer = setTimeout(() => {
      graceOver.abort();
    }, rung.graceMilliseconds);
    try {
      await settledUnlessAborted(
        () => groupGone(pid, exited, graceOver.signal),
        graceOver.signal,
      );
    } finally {
      clearTimeout(timer);
      graceOver.abort();
    }
  }
}

async function drainCapped(
  stream: ReadableStream<Uint8Array>,
  budgetBytes: number,
  giveUp: AbortSignal,
): Promise<CappedText> {
  const reader = stream.getReader();
  const onGiveUp = (): void => {
    reader.cancel().catch(() => undefined);
  };
  giveUp.addEventListener("abort", onGiveUp, { once: true });
  const kept: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = budgetBytes - size;
      if (value.byteLength <= room) {
        kept.push(value);
        size += value.byteLength;
      } else {
        if (room > 0) kept.push(value.subarray(0, room));
        size = budgetBytes;
        truncated = true;
      }
    }
  } finally {
    giveUp.removeEventListener("abort", onGiveUp);
    reader.releaseLock();
  }
  return { text: new TextDecoder().decode(Buffer.concat(kept)), truncated };
}

export async function runChild(input: {
  readonly command: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
  readonly deadlineMilliseconds: number;
  readonly stop: AbortSignal;
  readonly current: CurrentChild;
}): Promise<ChildEnd> {
  if (input.stop.aborted) return { kind: "stopped" };
  const child = Bun.spawn([...input.command], {
    env: { ...input.environment },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
  });
  input.current.pid = child.pid;
  const giveUp = new AbortController();
  const drained = Promise.all([
    drainCapped(child.stdout, stdoutBudgetBytes, giveUp.signal),
    drainCapped(child.stderr, stderrBudgetBytes, giveUp.signal),
  ]);
  const stopping: {
    ending: "deadline" | "stop" | null;
    groupStopped: Promise<void>;
  } = { ending: null, groupStopped: Promise.resolve() };
  const stopChild = (why: "deadline" | "stop"): void => {
    if (stopping.ending !== null) return;
    stopping.ending = why;
    stopping.groupStopped = stopGroup(child.pid, child.exited).then(
      async () => {
        await endsWithin(drained, pipeCloseMilliseconds);
        giveUp.abort();
      },
    );
  };
  const timer = setTimeout(() => {
    stopChild("deadline");
  }, input.deadlineMilliseconds);
  const onStop = (): void => {
    stopChild("stop");
  };
  input.stop.addEventListener("abort", onStop, { once: true });
  try {
    const [[stdout, stderr]] = await Promise.all([drained, child.exited]);
    await stopping.groupStopped;
    signalGroup(child.pid, "SIGKILL");
    const { ending } = stopping;
    switch (ending) {
      case "deadline":
        return { kind: "timed-out" };
      case "stop":
        return { kind: "stopped" };
      case null:
        return {
          kind: "ended",
          exitCode: child.exitCode,
          signalCode:
            child.signalCode === null ? null : String(child.signalCode),
          stdout,
          stderrTruncated: stderr.truncated,
        };
      default: {
        const unhandled: never = ending;
        return unhandled;
      }
    }
  } finally {
    clearTimeout(timer);
    input.stop.removeEventListener("abort", onStop);
    input.current.pid = null;
  }
}
