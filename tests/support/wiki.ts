import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  commandTimeoutMilliseconds,
  testTimeoutBufferMilliseconds,
} from "../../scripts/test-run.ts";
import { readNullableRecord, readNullableString, readString } from "./json.ts";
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
  const command = ["bun", cliPath, ...args];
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
  });
  if (run.exitedDueToTimeout) {
    throw new Error(
      `Command timed out after ${String(timeoutMilliseconds)} ms: ${command.join(" ")}`,
    );
  }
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
): { readonly exitCode: number; readonly stdout: string } {
  const run = spawnCliPlain(cliPath, [...args, "--json"], options);
  if (run.stdout.trim() === "") {
    throw new Error(
      `Expected JSON stdout, got exit=${String(run.exitCode)} stderr=${run.stderr}`,
    );
  }
  return { exitCode: run.exitCode, stdout: run.stdout };
}

export function spawnCoreCliJson(
  args: readonly string[],
  options: SpawnCliOptions = {},
): { readonly exitCode: number; readonly stdout: string } {
  return spawnCliJson(join(root, "src/cli.ts"), args, options);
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
