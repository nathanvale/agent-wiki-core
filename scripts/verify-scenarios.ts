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

if (import.meta.main) {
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
    process.exitCode = 1;
  } else {
    process.exitCode = finished.exitCode;
  }
}
