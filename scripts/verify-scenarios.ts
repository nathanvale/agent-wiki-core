import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startChild, streamErrorMessage } from "./process-runner.ts";
import { refusalDocsUrl, runEntry } from "./refusal-entry.ts";

const verifyHelper = join(
  "node_modules",
  "agent-cli-kernel",
  "skills",
  "verify-cli",
  "verify.ts",
);
const settingsPath = join("verify", "scenario-settings.json");

async function main(): Promise<number> {
  const configuredFolder = process.env.VERIFY_RUNS_FOLDER?.trim();
  const runsFolder =
    configuredFolder && configuredFolder.length > 0
      ? configuredFolder
      : join(mkdtempSync(join(tmpdir(), "verify-scenarios-")), "runs");

  const child = startChild(
    [
      process.execPath,
      "--no-env-file",
      verifyHelper,
      "drive-scenarios",
      settingsPath,
      runsFolder,
      ...process.argv.slice(2),
    ],
    { cwd: process.cwd() },
  );

  const stop = () => child.stop();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const finished = await child.finished;
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);

  if (finished.stdout.length > 0) process.stdout.write(finished.stdout);
  if (finished.stderr.length > 0) process.stderr.write(finished.stderr);

  if (finished.kind === "stream-error") {
    process.stderr.write(`${streamErrorMessage(finished)}\n`);
    return 1;
  }
  return finished.exitCode;
}

if (import.meta.main)
  await runEntry(
    {
      check: "verify",
      repair:
        "run bun install and then bun run verify from the repository root.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    main,
  );
