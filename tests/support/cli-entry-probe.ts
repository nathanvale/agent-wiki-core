import { readFileSync, writeSync } from "node:fs";
import { z } from "zod";

export const cliEntryProbePath = import.meta.filename;

export const cliEntryProbeListVariable = "CLI_ENTRY_PROBE_LIST";

const probeList = z.array(z.string());

function probeLine(path: string, exitCode: typeof process.exitCode): string {
  return exitCode === undefined
    ? `loaded ${path}\n`
    : `loaded ${path} with exit code ${String(exitCode)}\n`;
}

function listedPaths(listPath: string | undefined): readonly string[] {
  if (listPath === undefined || listPath === "") {
    throw new Error(
      `${cliEntryProbeListVariable} is not set. Repair: start the probe through tests/cli-entry.test.ts, then rerun bun run test tests/cli-entry.test.ts.`,
    );
  }
  return probeList.parse(JSON.parse(readFileSync(listPath, "utf8")));
}

async function runProbe(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    await import(path);
    writeSync(1, probeLine(path, process.exitCode));
  }
}

if (import.meta.main) {
  await runProbe(listedPaths(process.env[cliEntryProbeListVariable]));
}
