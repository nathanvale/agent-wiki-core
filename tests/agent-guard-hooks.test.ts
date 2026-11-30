import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  createLocalWiki,
  expectedAgentGuardMissingWikiRootMessageOracle,
  expectedAgentGuardUnreadableRequestMessageOracle,
  expectFixedRefusalMessage,
  fixtureFamilyTable,
  fixtureNoteContent,
  withTempFolder,
} from "./support/agent-guard.ts";
import {
  parseJsonRecord,
  readObject,
  readRecordArray,
  readString,
} from "./support/json.ts";
import {
  commandTimeoutMilliseconds,
  fingerprint,
  root,
  testTimeoutForCommands,
  writeWikiFiles,
} from "./support/wiki.ts";

const claudeHookPath = join(
  root,
  "examples/agent-guard/claude-pre-tool-use.ts",
);
const claudeSettingsPath = join(
  root,
  "examples/agent-guard/claude-settings.json",
);

const recordedClaudeCodeVersion = "2.1.x";

function recordedPreToolUseRequest(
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

function minimalPreToolUseRequest(toolName: string, filePath: string): string {
  return JSON.stringify({
    tool_name: toolName,
    tool_input: { file_path: filePath },
  });
}

type HookRun = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

function runHookCommand(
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
  });
  if (run.exitedDueToTimeout) {
    throw new Error(
      `Claude PreToolUse hook timed out after ${String(commandTimeoutMilliseconds)} ms.`,
    );
  }
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

