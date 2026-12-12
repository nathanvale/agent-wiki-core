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

type GitRun =
  | { readonly kind: "ran"; readonly stdout: string }
  | { readonly kind: "refused"; readonly message: string };

function runGit(cwd: string, args: readonly string[]): GitRun {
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
    return {
      kind: "refused",
      message: `Refused by agent guard: git ${args.join(" ")} ${cause}. Repair: inspect git in this repository and retry the commit.`,
    };
  }
  return { kind: "ran", stdout: result.stdout.toString() };
}

function wikiRootRun(): GitRun {
  const given = process.argv[2];
  if (given !== undefined) return { kind: "ran", stdout: given };
  const top = runGit(process.cwd(), ["rev-parse", "--show-toplevel"]);
  return top.kind === "ran" ? { kind: "ran", stdout: top.stdout.trim() } : top;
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

function refusal(): string | null {
  if (isMarkerSet(wikiCommandMarker)) {
    return null;
  }
  if (!agentHarnessMarkers.some(isMarkerSet)) {
    return null;
  }

  const root = wikiRootRun();
  if (root.kind === "refused") return root.message;
  const wikiRoot = root.stdout;
  const listed = runGit(wikiRoot, [
    "diff",
    "--cached",
    "--name-only",
    "--no-renames",
    "-z",
  ]);
  if (listed.kind === "refused") return listed.message;
  const staged = listed.stdout.split("\0").filter((entry) => entry !== "");

  if (
    staged.some(
      (stagedPath) => editDecision(wikiRoot, stagedPath).kind === "refused",
    )
  ) {
    return agentGuardRefusalMessage;
  }

  if (staged.length > 0 && refusesUnderRecordedLayout(staged)) {
    return agentGuardRefusalMessage;
  }
  return null;
}

if (import.meta.main) {
  const refused = refusal();
  if (refused !== null) {
    writeSync(2, `${refused}\n`);
    process.exitCode = 1;
  }
}
