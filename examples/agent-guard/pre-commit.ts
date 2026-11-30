import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
  });
  if (result.exitCode !== 0) {
    process.stderr.write(
      `Refused by agent guard: git ${args.join(" ")} failed.\n`,
    );
    process.exit(1);
  }
  return result.stdout.toString();
}

function hasCommittedWikiFolder(wikiRoot: string): boolean {
  const result = Bun.spawnSync(["git", "cat-file", "-t", "HEAD:wiki"], {
    cwd: wikiRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  return result.exitCode === 0 && result.stdout.toString().trim() === "tree";
}

function refusesUnderCommittedLayout(
  wikiRoot: string,
  stagedPaths: readonly string[],
): boolean {
  if (!hasCommittedWikiFolder(wikiRoot)) {
    return false;
  }
  const headRoot = mkdtempSync(join(tmpdir(), "agent-guard-head-"));
  try {
    mkdirSync(join(headRoot, "wiki"));
    return stagedPaths.some(
      (stagedPath) => editDecision(headRoot, stagedPath).kind === "refused",
    );
  } finally {
    rmSync(headRoot, { recursive: true, force: true });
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
      process.stderr.write(`${agentGuardRefusalMessage}\n`);
      process.exit(1);
    }
  }

  if (staged.length > 0 && refusesUnderCommittedLayout(wikiRoot, staged)) {
    process.stderr.write(`${agentGuardRefusalMessage}\n`);
    process.exit(1);
  }
}

main();
