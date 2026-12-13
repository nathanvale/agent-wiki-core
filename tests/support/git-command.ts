import { gitEnvironment } from "../../scripts/git-environment.ts";
import { captureProcess, exitCodeOf } from "./fixture-process.ts";

export const gitTimeoutMilliseconds = 4_000;

const fixtureGitSettings: Readonly<Record<string, string>> = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "maintenance.auto",
  GIT_CONFIG_VALUE_0: "false",
  GIT_CONFIG_KEY_1: "gc.auto",
  GIT_CONFIG_VALUE_1: "0",
  GIT_CONFIG_PARAMETERS: "",
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.invalid",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.invalid",
};

type GitCommandResult = {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
};

type GitCommandOptions = {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly omit?: readonly string[];
  readonly omitGitPrefix?: boolean;
};

function callerEnvironment(
  options: GitCommandOptions,
): Record<string, string | undefined> {
  const omit = options.omit ?? [];
  const omitGitPrefix = options.omitGitPrefix ?? false;
  const merged: Record<string, string | undefined> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) =>
          !(omitGitPrefix && name.startsWith("GIT_")) && !omit.includes(name),
      ),
    ),
    ...fixtureGitSettings,
  };
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged;
}

export function runGitCommand(
  root: string,
  args: readonly string[],
  options: GitCommandOptions = {},
): GitCommandResult {
  const label = `git ${args.join(" ")}`;
  const run = captureProcess({
    command: ["git", ...args],
    label,
    cwd: root,
    env: gitEnvironment(callerEnvironment(options)),
    timeoutMilliseconds: gitTimeoutMilliseconds,
  });
  if (run.kind === "timed-out")
    throw new Error(
      `${label} did not exit within ${String(gitTimeoutMilliseconds)} ms. Repair: find what holds git in ${root} (a stale index.lock or a hung hook), then rerun the test.`,
    );
  return {
    stdout: run.stdout,
    stderr: run.stderr,
    exitCode: exitCodeOf(run, label),
  };
}

export function runGit(root: string, ...args: string[]): GitCommandResult {
  return runGitCommand(root, args);
}
