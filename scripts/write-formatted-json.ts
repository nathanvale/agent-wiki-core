import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { commandTimeoutMilliseconds } from "./test-timeout.ts";

const formatRepair =
  "Repair: run bun install --frozen-lockfile and retry bun run regenerate.";

function runBiomeFormat(repoRoot: string, formatCommand: readonly string[]) {
  try {
    return Bun.spawnSync([...formatCommand], {
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
      timeout: commandTimeoutMilliseconds,
      killSignal: "SIGKILL",
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `biome format (${formatCommand.join(" ")}) could not start: ${detail}. ${formatRepair}`,
      { cause: error },
    );
  }
}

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
  const formatRun = runBiomeFormat(repoRoot, formatCommand);
  if (formatRun.exitedDueToTimeout) {
    throw new Error(
      `biome format (${formatCommand.join(" ")}) timed out after ${String(commandTimeoutMilliseconds)} ms. ${formatRepair}`,
    );
  }
  if (formatRun.exitCode !== 0) {
    const stderr = formatRun.stderr.toString().trim();
    const detail = stderr === "" ? "" : `: ${stderr}`;
    throw new Error(
      `biome format failed (${String(formatRun.exitCode)})${detail}. ${formatRepair}`,
    );
  }
}
