import { testFolder } from "./test-folder.ts";

export const gitTimeoutMilliseconds = 4_000;
const repositoryLocation: readonly string[] = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
];

const gitEnv = {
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

type GitFixtureEnvOptions = {
  readonly omit?: readonly string[];
  readonly omitGitPrefix?: boolean;
};

function gitFixtureEnv(
  options: GitFixtureEnvOptions = {},
): Record<string, string | undefined> {
  const omit = options.omit ?? [];
  const omitGitPrefix = options.omitGitPrefix ?? false;
  const base = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !repositoryLocation.includes(name) &&
        !(omitGitPrefix && name.startsWith("GIT_")) &&
        !omit.includes(name),
    ),
  );
  return {
    ...base,
    ...gitEnv,
  };
}

type GitCommandResult = {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
};

const gitReadHardening: Readonly<Record<string, string>> = {
  GIT_OPTIONAL_LOCKS: "0",
  GIT_NO_LAZY_FETCH: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
};

type GitCommandOptions = {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly omit?: readonly string[];
  readonly omitGitPrefix?: boolean;
};

function gitCommandEnv(
  options: GitCommandOptions,
): Record<string, string | undefined> {
  const merged = gitFixtureEnv(options);
  for (const [key, value] of Object.entries(options.env ?? {})) {
    if (value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  for (const key of repositoryLocation) {
    delete merged[key];
  }
  return {
    ...merged,
    ...gitReadHardening,
  };
}

export function runGitCommand(
  root: string,
  args: readonly string[],
  options: GitCommandOptions = {},
): GitCommandResult {
  const result = Bun.spawnSync(["git", ...args], {
    cwd: root,
    env: gitCommandEnv(options),
    stdout: "pipe",
    stderr: "pipe",
    timeout: gitTimeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  if (result.exitedDueToTimeout)
    throw new Error(
      `git ${args.join(" ")} did not exit within ${gitTimeoutMilliseconds} ms.`,
    );
  return {
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
    exitCode: result.exitCode,
  };
}

export function runGit(root: string, ...args: string[]): GitCommandResult {
  return runGitCommand(root, args);
}

export function git(root: string, ...args: string[]): string {
  const result = runGit(root, ...args);
  if (result.exitCode !== 0)
    throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

export function gitFixture(prefix: string): string {
  const root = testFolder(prefix);
  git(root, "init", "--quiet", "--initial-branch=main");
  return root;
}
