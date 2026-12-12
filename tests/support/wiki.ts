import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  commandTimeoutMilliseconds,
  testTimeoutBufferMilliseconds,
} from "../../scripts/test-timeout.ts";
import {
  captureByteLimit,
  readCapturedText,
  refusePastCaptureLimit,
} from "./process-output.ts";
import {
  readNullableRecord,
  readNullableString,
  readRecord,
  readString,
  readStringArray,
} from "./json.ts";
import { testFolder } from "./test-folder.ts";

export { commandTimeoutMilliseconds };
export const root = join(import.meta.dir, "../..");

export function testTimeoutForCommands(
  commandCount: number,
  commandLimitMilliseconds = commandTimeoutMilliseconds,
): number {
  return (
    commandCount * commandLimitMilliseconds + testTimeoutBufferMilliseconds
  );
}

export function readResultFields(
  record: Record<string, unknown>,
  path: string,
): {
  readonly causeCode: string;
  readonly outcome: string;
  readonly repairAction: string | null;
  readonly data: Record<string, unknown> | null;
} {
  return {
    causeCode: readString(record["causeCode"], `${path}.causeCode`),
    outcome: readString(record["outcome"], `${path}.outcome`),
    repairAction: readNullableString(
      record["repairAction"],
      `${path}.repairAction`,
    ),
    data: readNullableRecord(record["data"], `${path}.data`),
  };
}

export function writeWikiFiles(
  folder: string,
  files: Readonly<Record<string, string>>,
): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

export function wikiFixture(files: Record<string, string>): string {
  const folder = testFolder("wiki-cli-test-");
  writeWikiFiles(folder, files);
  return folder;
}

type SpawnCliOptions = {
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly workingDirectory?: string;
  readonly timeoutMilliseconds?: number;
};

export function spawnCliPlain(
  cliPath: string,
  args: readonly string[],
  options: SpawnCliOptions = {},
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const stateHome = wikiFixture({});
  const timeoutMilliseconds =
    options.timeoutMilliseconds ?? commandTimeoutMilliseconds;
  const command = [process.execPath, cliPath, ...args];
  const run = Bun.spawnSync(command, {
    cwd: options.workingDirectory ?? root,
    env: {
      ...process.env,
      XDG_STATE_HOME: stateHome,
      ...options.extraEnv,
    },
    stdout: "pipe",
    stderr: "pipe",
    timeout: timeoutMilliseconds,
    killSignal: "SIGKILL",
    maxBuffer: captureByteLimit,
  });
  if (run.exitedDueToTimeout) {
    throw new Error(
      `Command timed out after ${String(timeoutMilliseconds)} ms: ${command.join(" ")}`,
    );
  }
  refusePastCaptureLimit(run, `Command ${command.join(" ")}`);
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

export function spawnCliJson(
  cliPath: string,
  args: readonly string[],
  options: SpawnCliOptions = {},
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const run = spawnCliPlain(cliPath, [...args, "--json"], options);
  if (run.stdout.trim() === "") {
    throw new Error(
      `Expected JSON stdout, got exit=${String(run.exitCode)} stderr=${run.stderr}`,
    );
  }
  return { exitCode: run.exitCode, stdout: run.stdout, stderr: run.stderr };
}

export function spawnCoreCliPlain(
  args: readonly string[],
  options: SpawnCliOptions = {},
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  return spawnCliPlain(join(root, "src/cli.ts"), args, options);
}

export function spawnCoreCliJson(
  args: readonly string[],
  options: SpawnCliOptions = {},
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  return spawnCliJson(join(root, "src/cli.ts"), args, options);
}

type RunBunScriptOptions = {
  readonly envOverrides?: Readonly<Record<string, string | undefined>>;
  readonly timeoutMilliseconds?: number;
};

function mergedEnvironment(
  overrides: Readonly<Record<string, string | undefined>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  return env;
}

export function runBunScript(
  scriptPath: string,
  args: readonly string[] = [],
  options: RunBunScriptOptions = {},
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitedDueToTimeout: boolean;
} {
  const timeoutMilliseconds =
    options.timeoutMilliseconds ?? commandTimeoutMilliseconds;
  const run = Bun.spawnSync([process.execPath, "run", scriptPath, ...args], {
    cwd: root,
    env: mergedEnvironment(options.envOverrides),
    stdout: "pipe",
    stderr: "pipe",
    timeout: timeoutMilliseconds,
    killSignal: "SIGKILL",
    maxBuffer: captureByteLimit,
  });
  refusePastCaptureLimit(run, `Script ${scriptPath}`);
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
    exitedDueToTimeout: run.exitedDueToTimeout === true,
  };
}

export type ProcessRun = {
  readonly exitCode: number;
  readonly signalCode?: string | null;
  readonly stdout: string;
  readonly stderr: string;
};

export async function runBoundedScriptAsync(
  scriptRelativePath: string,
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<ProcessRun> {
  const child = Bun.spawn(
    [process.execPath, "run", join(root, scriptRelativePath), ...argv],
    {
      cwd: root,
      env,
      stdout: "pipe",
      stderr: "pipe",
      timeout: commandTimeoutMilliseconds,
      killSignal: "SIGKILL",
    },
  );
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    readCapturedText(child.stdout, { label: `${scriptRelativePath} stdout` }),
    readCapturedText(child.stderr, { label: `${scriptRelativePath} stderr` }),
  ]);
  if (child.signalCode === "SIGKILL")
    throw new Error(
      `Child process timed out or was killed: ${scriptRelativePath} ${argv.join(" ")}; stderr: ${stderr}`,
    );
  return {
    exitCode,
    signalCode: child.signalCode === null ? null : String(child.signalCode),
    stdout,
    stderr,
  };
}

