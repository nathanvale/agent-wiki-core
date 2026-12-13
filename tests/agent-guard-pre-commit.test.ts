import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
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
  expectFixedRefusalMessage,
  fixtureFamilyTable,
  fixtureNoteContent,
  runHookCommand,
  withTempFolder,
} from "./support/agent-guard.ts";
import {
  gitTimeoutMilliseconds,
  runGitCommand,
} from "./support/git-command.ts";
import { git, gitFixture } from "./support/git-fixture.ts";
import {
  root,
  testTimeoutForCommands,
  writeWikiFiles,
} from "./support/wiki.ts";

const preCommitShellHookPath = join(root, "examples/agent-guard/pre-commit");
const preCommitHookPath = join(root, "examples/agent-guard/pre-commit.ts");

const expectedHarnessMarkersOracle: readonly string[] = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "ANTIGRAVITY_AGENT",
  "CODEX_SANDBOX",
  "CODEX_THREAD_ID",
];

const expectedWikiCommandMarkerOracle = "WIKI_COMMAND_WRITE";

const caseInsensitivePlatform =
  process.platform === "darwin" || process.platform === "win32";

function runGitCommit(
  repoRoot: string,
  message: string,
  envOverrides: Readonly<Record<string, string>> = {},
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  return runGitCommand(repoRoot, ["commit", "--quiet", "-m", message], {
    omit: [...expectedHarnessMarkersOracle, expectedWikiCommandMarkerOracle],
    omitGitPrefix: true,
    env: envOverrides,
  });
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

        for (const marker of expectedHarnessMarkersOracle) {
          const refused = runGitCommit(repoRoot, "agent note edit", {
            [marker]: "1",
          });
          expect(refused.exitCode, refused.stderr).not.toBe(0);
          expectFixedRefusalMessage(refused.stderr.trim());
        }

        const withCommandMarker = runGitCommit(repoRoot, "wiki command edit", {
          [agentHarnessMarkers[0]]: "1",
          [wikiCommandMarker]: "1",
        });
        expect(withCommandMarker.exitCode, withCommandMarker.stderr).toBe(0);

        writeFileSync(
          join(repoRoot, "weekly-log/2026.md"),
          "# 2026\n\n- 2026-11-30 entry\n",
        );
        git(repoRoot, "add", "--", "weekly-log/2026.md");
        const refusedLog = runGitCommit(repoRoot, "agent log edit", {
          [agentHarnessMarkers[0]]: "1",
        });
        expect(refusedLog.exitCode, refusedLog.stderr).not.toBe(0);
        expectFixedRefusalMessage(refusedLog.stderr.trim());

        const ownerCommit = runGitCommit(repoRoot, "owner log edit");
        expect(ownerCommit.exitCode, ownerCommit.stderr).toBe(0);

        writeFileSync(join(repoRoot, "README.md"), "# Updated wiki readme\n");
        git(repoRoot, "add", "--", "README.md");
        const nonNoteCommit = runGitCommit(repoRoot, "agent readme edit", {
          [agentHarnessMarkers[0]]: "1",
        });
        expect(nonNoteCommit.exitCode, nonNoteCommit.stderr).toBe(0);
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
            const initialCommit = runGitCommit(repoRoot, "initial");
            expect(initialCommit.exitCode, initialCommit.stderr).toBe(0);

            testCase.prepare(repoRoot, outsideDir);
            const result = runGitCommit(repoRoot, testCase.name, {
              CLAUDECODE: "1",
            });
            expect(result.exitCode, result.stderr).not.toBe(0);
            expectFixedRefusalMessage(result.stderr.trim());
          } finally {
            rmSync(repoRoot, { recursive: true, force: true });
          }
        }
      });
    },
    testTimeoutForCommands(24, gitTimeoutMilliseconds),
  );

  test(
    "refuses a staged note after the working wiki folder is removed, with an unborn HEAD and with a HEAD that has no wiki folder",
    () => {
      const cases: readonly {
        readonly name: string;
        readonly commitInitialLayout: boolean;
        readonly notesFolder: string;
      }[] = [
        {
          name: "unborn HEAD",
          commitInitialLayout: false,
          notesFolder: "wiki",
        },
        {
          name: "HEAD without wiki",
          commitInitialLayout: true,
          notesFolder: "wiki",
        },
        ...(caseInsensitivePlatform
          ? [
              {
                name: "differently cased notes folder",
                commitInitialLayout: false,
                notesFolder: "Wiki",
              },
            ]
          : []),
      ];

      for (const testCase of cases) {
        const repoRoot = gitFixture("agent-guard-pre-commit-index-");
        try {
          writeWikiFiles(repoRoot, {
            "family-table.json": fixtureFamilyTable,
            "README.md": "# Example wiki\n",
          });
          installPreCommitHook(repoRoot);
          if (testCase.commitInitialLayout) {
            git(repoRoot, "add", "--", "family-table.json", "README.md");
            const initialCommit = runGitCommit(repoRoot, "initial");
            expect(initialCommit.exitCode, initialCommit.stderr).toBe(0);
          }

          const stagedNote = `${testCase.notesFolder}/people/note.md`;
          writeWikiFiles(repoRoot, { [stagedNote]: fixtureNoteContent });
          git(repoRoot, "add", "--", stagedNote);
          rmSync(join(repoRoot, testCase.notesFolder), {
            recursive: true,
            force: true,
          });

          const result = runGitCommit(repoRoot, testCase.name, {
            CLAUDECODE: "1",
          });
          expect(result.exitCode, result.stderr).not.toBe(0);
          expectFixedRefusalMessage(result.stderr.trim());
        } finally {
          rmSync(repoRoot, { recursive: true, force: true });
        }
      }
    },
    testTimeoutForCommands(9, gitTimeoutMilliseconds),
  );

  test(
    "refuses a staged unfiled note and ignores WIKI_COMMAND_WRITE in repo-root .env while honoring the real environment",
    () => {
      const repoRoot = gitFixture("agent-guard-pre-commit-env-");
      try {
        setupGuardedGitWiki(repoRoot);
        writeFileSync(
          join(repoRoot, ".env"),
          `${expectedWikiCommandMarkerOracle}=1\n`,
        );
        writeFileSync(
          join(repoRoot, "wiki/inbox/waiting.md"),
          "# Waiting note\n\nAgent edit.\n",
        );
        git(repoRoot, "add", "--", "wiki/inbox/waiting.md");

        const refusedFromDotEnv = runGitCommit(repoRoot, "agent unfiled edit", {
          CLAUDECODE: "1",
        });
        expect(refusedFromDotEnv.exitCode, refusedFromDotEnv.stderr).not.toBe(
          0,
        );
        expectFixedRefusalMessage(refusedFromDotEnv.stderr.trim());

        const allowedFromRealEnv = runGitCommit(
          repoRoot,
          "command unfiled edit",
          {
            CLAUDECODE: "1",
            [expectedWikiCommandMarkerOracle]: "1",
          },
        );
        expect(allowedFromRealEnv.exitCode, allowedFromRealEnv.stderr).toBe(0);
      } finally {
        rmSync(repoRoot, { recursive: true, force: true });
      }
    },
    testTimeoutForCommands(6, gitTimeoutMilliseconds),
  );

  test(
    "fails closed with exit 1 and stderr when git exits non-zero or dies by signal",
    () => {
      const cases: readonly {
        readonly name: string;
        readonly script: string;
        readonly expectedCause: string;
      }[] = [
        {
          name: "non-zero exit",
          script: "#!/bin/sh\nexit 7\n",
          expectedCause: "exited with code 7",
        },
        {
          name: "SIGKILL",
          script: "#!/bin/sh\nkill -9 $$\n",
          expectedCause: "terminated by signal SIGKILL",
        },
        {
          name: "SIGTERM",
          script: "#!/bin/sh\nkill -TERM $$\n",
          expectedCause: "terminated by signal SIGTERM",
        },
      ];

      withTempFolder("agent-guard-fake-git-", (fakeBin) => {
        const repoRoot = gitFixture("agent-guard-pre-commit-gitfail-");
        try {
          setupGuardedGitWiki(repoRoot);
          const fakeGitPath = join(fakeBin, "git");
          const hookPath = join(repoRoot, ".git/hooks/pre-commit");
          const cleanEnv = Object.fromEntries(
            Object.entries(process.env).filter(
              ([key]) =>
                !expectedHarnessMarkersOracle.includes(key) &&
                key !== expectedWikiCommandMarkerOracle,
            ),
          );

          for (const testCase of cases) {
            writeFileSync(fakeGitPath, testCase.script);
            chmodSync(fakeGitPath, 0o755);

            const run = runHookCommand([hookPath], "", {
              cwd: repoRoot,
              env: {
                ...cleanEnv,
                PATH: `${fakeBin}:${dirname(process.execPath)}:${process.env["PATH"] ?? ""}`,
                CLAUDECODE: "1",
              },
            });
            expect(run.exitCode, run.stderr).toBe(1);
            expect(run.stderr).toContain("Refused by agent guard:");
            expect(run.stderr).toContain(testCase.expectedCause);
            expect(run.stderr).toContain("Repair:");
          }
        } finally {
          rmSync(repoRoot, { recursive: true, force: true });
        }
      });
    },
    testTimeoutForCommands(6, gitTimeoutMilliseconds),
  );
});
