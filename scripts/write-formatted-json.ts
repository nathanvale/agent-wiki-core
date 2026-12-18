import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { refusalDocsUrl, refusalLine } from "./refusal-entry.ts";
import { decodeStrict } from "./strict-text.ts";
import { commandTimeoutMilliseconds } from "./test-timeout.ts";

const formatDocs = refusalDocsUrl({ page: "entry-refusal" });
const formatRepairText =
  "run bun install --frozen-lockfile and retry bun run regenerate.";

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
      refusalLine({
        cause: `biome format (${formatCommand.join(" ")}) could not start: ${detail}.`,
        repair: formatRepairText,
        docs: formatDocs,
      }),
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
      refusalLine({
        cause: `biome format (${formatCommand.join(" ")}) timed out after ${String(commandTimeoutMilliseconds)} ms.`,
        repair: formatRepairText,
        docs: formatDocs,
      }),
    );
  }
  if (formatRun.exitCode !== 0) {
    const decodedStderr = decodeStrict(formatRun.stderr);
    const stderr =
      decodedStderr.kind === "ok"
        ? decodedStderr.text.trim()
        : "<non-UTF-8 stderr>";
    const detail = stderr === "" ? "" : `: ${stderr}`;
    throw new Error(
      refusalLine({
        cause: `biome format failed (${String(formatRun.exitCode)})${detail}.`,
        repair: formatRepairText,
        docs: formatDocs,
      }),
    );
  }
}
