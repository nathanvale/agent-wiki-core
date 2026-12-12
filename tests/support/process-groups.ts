import { afterAll } from "bun:test";

// Platform: The group has no live process to signal. ESRCH: every member is
// reaped. EPERM: macOS answers it when every member left is a zombie.
const groupGoneCodes = new Set<unknown>(["ESRCH", "EPERM"]);
const endingSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

const liveGroups = new Set<number>();
let sweepInstalled = false;

export function signalGroup(pid: number, signal: "SIGTERM" | "SIGKILL"): void {
  try {
    process.kill(-pid, signal);
  } catch (error) {
    if (!groupGoneCodes.has(Reflect.get(Object(error), "code"))) throw error;
  }
}

function stopLiveGroups(): void {
  for (const pid of liveGroups) signalGroup(pid, "SIGKILL");
  liveGroups.clear();
}

function stopLiveGroupsThenEnd(signal: (typeof endingSignals)[number]): void {
  stopLiveGroups();
  for (const other of endingSignals) {
    process.removeListener(other, stopLiveGroupsThenEnd);
  }
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
}

function installSweep(): void {
  if (sweepInstalled) return;
  sweepInstalled = true;
  for (const signal of endingSignals) process.on(signal, stopLiveGroupsThenEnd);
}

export function trackGroup(pid: number): void {
  installSweep();
  liveGroups.add(pid);
}

export function forgetGroup(pid: number): void {
  liveGroups.delete(pid);
}

const outsideTestRunner = "Cannot use afterAll() outside of the test runner";

function stopLiveGroupsWhenTheFileEnds(): void {
  try {
    afterAll(stopLiveGroups);
  } catch (error) {
    if (
      !(error instanceof Error && error.message.startsWith(outsideTestRunner))
    )
      throw error;
  }
}

stopLiveGroupsWhenTheFileEnds();
