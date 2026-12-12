import { expect } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { captureByteLimit, refusePastCaptureLimit } from "./process-output.ts";
import { testFolder } from "./test-folder.ts";
import { commandTimeoutMilliseconds, root, writeWikiFiles } from "./wiki.ts";

export const claudeHookPath = join(
  root,
  "examples/agent-guard/claude-pre-tool-use.ts",
);

const recordedClaudeCodeVersion = "2.1.x";

export type HookRun = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

export function recordedPreToolUseRequest(
  toolName: string,
  filePath: string,
  cwd: string,
): string {
  return JSON.stringify({
    session_id: `fixture-session-${recordedClaudeCodeVersion}`,
    transcript_path: join(cwd, "transcript.jsonl"),
    cwd,
    permission_mode: "default",
    hook_event_name: "PreToolUse",
    tool_name: toolName,
    tool_input: {
      file_path: filePath,
      content: "replacement text",
    },
    tool_use_id: "toolu_fixture_01",
  });
}

export function minimalPreToolUseRequest(
  toolName: string,
  filePath: string,
): string {
  return JSON.stringify({
    tool_name: toolName,
    tool_input: { file_path: filePath },
  });
}

export function runHookCommand(
  command: readonly string[],
  stdinPayload: string,
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  } = {},
): HookRun {
  const run = Bun.spawnSync([...command], {
    cwd: options.cwd ?? root,
    env: options.env ?? process.env,
    stdin: new TextEncoder().encode(stdinPayload),
    stdout: "pipe",
    stderr: "pipe",
    timeout: commandTimeoutMilliseconds,
    killSignal: "SIGKILL",
    maxBuffer: captureByteLimit,
  });
  if (run.exitedDueToTimeout) {
    throw new Error(
      `Claude PreToolUse hook timed out after ${String(commandTimeoutMilliseconds)} ms.`,
    );
  }
  refusePastCaptureLimit(run, "Claude PreToolUse hook");
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

export function runClaudeHook(
  wikiRoot: string,
  stdinPayload: string,
  env?: Readonly<Record<string, string | undefined>>,
): HookRun {
  return runHookCommand(
    [process.execPath, "run", claudeHookPath, wikiRoot],
    stdinPayload,
    env === undefined ? {} : { env },
  );
}

export function mountPointOf(folder: string): string {
  const run = Bun.spawnSync(["df", "-P", folder], {
    cwd: root,
    env: { ...process.env },
    stdout: "pipe",
    stderr: "pipe",
    timeout: commandTimeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  if (run.exitedDueToTimeout) {
    throw new Error(
      `df -P ${folder} timed out after ${String(commandTimeoutMilliseconds)} ms.`,
    );
  }
  if (run.exitCode !== 0) {
    throw new Error(
      `df -P ${folder} failed (exit=${String(run.exitCode)}): ${run.stderr.toString()}`,
    );
  }
  const lastLine = run.stdout.toString().trim().split("\n").at(-1) ?? "";
  return lastLine.split(/\s+/).slice(5).join(" ");
}

export const expectedAgentGuardRefusalMessageOracle =
  "Refused by agent guard: this file is a wiki note or the weekly log and is written only through the wiki's command-line tool. Repair: run the tool with --help and use the route for this change. Only commands write a note's Relationship section (chapter apply from an audited draft file, or chapter apply --repair for a broken approved chapter). The weekly log is written only by weekly-log apply from an audited draft file. My notes is the owner's and is never edited directly by an agent; use a mounted append route when available, otherwise stop and report the missing route. If no route fits, stop and report the missing route. Do not write the file another way.";

export const expectedAgentGuardUnreadableRequestMessageOracle =
  "Refused by agent guard: the guard could not read the request. Check the hook input and retry.";

export const expectedAgentGuardMissingWikiRootMessageOracle =
  "Refused by agent guard: the hook was not given a wiki root. Pass the wiki root as the hook's first argument, as the example settings do.";

export const fixtureNoteContent = [
  "---",
  "family: person",
  'title: "Ada Lovelace"',
  'summary: "Mathematician."',
  'created: "2026-11-01"',
  "tags: [example-wiki]",
  "---",
  "",
  "# Ada Lovelace",
  "",
  "Unique fixture sentence: analytical engine sentinel 918273.",
  "",
].join("\n");

export const fixtureFamilyTable = JSON.stringify(
  {
    baseTag: "example-wiki",
    tagLimit: 5,
    discoveryTags: [],
    familyFreeFolders: ["inbox"],
    reservedFamilies: {},
    renames: [],
    families: {},
  },
  null,
  2,
);

export function withTempFolder(
  prefix: string,
  run: (folder: string) => void,
): void {
  const folder = testFolder(prefix);
  try {
    run(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

export function createLocalWiki(folder: string): void {
  writeWikiFiles(folder, {
    "family-table.json": fixtureFamilyTable,
    "people-list.json": "[]\n",
    "archetypes.json": "{}\n",
    "templates/person.md": "# Person template\n",
    "wiki/people/ada.md": fixtureNoteContent,
    "wiki/inbox/waiting.md": "# Waiting note\n",
    "wiki/attachments/diagram.png": "png-bytes",
    "weekly-log/2026.md": "# 2026\n",
    "src/index.ts": "export const ok = true;\n",
    "README.md": "# Example wiki\n",
  });
}

export function expectFixedRefusalMessage(text: string): void {
  expect(text).toBe(expectedAgentGuardRefusalMessageOracle);
  expect(text).toContain("Repair:");
  expect(text).toContain("wiki note");
  expect(text).toContain("weekly log");
  expect(text).toContain("--help");
  expect(text).toContain("chapter apply --repair");
  expect(text).toContain("weekly-log apply");
  expect(text).toContain("My notes");
  expect(text).toContain("stop and report");
  expect(text).toContain("Do not write the file another way");
  expect(text).not.toContain("analytical engine sentinel");
}

export function assertNoNoteContentLeaked(text: string): void {
  for (const line of fixtureNoteContent.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed === "---") continue;
    expect(text).not.toContain(trimmed);
  }
}
