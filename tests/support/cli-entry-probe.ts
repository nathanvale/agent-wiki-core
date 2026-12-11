import { writeSync } from "node:fs";

export const cliEntryProbePath = import.meta.filename;

function probeLine(
  path: string,
  exitCode: number | string | null | undefined,
): string {
  return exitCode === undefined
    ? `loaded ${path}\n`
    : `loaded ${path} with exit code ${String(exitCode)}\n`;
}

async function runProbe(paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    await import(path);
    writeSync(1, probeLine(path, process.exitCode));
  }
}

if (import.meta.main) await runProbe(process.argv.slice(2));
