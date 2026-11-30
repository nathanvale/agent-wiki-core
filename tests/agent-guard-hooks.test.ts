import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  agentHarnessMarkers,
  wikiCommandMarker,
} from "../src/agent-guard/index.ts";
import {
  createLocalWiki,
  expectedAgentGuardUnreadableRequestMessageOracle,
  expectFixedRefusalMessage,
  fixtureFamilyTable,
  fixtureNoteContent,
  withTempFolder,
} from "./support/agent-guard.ts";
import {
  git,
  gitFixture,
  gitFixtureEnv,
  gitTimeoutMilliseconds,
} from "./support/git-fixture.ts";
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
const preCommitShellHookPath = join(root, "examples/agent-guard/pre-commit");
const preCommitHookPath = join(root, "examples/agent-guard/pre-commit.ts");

const recordedClaudeCodeVersion = "2.1.x";

const expectedHarnessMarkersOracle: readonly string[] = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "ANTIGRAVITY_AGENT",
  "CODEX_SANDBOX",
];

const expectedWikiCommandMarkerOracle = "WIKI_COMMAND_WRITE";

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

function runClaudeHook(
  wikiRoot: string,
  stdinPayload: string,
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const run = Bun.spawnSync(
    [process.execPath, "run", claudeHookPath, wikiRoot],
    {
      cwd: root,
      stdin: new TextEncoder().encode(stdinPayload),
      stdout: "pipe",
      stderr: "pipe",
      timeout: commandTimeoutMilliseconds,
      killSignal: "SIGKILL",
    },
  );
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

function runGitCommit(
  repoRoot: string,
  message: string,
  envOverrides: Readonly<Record<string, string>> = {},
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const run = Bun.spawnSync(["git", "commit", "--quiet", "-m", message], {
    cwd: repoRoot,
    env: gitFixtureEnv({
      omit: [...expectedHarnessMarkersOracle, expectedWikiCommandMarkerOracle],
      omitGitPrefix: true,
      overrides: envOverrides,
    }),
    stdout: "pipe",
    stderr: "pipe",
    timeout: gitTimeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  if (run.exitedDueToTimeout) {
    throw new Error(
      `git commit timed out after ${String(gitTimeoutMilliseconds)} ms.`,
    );
  }
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
}

function installPreCommitHook(repoRoot: string): void {
  const coreLinkTarget = join(repoRoot, "node_modules/agent-wiki-core");
  mkdirSync(dirname(coreLinkTarget), { recursive: true });
  symlinkSync(root, coreLinkTarget, "dir");

  const installedHook = join(repoRoot, ".git/hooks/pre-commit");
  copyFileSync(preCommitShellHookPath, installedHook);
  copyFileSync(preCommitHookPath, join(repoRoot, ".git/hooks/pre-commit.ts"));
  chmodSync(installedHook, 0o755);
}

function setupGuardedGitWiki(repoRoot: string): void {
  createLocalWiki(repoRoot);
  installPreCommitHook(repoRoot);

  git(repoRoot, "add", "--", "README.md", "family-table.json");
  const initialCommit = runGitCommit(repoRoot, "initial");
  if (initialCommit.exitCode !== 0) {
    throw new Error(`Initial commit failed: ${initialCommit.stderr}`);
  }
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

describe("Git pre-commit hook example", () => {
  test("exports the expected harness markers and wiki command marker from one owner", () => {
    expect<readonly string[]>([...agentHarnessMarkers]).toEqual([
      ...expectedHarnessMarkersOracle,
    ]);
    expect(wikiCommandMarker).toBe(expectedWikiCommandMarkerOracle);
  });

  test(
    "refuses staged notes and weekly-log changes when any harness marker is set, and passes with no marker, wiki command marker, or non-note changes",
    () => {
      const repoRoot = gitFixture("agent-guard-pre-commit-");
      try {
        setupGuardedGitWiki(repoRoot);

        writeFileSync(
          join(repoRoot, "wiki/people/ada.md"),
          `${fixtureNoteContent}\nAdded line.\n`,
        );
        git(repoRoot, "add", "--", "wiki/people/ada.md");

        for (const marker of agentHarnessMarkers) {
          const refused = runGitCommit(repoRoot, "agent note edit", {
            [marker]: "1",
          });
          expect(refused.exitCode).not.toBe(0);
          expectFixedRefusalMessage(refused.stderr.trim());
        }

        const withCommandMarker = runGitCommit(repoRoot, "wiki command edit", {
          [agentHarnessMarkers[0]]: "1",
          [wikiCommandMarker]: "1",
        });
        expect(withCommandMarker.exitCode).toBe(0);

        writeFileSync(
          join(repoRoot, "weekly-log/2026.md"),
          "# 2026\n\n- 2026-11-30 entry\n",
        );
        git(repoRoot, "add", "--", "weekly-log/2026.md");
        const refusedLog = runGitCommit(repoRoot, "agent log edit", {
          [agentHarnessMarkers[0]]: "1",
        });
        expect(refusedLog.exitCode).not.toBe(0);
        expectFixedRefusalMessage(refusedLog.stderr.trim());

        const ownerCommit = runGitCommit(repoRoot, "owner log edit");
        expect(ownerCommit.exitCode).toBe(0);

        writeFileSync(join(repoRoot, "README.md"), "# Updated wiki readme\n");
        git(repoRoot, "add", "--", "README.md");
        const nonNoteCommit = runGitCommit(repoRoot, "agent readme edit", {
          [agentHarnessMarkers[0]]: "1",
        });
        expect(nonNoteCommit.exitCode).toBe(0);
      } finally {
        rmSync(repoRoot, { recursive: true, force: true });
      }
    },
    testTimeoutForCommands(12, gitTimeoutMilliseconds),
  );

  test(
    "refuses staged note deletions, renames, wiki removal, wiki symlink replacement, and guarded links",
    () => {
      const cases: readonly {
        readonly name: string;
        readonly prepare: (repoRoot: string, outsideDir: string) => void;
      }[] = [
        {
          name: "rm last note",
          prepare: (repoRoot) => {
            git(repoRoot, "rm", "--", "wiki/people/ada.md");
          },
        },
        {
          name: "mv last note out of wiki",
          prepare: (repoRoot) => {
            mkdirSync(join(repoRoot, "drafts"), { recursive: true });
            git(repoRoot, "mv", "wiki/people/ada.md", "drafts/ada.md");
          },
        },
        {
          name: "rm -r wiki keeping family-table.json",
          prepare: (repoRoot) => {
            git(repoRoot, "rm", "-r", "--", "wiki");
          },
        },
        {
          name: "rm -r wiki and family-table.json",
          prepare: (repoRoot) => {
            git(repoRoot, "rm", "-r", "--", "wiki", "family-table.json");
          },
        },
        {
          name: "replace wiki with symlink",
          prepare: (repoRoot, outsideDir) => {
            rmSync(join(repoRoot, "wiki"), { recursive: true, force: true });
            symlinkSync(outsideDir, join(repoRoot, "wiki"), "dir");
            git(repoRoot, "add", "-A", "--", "wiki");
          },
        },
        {
          name: "stage symlink inside wiki",
          prepare: (repoRoot) => {
            symlinkSync(
              join(repoRoot, "README.md"),
              join(repoRoot, "wiki/people/link.txt"),
            );
            git(repoRoot, "add", "--", "wiki/people/link.txt");
          },
        },
      ];

      withTempFolder("agent-guard-pre-commit-outside-", (outsideDir) => {
        for (const testCase of cases) {
          const repoRoot = gitFixture("agent-guard-pre-commit-edge-");
          try {
            writeWikiFiles(repoRoot, {
              "family-table.json": fixtureFamilyTable,
              "wiki/people/ada.md": fixtureNoteContent,
              "README.md": "# Example wiki\n",
            });
            installPreCommitHook(repoRoot);
            git(
              repoRoot,
              "add",
              "--",
              "family-table.json",
              "wiki/people/ada.md",
              "README.md",
            );
            expect(runGitCommit(repoRoot, "initial").exitCode).toBe(0);

            testCase.prepare(repoRoot, outsideDir);
            const result = runGitCommit(repoRoot, testCase.name, {
              CLAUDECODE: "1",
            });
            expect(result.exitCode).not.toBe(0);
            expectFixedRefusalMessage(result.stderr.trim());
          } finally {
            rmSync(repoRoot, { recursive: true, force: true });
          }
        }
      });
    },
    testTimeoutForCommands(24, gitTimeoutMilliseconds),
  );
});
