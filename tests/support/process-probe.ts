import { runProcess } from "./fixture-process.ts";

export async function processGone(pid: number): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error(
      `Expected a process id, got ${String(pid)}. Repair: read the probe's output for the id it printed, then rerun the test.`,
    );
  }
  const watch = await runProcess({
    command: [
      "/bin/sh",
      "-c",
      `while kill -0 ${String(pid)} 2>/dev/null; do sleep 0.02; done`,
    ],
    label: `Watch for process ${String(pid)} to end`,
    env: process.env,
    timeoutMilliseconds: 2_000,
  });
  return watch.kind === "exited" && watch.exitCode === 0;
}
