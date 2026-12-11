import type * as linkGuardRules from "../../src/relationship/link-guard/rules.ts";

export const linkGuardProbePath = import.meta.filename;

export type LinkGuardProbeMode = "hung" | "fast-resolve";

type LinkGuardTimerEnd = "fired" | "cleared" | "pending";

type LinkGuardTimer = {
  readonly delayMs: number;
  readonly end: LinkGuardTimerEnd;
};

type LinkGuardProbeRun = {
  readonly timeoutMs: number;
  readonly answer: string | null;
  readonly aborted: boolean;
  readonly timers: readonly LinkGuardTimer[];
};

type WatchedTimer = {
  delayMs: number;
  end: LinkGuardTimerEnd;
  handle?: ReturnType<typeof nativeSetTimeout>;
};

const nativeSetTimeout = globalThis.setTimeout;
const nativeClearTimeout = globalThis.clearTimeout;
const watchedTimers = new Map<unknown, WatchedTimer>();

function watchTimers(): void {
  const watchedSetTimeout = (
    callback: (...callbackArgs: unknown[]) => void,
    delay?: number,
    ...callbackArgs: unknown[]
  ): ReturnType<typeof nativeSetTimeout> => {
    const timer: WatchedTimer = { delayMs: delay ?? 0, end: "pending" };
    const handle = nativeSetTimeout(() => {
      if (timer.end === "pending") timer.end = "fired";
      callback(...callbackArgs);
    }, delay);
    timer.handle = handle;
    watchedTimers.set(handle, timer);
    return handle;
  };
  const watchedClearTimeout = (
    handle: Parameters<typeof nativeClearTimeout>[0],
  ): void => {
    const timer = watchedTimers.get(handle);
    if (timer?.end === "pending") timer.end = "cleared";
    nativeClearTimeout(handle);
  };
  Reflect.set(globalThis, "setTimeout", watchedSetTimeout);
  Reflect.set(globalThis, "clearTimeout", watchedClearTimeout);
}

function takeWatchedTimers(): readonly LinkGuardTimer[] {
  const timers = [...watchedTimers.values()].map((timer) => ({
    delayMs: timer.delayMs,
    end: timer.end,
  }));
  for (const timer of watchedTimers.values()) {
    if (timer.end === "pending") nativeClearTimeout(timer.handle);
  }
  watchedTimers.clear();
  return timers;
}

async function runLinkGuardProbeOnce(
  rules: typeof linkGuardRules,
  mode: LinkGuardProbeMode,
  timeoutMs: number,
): Promise<LinkGuardProbeRun> {
  const { checkLinkReferences, parseLinkReference } = rules;
  const reference = parseLinkReference("x0123456789abcdef01234567");
  if (reference === null) {
    throw new Error("Fixture link reference failed to parse.");
  }
  let aborted = false;
  const answers = await checkLinkReferences({
    references: [reference],
    citingRecord: "person_ada",
    purpose: "audit",
    timeoutMs,
    guard: ({ signal }) =>
      new Promise((resolve, reject) => {
        signal?.addEventListener(
          "abort",
          () => {
            aborted = true;
            reject(new Error("SENTINEL_ABORT_REASON_MUST_NOT_LEAK"));
          },
          { once: true },
        );
        if (mode === "fast-resolve") resolve("link-only");
      }),
  });
  const timers = takeWatchedTimers();
  if (timers.length === 0) {
    throw new Error(
      "The link guard probe saw no timer. Cause: checkLinkReferences set no timeout timer, or node:timers/promises loaded before the timer watch (a static import of rules.ts in this probe, or a preload that imports node:timers/promises), so it kept the unwatched setTimeout. Repair: keep rules.ts behind importLinkGuardRulesAfterWatchingTimers, drop any such preload, then rerun bun run test tests/link-guard-rules-and-family-check.test.ts.",
    );
  }
  return {
    timeoutMs,
    answer: answers.get(reference) ?? null,
    aborted,
    timers,
  };
}

function parseProbeMode(value: string | undefined): LinkGuardProbeMode {
  if (value === "hung" || value === "fast-resolve") return value;
  throw new Error(
    `Unknown link guard probe mode "${String(value)}". Repair: pass "hung" or "fast-resolve".`,
  );
}

async function importLinkGuardRulesAfterWatchingTimers(): Promise<
  typeof linkGuardRules
> {
  watchTimers();
  return await import("../../src/relationship/link-guard/rules.ts");
}

function parseProbeTimeoutMs(value: string): number {
  const timeoutMs = Number(value);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error(
      `Link guard probe timeout "${value}" is not a whole number of milliseconds of at least 1. Repair: pass each timeout budget as a positive integer.`,
    );
  }
  return timeoutMs;
}

if (import.meta.main) {
  const mode = parseProbeMode(process.argv[2]);
  const budgets = process.argv.slice(3).map(parseProbeTimeoutMs);
  const rules = await importLinkGuardRulesAfterWatchingTimers();
  const runs: LinkGuardProbeRun[] = [];
  for (const timeoutMs of budgets) {
    runs.push(await runLinkGuardProbeOnce(rules, mode, timeoutMs));
  }
  process.stdout.write(`${JSON.stringify(runs)}\n`);
}
