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
    const decision = editDecision(wikiRoot, stagedPath);
    if (
      decision.kind === "refused" &&
      (decision.reason === "note" || decision.reason === "weekly-log")
    ) {
      process.stderr.write(`${agentGuardRefusalMessage}\n`);
      process.exit(1);
    }
  }
}

main();
