type CappedText = { readonly text: string; readonly truncated: boolean };

export type ChildEnd =
  | {
      readonly kind: "ended";
      readonly exitCode: number | null;
      readonly signalCode: string | null;
      readonly stdout: CappedText;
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

async function stopGroup(pid: number, exited: Promise<number>): Promise<void> {
  for (const rung of stopLadder) {
    signalGroup(pid, rung.signal);
    await (rung.graceMilliseconds === null
      ? exited
      : endsWithin(exited, rung.graceMilliseconds));
  }
}

async function drainCapped(
  stream: ReadableStream<Uint8Array>,
  budgetBytes: number,
): Promise<CappedText> {
  const kept: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for await (const chunk of stream) {
    const room = budgetBytes - size;
    if (chunk.byteLength <= room) {
      kept.push(chunk);
      size += chunk.byteLength;
    } else {
      if (room > 0) kept.push(chunk.subarray(0, room));
      size = budgetBytes;
      truncated = true;
    }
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
  const stopping: {
    ending: "deadline" | "stop" | null;
    groupStopped: Promise<void>;
  } = { ending: null, groupStopped: Promise.resolve() };
  const stopChild = (why: "deadline" | "stop"): void => {
    if (stopping.ending !== null) return;
    stopping.ending = why;
    stopping.groupStopped = stopGroup(child.pid, child.exited);
  };
  const timer = setTimeout(() => {
    stopChild("deadline");
  }, input.deadlineMilliseconds);
  const onStop = (): void => {
    stopChild("stop");
  };
  input.stop.addEventListener("abort", onStop, { once: true });
  try {
    const [stdout] = await Promise.all([
      drainCapped(child.stdout, stdoutBudgetBytes),
      drainCapped(child.stderr, stderrBudgetBytes),
      child.exited,
    ]);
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
