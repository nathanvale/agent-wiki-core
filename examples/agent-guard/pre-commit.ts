import { mkdirSync, mkdtempSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentGuardRefusalMessage,
  agentHarnessMarkers,
  editDecision,
  wikiCommandMarker,
} from "agent-wiki-core/agent-guard";

function isMarkerSet(name: string): boolean {
  const value = process.env[name];
  return value !== undefined && value.trim() !== "";
}

function runGit(cwd: string, args: readonly string[]): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
  });
  let cause: string | null = null;
  if (result.exitedDueToTimeout === true) {
    cause = "timed out after 10s";
  } else if (result.signalCode !== null && result.signalCode !== undefined) {
    cause = `terminated by signal ${result.signalCode}`;
  } else if (result.exitCode !== 0) {
    cause = `exited with code ${String(result.exitCode)}`;
  }
  if (cause !== null) {
    writeSync(
      2,
      `Refused by agent guard: git ${args.join(" ")} ${cause}. Repair: inspect git in this repository and retry the commit.\n`,
    );
    process.exit(1);
  }
  return result.stdout.toString();
}

function refusesUnderRecordedLayout(stagedPaths: readonly string[]): boolean {
  const layoutRoot = mkdtempSync(join(tmpdir(), "agent-guard-layout-"));
  try {
    mkdirSync(join(layoutRoot, "wiki"));
    return stagedPaths.some(
      (stagedPath) => editDecision(layoutRoot, stagedPath).kind === "refused",
    );
  } finally {
    rmSync(layoutRoot, { recursive: true, force: true });
  }
}

function main(): void {
  if (isMarkerSet(wikiCommandMarker)) {
    return;
  }
  if (!agentHarnessMarkers.some(isMarkerSet)) {
    return;
  }

  const wikiRoot =
    process.argv[2] ??
    runGit(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  const staged = runGit(wikiRoot, [
    "diff",
    "--cached",
    "--name-only",
    "--no-renames",
    "-z",
  ])
    .split("\0")
    .filter((entry) => entry !== "");

  for (const stagedPath of staged) {
    if (editDecision(wikiRoot, stagedPath).kind === "refused") {
      writeSync(2, `${agentGuardRefusalMessage}\n`);
      process.exit(1);
    }
  }

  if (staged.length > 0 && refusesUnderRecordedLayout(staged)) {
    writeSync(2, `${agentGuardRefusalMessage}\n`);
    process.exit(1);
  }
}

if (import.meta.main) main();