function runClaudeHook(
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

function shippedSettingsCommand(): string {
  const settings = parseJsonRecord(
    readFileSync(claudeSettingsPath, "utf8"),
    "examples/agent-guard/claude-settings.json",
  );
  const hooks = readObject(
    settings["hooks"],
    "claude-settings.hooks",
    (record) => record,
  );
  const commands = readRecordArray(
    hooks["PreToolUse"],
    "claude-settings.hooks.PreToolUse",
    (entry, entryPath) => {
      const [command, ...extraCommands] = readRecordArray(
        entry["hooks"],
        `${entryPath}.hooks`,
        (hook, hookPath) => readString(hook["command"], `${hookPath}.command`),
      );
      if (command === undefined || extraCommands.length > 0) {
        throw new Error(`${entryPath}.hooks must hold exactly one command.`);
      }
      return command;
    },
  );
  expect(commands).toHaveLength(1);
  return commands[0] ?? "";
}

function installClaudeHook(
  wikiRoot: string,
  options: { readonly withPackage: boolean },
): void {
  const hookFolder = join(wikiRoot, ".claude/hooks");
  mkdirSync(hookFolder, { recursive: true });
  copyFileSync(claudeHookPath, join(hookFolder, "agent-guard.ts"));
  const packageFolder = join(wikiRoot, "node_modules");
  mkdirSync(packageFolder, { recursive: true });
  if (options.withPackage) {
    symlinkSync(root, join(packageFolder, "agent-wiki-core"), "dir");
  }
}

function runShippedSettingsCommand(
  projectDir: string,
  cwd: string,
  stdinPayload: string,
): HookRun {
  return runHookCommand(
    ["/bin/sh", "-c", shippedSettingsCommand()],
    stdinPayload,
    {
      cwd,
      env: {
        ...process.env,
        PATH: `${dirname(process.execPath)}:${process.env["PATH"] ?? ""}`,
        CLAUDE_PROJECT_DIR: projectDir,
      },
    },
  );
}

describe("Claude Code PreToolUse hook example", () => {
  test(
    "refuses note, weekly-log, and link writes with exit 2 and allows drafts and Read without leaking note content",
    () => {
      withTempFolder("agent-guard-claude-hook-", (wikiRoot) => {
        createLocalWiki(wikiRoot);
        symlinkSync(
          join(wikiRoot, "README.md"),
          join(wikiRoot, "wiki/people/link.md"),
        );
        const before = fingerprint(wikiRoot);
        const outputs: string[] = [];

        const refusedPayloads = [
          recordedPreToolUseRequest(
            "Edit",
            join(wikiRoot, "wiki/people/ada.md"),
            wikiRoot,
          ),
          recordedPreToolUseRequest(
            "Write",
            join(wikiRoot, "wiki/people/new-person.md"),
            wikiRoot,
          ),
          minimalPreToolUseRequest(
            "Write",
            join(wikiRoot, "weekly-log/2026.md"),
          ),
          minimalPreToolUseRequest(
            "Write",
            join(wikiRoot, "wiki/people/link.md"),
          ),
        ];

        withTempFolder("agent-guard-claude-loop-", (outsideDir) => {
          symlinkSync(outsideDir, join(outsideDir, "hop"), "dir");
          const hopLimitResult = runClaudeHook(
            wikiRoot,
            minimalPreToolUseRequest(
              "Write",
              join(outsideDir, `${"hop/".repeat(41)}outside.md`),
            ),
          );
          expect(hopLimitResult.exitCode).toBe(2);
          expect(hopLimitResult.stdout).toBe("");
          expectFixedRefusalMessage(hopLimitResult.stderr.trim());
        });

        for (const payload of refusedPayloads) {
          const result = runClaudeHook(wikiRoot, payload);
          expect(result.exitCode).toBe(2);
          expect(result.stdout).toBe("");
          expectFixedRefusalMessage(result.stderr.trim());
          outputs.push(result.stdout, result.stderr);
        }

        const allowedPayloads = [
          recordedPreToolUseRequest(
            "Write",
            join(wikiRoot, "drafts/chapter.md"),
            wikiRoot,
          ),
          recordedPreToolUseRequest(
            "Read",
            join(wikiRoot, "wiki/people/ada.md"),
            wikiRoot,
          ),
        ];

        for (const payload of allowedPayloads) {
          const result = runClaudeHook(wikiRoot, payload);
          expect(result.exitCode).toBe(0);
          expect(result.stdout).toBe("");
          expect(result.stderr).toBe("");
          outputs.push(result.stdout, result.stderr);
        }

        const combinedOutput = outputs.join("\n");
        for (const line of fixtureNoteContent.split("\n")) {
          const trimmed = line.trim();
          if (trimmed === "" || trimmed === "---") continue;
          expect(combinedOutput).not.toContain(trimmed);
        }
        expect(fingerprint(wikiRoot)).toBe(before);
      });
    },
    testTimeoutForCommands(6),
  );

  test(
    "fails closed with exit 2 on unparsable, oversized, and target-less requests",
    () => {
      withTempFolder("agent-guard-claude-bad-", (wikiRoot) => {
        createLocalWiki(wikiRoot);

        const invalidPayloads = [
          "{not-json",
          JSON.stringify({
            tool_name: "Write",
            tool_input: {
              file_path: join(wikiRoot, "README.md"),
              content: "x".repeat(70 * 1024),
            },
          }),
          JSON.stringify({ tool_name: "Write", tool_input: {} }),
          JSON.stringify({
            tool_name: "Write",
            tool_input: { file_path: "wiki/people/ada\0.md" },
          }),
        ];

        for (const payload of invalidPayloads) {
          const result = runClaudeHook(wikiRoot, payload);
          expect(result.exitCode).toBe(2);
          expect(result.stdout).toBe("");
          expect(result.stderr.trim()).toBe(
            expectedAgentGuardUnreadableRequestMessageOracle,
          );
          expect(result.stderr).toContain("Refused by agent guard");
          expect(result.stderr).toContain("could not read the request");
        }
      });
    },
    testTimeoutForCommands(3),
  );

  test(
    "expands a leading ~/ to the home folder and refuses any other leading ~",
    () => {
      withTempFolder("agent-guard-claude-home-", (homeFolder) => {
        const wikiRoot = join(homeFolder, "family-wiki");
        createLocalWiki(wikiRoot);
        const env = { ...process.env, HOME: homeFolder };

        for (const tildePath of [
          "~/family-wiki/wiki/people/ada.md",
          "~/family-wiki/weekly-log/2026.md",
        ]) {
          const refused = runClaudeHook(
            wikiRoot,
            minimalPreToolUseRequest("Write", tildePath),
            env,
          );
          expect(refused.exitCode).toBe(2);
          expectFixedRefusalMessage(refused.stderr.trim());
        }

        const otherUser = runClaudeHook(
          wikiRoot,
          minimalPreToolUseRequest("Write", "~someone/wiki/people/ada.md"),
          env,
        );
        expect(otherUser.exitCode).toBe(2);
        expect(otherUser.stderr.trim()).toBe(
          expectedAgentGuardUnreadableRequestMessageOracle,
        );

        const draft = runClaudeHook(
          wikiRoot,
          minimalPreToolUseRequest("Write", "~/family-wiki/drafts/chapter.md"),
          env,
        );
        expect(draft.exitCode).toBe(0);
        expect(draft.stderr).toBe("");
      });
    },
    testTimeoutForCommands(4),
  );

  test(
    "refuses every write when the hook is given no wiki root",
    () => {
      withTempFolder("agent-guard-claude-no-root-", (wikiRoot) => {
        createLocalWiki(wikiRoot);
        for (const wikiRootArguments of [[], [""]]) {
          const result = runHookCommand(
            [process.execPath, "run", claudeHookPath, ...wikiRootArguments],
            minimalPreToolUseRequest(
              "Write",
              join(wikiRoot, "drafts/chapter.md"),
            ),
            { cwd: wikiRoot },
          );
          expect(result.exitCode).toBe(2);
          expect(result.stderr.trim()).toBe(
            expectedAgentGuardMissingWikiRootMessageOracle,
          );
        }
      });
    },
    testTimeoutForCommands(2),
  );

  test(
    "the shipped settings command guards from a subfolder and a nested wiki-shaped folder, and blocks when the package is missing",
    () => {
      withTempFolder("agent-guard-claude-settings-", (wikiRoot) => {
        createLocalWiki(wikiRoot);
        installClaudeHook(wikiRoot, { withPackage: true });
        const nestedWiki = join(wikiRoot, "drafts/nested");
        writeWikiFiles(nestedWiki, {
          "family-table.json": fixtureFamilyTable,
          "wiki/people/other.md": "# Other\n",
        });

        for (const cwd of [
          wikiRoot,
          join(wikiRoot, "wiki/people"),
          join(wikiRoot, "src"),
          nestedWiki,
        ]) {
          const refused = runShippedSettingsCommand(
            wikiRoot,
            cwd,
            minimalPreToolUseRequest(
              "Edit",
              join(wikiRoot, "wiki/people/ada.md"),
            ),
          );
          expect(refused.exitCode).toBe(2);
          expectFixedRefusalMessage(refused.stderr.trim());

          const allowed = runShippedSettingsCommand(
            wikiRoot,
            cwd,
            minimalPreToolUseRequest(
              "Write",
              join(wikiRoot, "drafts/chapter.md"),
            ),
          );
          expect(allowed.exitCode).toBe(0);
          expect(allowed.stderr).toBe("");
        }
      });

      withTempFolder("agent-guard-claude-no-package-", (wikiRoot) => {
        createLocalWiki(wikiRoot);
        installClaudeHook(wikiRoot, { withPackage: false });
        const result = runShippedSettingsCommand(
          wikiRoot,
          join(wikiRoot, "wiki"),
          minimalPreToolUseRequest(
            "Write",
            join(wikiRoot, "drafts/chapter.md"),
          ),
        );
        expect(result.exitCode).toBe(2);
        expect(result.stderr).not.toBe("");
      });
    },
    testTimeoutForCommands(9),
  );

  test("example settings register the PreToolUse hook for Write and Edit only", () => {
    const settings = parseJsonRecord(
      readFileSync(claudeSettingsPath, "utf8"),
      "examples/agent-guard/claude-settings.json",
    );
    const hooks = readObject(
      settings["hooks"],
      "claude-settings.hooks",
      (record) => record,
    );
    const matchers = readRecordArray(
      hooks["PreToolUse"],
      "claude-settings.hooks.PreToolUse",
      (entry, entryPath) =>
        readString(entry["matcher"], `${entryPath}.matcher`),
    );
    expect(matchers).toEqual(["Write|Edit"]);
    const matcher = matchers[0] ?? "";
    const pattern = new RegExp(`^(?:${matcher})$`);
    expect(pattern.test("Write")).toBe(true);
    expect(pattern.test("Edit")).toBe(true);
    expect(pattern.test("Read")).toBe(false);
    expect(pattern.test("Bash")).toBe(false);
  });
});
