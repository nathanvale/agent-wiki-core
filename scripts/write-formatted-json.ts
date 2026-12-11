import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { commandTimeoutMilliseconds } from "./test-timeout.ts";

export function writeFormattedJson(
  repoRoot: string,
  relativePath: string,
  value: unknown,
): void {
  const outputPath = join(repoRoot, relativePath);
  writeFileSync(outputPath, `${JSON.stringify(value, null, 2)}\n`);
  const formatCommand = [
    join(repoRoot, "node_modules/.bin/biome"),
    "format",
    "--write",
    outputPath,
  ];
  const formatRun = Bun.spawnSync(formatCommand, {
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
    timeout: commandTimeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  if (formatRun.exitedDueToTimeout) {
    throw new Error(
      `biome format (${formatCommand.join(" ")}) timed out after ${String(commandTimeoutMilliseconds)} ms.`,
    );
  }
  if (formatRun.exitCode !== 0) {
    throw new Error(
      `biome format failed (${String(formatRun.exitCode)}): ${formatRun.stderr.toString().trim()}`,
    );
  }
}