type RunBunEvalOptions = {
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly timeoutMilliseconds?: number;
  readonly cwd?: string;
  readonly environment?: Readonly<Record<string, string>>;
};

async function runBunProcessAsync(
  command: readonly string[],
  label: string,
  options: RunBunEvalOptions = {},
): Promise<{
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | number | null;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const timeoutMilliseconds =
    options.timeoutMilliseconds ?? commandTimeoutMilliseconds;
  const child = Bun.spawn([...command], {
    cwd: options.cwd ?? root,
    env: { ...(options.environment ?? process.env), ...options.extraEnv },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let exitedDueToTimeout = false;
  const timeoutHandle = setTimeout(
    () => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      exitedDueToTimeout = true;
      child.kill("SIGKILL");
    },
    Math.min(timeoutMilliseconds, 2_147_483_647),
  );
  try {
    const [stdout, stderr] = await Promise.all([
      readCapturedText(child.stdout, { label: `${label} stdout` }),
      readCapturedText(child.stderr, { label: `${label} stderr` }),
      child.exited,
    ]);
    if (exitedDueToTimeout) {
      throw new Error(
        `${label} timed out after ${String(timeoutMilliseconds)} ms`,
      );
    }
    return {
      exitCode: child.exitCode,
      signalCode: child.signalCode,
      stdout,
      stderr,
    };
  } finally {
    clearTimeout(timeoutHandle);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await child.exited;
    }
  }
}

export async function runBunEvalAsync(
  script: string,
  options: RunBunEvalOptions = {},
): Promise<{
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | number | null;
  readonly stdout: string;
  readonly stderr: string;
}> {
  return await runBunProcessAsync(
    [process.execPath, "-e", script],
    "Bun eval",
    options,
  );
}

function coverageFreeBunTestConfig(): string {
  const repositoryConfig = readRecord(
    Bun.TOML.parse(readFileSync(join(root, "bunfig.toml"), "utf8")),
    "bunfig.toml",
  );
  const testTable = readRecord(repositoryConfig["test"], "bunfig.toml [test]");
  const lines = ["[test]", "coverage = false"];
  for (const [key, value] of Object.entries(testTable)) {
    if (key.startsWith("coverage")) continue;
    if (key === "preload") {
      const preload = readStringArray(value, "bunfig.toml [test].preload");
      lines.push(
        `preload = ${JSON.stringify(preload.map((path) => resolve(root, path)))}`,
      );
      continue;
    }
    if (!["string", "number", "boolean"].includes(typeof value)) {
      throw new Error(
        `bunfig.toml [test].${key} is not a string, number or boolean, so the nested bun test config cannot copy it. Repair: teach coverageFreeBunTestConfig in tests/support/wiki.ts to write ${key}, then run tests/evidence-show-process-run.test.ts again.`,
      );
    }
    lines.push(`${key} = ${JSON.stringify(value)}`);
  }
  const configPath = join(testFolder("nested-bun-test-config-"), "bunfig.toml");
  writeFileSync(configPath, `${lines.join("\n")}\n`);
  return configPath;
}

export async function runBunTestAsync(
  args: readonly string[],
  options: RunBunEvalOptions = {},
): Promise<{
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | number | null;
  readonly stdout: string;
  readonly stderr: string;
}> {
  return await runBunProcessAsync(
    [
      process.execPath,
      "test",
      `--config=${coverageFreeBunTestConfig()}`,
      ...args,
    ],
    "Bun test",
    options,
  );
}

export async function runBunScriptAsync(
  scriptPath: string,
  args: readonly string[] = [],
  options: RunBunEvalOptions = {},
): Promise<{
  readonly exitCode: number | null;
  readonly signalCode: NodeJS.Signals | number | null;
  readonly stdout: string;
  readonly stderr: string;
}> {
  return await runBunProcessAsync(
    [process.execPath, "run", scriptPath, ...args],
    `Bun script (${scriptPath})`,
    options,
  );
}

export function makeNamedPipe(
  pipePath: string,
  timeoutMilliseconds = commandTimeoutMilliseconds,
): void {
  const created = Bun.spawnSync(["mkfifo", pipePath], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: timeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  if (created.exitedDueToTimeout) {
    throw new Error(
      `mkfifo timed out after ${String(timeoutMilliseconds)} ms for ${pipePath}`,
    );
  }
  if (created.exitCode !== 0) {
    throw new Error(
      `mkfifo failed for ${pipePath}: ${created.stderr.toString()}`,
    );
  }
}

export function fingerprint(folder: string): string {
  const walk = (path: string): string[] =>
    readdirSync(path)
      .sort()
      .flatMap((name) => {
        const child = join(path, name);
        return statSync(child).isDirectory()
          ? walk(child)
          : [
              `${child}:${createHash("sha256").update(readFileSync(child)).digest("hex")}`,
            ];
      });
  return walk(folder).join("\n");
}

export const personTemplate = `---
type: entity
title: "{{title}}"
status: active
created: "{{date}}"
updated: "{{date}}"
tags: [vault-pilot]
record_id: ""
family: person
aliases: []
contact_sources: []
---

# {{title}}

## Context

<!-- Say who this person is to the wiki's owner and why the record exists, in one or two sentences. -->

## Facts

<!-- One supported fact per line, each linked to its evidence. Omit this section if empty. -->

## Current relationship context

<!-- At most three claims that matter for a decision. Give each an "As of" date, one provenance label (Confirmed fact, Owner's report or Approved interpretation) and a link. Omit this section if empty. -->

## Open questions

<!-- Details that are unverified, in conflict or of unclear origin. Say what is not recorded. Omit this section if empty. -->

## Evidence

<!-- Link the original evidence for the retained facts. -->
`;
