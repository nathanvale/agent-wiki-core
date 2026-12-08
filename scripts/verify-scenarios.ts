import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startChild, streamErrorMessage } from "./process-runner.ts";

const verifyHelper = join(
  "node_modules",
  "agent-cli-kernel",
  "skills",
  "verify-cli",
  "verify.ts",
);
const settingsPath = join("verify", "scenario-settings.json");

const configuredFolder = process.env.VERIFY_RUNS_FOLDER?.trim();
const runsFolder =
  configuredFolder && configuredFolder.length > 0
    ? configuredFolder
    : join(mkdtempSync(join(tmpdir(), "verify-scenarios-")), "runs");

const child = startChild(
  [
    process.execPath,
    verifyHelper,
    "drive-scenarios",
    settingsPath,
    runsFolder,
    ...process.argv.slice(2),
  ],
  { cwd: process.cwd(), env: process.env },
);

const stop = () => child.stop();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

const finished = await child.finished;
process.off("SIGINT", stop);
process.off("SIGTERM", stop);

if (finished.kind === "stream-error") {
  process.stderr.write(`${streamErrorMessage(finished)}\n`);
  process.exit(1);
}

if (finished.stdout.length > 0) process.stdout.write(finished.stdout);
if (finished.stderr.length > 0) process.stderr.write(finished.stderr);
process.exit(finished.exitCode);
