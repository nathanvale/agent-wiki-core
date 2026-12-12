import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  linkSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { editDecision } from "../src/agent-guard/index.ts";
import type {
  EditDecision,
  EditRefusalReason,
} from "../src/agent-guard/index.ts";
import {
  assertNoNoteContentLeaked,
  createLocalWiki,
  expectedAgentGuardRefusalMessageOracle,
  expectFixedRefusalMessage,
  minimalPreToolUseRequest,
  recordedPreToolUseRequest,
  runClaudeHook,
  withTempFolder,
} from "./support/agent-guard.ts";
import { fingerprint, testTimeoutForCommands } from "./support/wiki.ts";

function expectedDecision(
  expected: "allowed" | EditRefusalReason,
): EditDecision {
  if (expected === "allowed") {
    return { kind: "allowed" };
  }
  return {
    kind: "refused",
    reason: expected,
    message: expectedAgentGuardRefusalMessageOracle,
  };
}

describe("agent guard link traversal and hard links", () => {
  test("refuses a symbolic link followed by .. when either lexical or real form lands on a note, weekly log, or guarded link", () => {
    withTempFolder("agent-guard-link-dotdot-", (wikiRoot) => {
      createLocalWiki(wikiRoot);
      withTempFolder("agent-guard-link-outside-", (outsideDir) => {
        const outsideChild = join(outsideDir, "nested");
        mkdirSync(outsideChild, { recursive: true });
        writeFileSync(join(outsideDir, "outside.md"), "# Outside\n");
        symlinkSync(outsideChild, join(wikiRoot, "link"), "dir");
        symlinkSync(
          join(wikiRoot, "wiki/people"),
          join(wikiRoot, "to-people"),
          "dir",
        );
        symlinkSync(
          join(outsideDir, "outside.md"),
          join(wikiRoot, "wiki/people/link-outside.md"),
        );

        const before = fingerprint(wikiRoot);

        for (const [candidate, expected] of [
          ["link/../wiki/people/ada.md", "note"],
          [`${wikiRoot}/link/../wiki/people/ada.md`, "note"],
          ["link/../wiki/people/not-yet.md", "note"],
          ["link/../wiki/inbox/waiting.md", "note"],
          ["link/../weekly-log/2026.md", "weekly-log"],
          ["link/../wiki/people/link-outside.md", "link"],
          ["to-people/../inbox/waiting.md", "note"],
          ["link/../README.md", "allowed"],
          ["link/../drafts/chapter.md", "allowed"],
          [`${wikiRoot}/link/../README.md`, "allowed"],
        ] as const) {
          expect(editDecision(wikiRoot, candidate)).toEqual(
            expectedDecision(expected),
          );
        }

        const aliasRoot = join(outsideDir, "wiki-alias");
        symlinkSync(wikiRoot, aliasRoot, "dir");
        expect(editDecision(aliasRoot, "link/../wiki/people/ada.md")).toEqual(
          expectedDecision("note"),
        );
        expect(
          editDecision(aliasRoot, `${aliasRoot}/link/../wiki/people/ada.md`),
        ).toEqual(expectedDecision("note"));
        expect(editDecision(aliasRoot, "link/../README.md")).toEqual(
          expectedDecision("allowed"),
        );

        expect(fingerprint(wikiRoot)).toBe(before);
      });
    });
  });

  test("refuses a hard link outside wiki/ or weekly-log/ that shares its device and inode with a guarded file", () => {
    withTempFolder("agent-guard-hard-link-", (wikiRoot) => {
      createLocalWiki(wikiRoot);
      const outsideInRoot = join(wikiRoot, "outside");
      mkdirSync(outsideInRoot, { recursive: true });

      withTempFolder("agent-guard-hard-outside-", (outsideDir) => {
        linkSync(
          join(wikiRoot, "wiki/people/ada.md"),
          join(outsideInRoot, "ada.md"),
        );
        symlinkSync(outsideDir, join(wikiRoot, "link"), "dir");
        linkSync(
          join(wikiRoot, "wiki/people/ada.md"),
          join(outsideDir, "ada-external.md"),
        );
        linkSync(
          join(wikiRoot, "wiki/people/ada.md"),
          join(outsideDir, "ada-plain.txt"),
        );
        linkSync(
          join(wikiRoot, "wiki/inbox/waiting.md"),
          join(outsideDir, "waiting-hard.md"),
        );
        linkSync(
          join(wikiRoot, "weekly-log/2026.md"),
          join(outsideDir, "weekly-log-hard.md"),
        );
        symlinkSync(
          join(outsideDir, "ada-external.md"),
          join(outsideDir, "symlink-to-hard.md"),
        );
        linkSync(
          join(wikiRoot, "README.md"),
          join(outsideDir, "readme-hard.md"),
        );
        linkSync(
          join(wikiRoot, "wiki/attachments/diagram.png"),
          join(outsideDir, "diagram-hard.png"),
        );

        const before = fingerprint(wikiRoot);

        for (const [candidate, expected] of [
          ["outside/ada.md", "note"],
          ["link/../outside/ada.md", "note"],
          [join(outsideInRoot, "ada.md"), "note"],
          [join(outsideDir, "ada-external.md"), "note"],
          [join(outsideDir, "ada-plain.txt"), "note"],
          [join(outsideDir, "waiting-hard.md"), "note"],
          [join(outsideDir, "symlink-to-hard.md"), "note"],
          [join(outsideDir, "weekly-log-hard.md"), "weekly-log"],
          [join(outsideDir, "readme-hard.md"), "allowed"],
          [join(outsideDir, "diagram-hard.png"), "allowed"],
        ] as const) {
          expect(editDecision(wikiRoot, candidate)).toEqual(
            expectedDecision(expected),
          );
        }

        expect(fingerprint(wikiRoot)).toBe(before);
      });
    });
  });

  test("generated path class across depths, link targets, and relative or absolute spellings matches independent oracle", () => {
    withTempFolder("agent-guard-class-", (wikiRoot) => {
      createLocalWiki(wikiRoot);
      withTempFolder("agent-guard-class-outside-", (outsideDir) => {
        const outsideDeep = join(outsideDir, "a/b/c");
        mkdirSync(outsideDeep, { recursive: true });
        mkdirSync(join(wikiRoot, "drafts/nested"), { recursive: true });
        const siblingDir = join(wikiRoot, "other/nested");
        mkdirSync(siblingDir, { recursive: true });

        const linkVariants = [
          { name: "link-outside", target: outsideDeep },
          { name: "link-sibling", target: siblingDir },
        ] as const;

        for (const variant of linkVariants) {
          symlinkSync(variant.target, join(wikiRoot, variant.name), "dir");
        }
        symlinkSync(
          join(wikiRoot, "wiki/people"),
          join(wikiRoot, "link-people"),
          "dir",
        );

        const targets = [
          { rel: "wiki/people/ada.md", expected: "note" },
          { rel: "wiki/inbox/waiting.md", expected: "note" },
          { rel: "wiki/people/future.md", expected: "note" },
          { rel: "weekly-log/2026.md", expected: "weekly-log" },
          { rel: "README.md", expected: "allowed" },
          { rel: "templates/person.md", expected: "allowed" },
        ] as const;

        const prefixes = [
          { segments: "", parents: ".." },
          { segments: "drafts/", parents: "../.." },
          { segments: "drafts/nested/", parents: "../../.." },
        ] as const;

        const before = fingerprint(wikiRoot);
        let checkedCases = 0;

        for (const variant of linkVariants) {
          for (const prefix of prefixes) {
            const linkLocation =
              prefix.segments === ""
                ? variant.name
                : `${prefix.segments}${variant.name}`;
            if (prefix.segments !== "") {
              const fullLinkPath = join(wikiRoot, linkLocation);
              symlinkSync(variant.target, fullLinkPath, "dir");
            }

            for (const target of targets) {
              const relativeSpell = `${linkLocation}/${prefix.parents}/${target.rel}`;
              const absoluteSpell = `${wikiRoot}/${relativeSpell}`;
              const expected = expectedDecision(target.expected);

              expect(editDecision(wikiRoot, relativeSpell)).toEqual(expected);
              expect(editDecision(wikiRoot, absoluteSpell)).toEqual(expected);
              checkedCases += 2;
            }
          }
        }

        expect(checkedCases).toBe(
          linkVariants.length * prefixes.length * targets.length * 2,
        );
        expect(editDecision(wikiRoot, "link-people/../README.md")).toEqual(
          expectedDecision("note"),
        );
        expect(
          editDecision(wikiRoot, `${wikiRoot}/link-people/../README.md`),
        ).toEqual(expectedDecision("note"));
        expect(fingerprint(wikiRoot)).toBe(before);
      });
    });
  });

  test(
    "Claude Code PreToolUse hook refuses link/../wiki/<note> and hard links to notes with exit 2 and no note content",
    () => {
      withTempFolder("agent-guard-hook-bypass-", (wikiRoot) => {
        createLocalWiki(wikiRoot);
        const outsideInRoot = join(wikiRoot, "outside");
        mkdirSync(outsideInRoot, { recursive: true });
        withTempFolder("agent-guard-hook-outside-", (outsideDir) => {
          const outsideChild = join(outsideDir, "nested");
          mkdirSync(outsideChild, { recursive: true });
          symlinkSync(outsideChild, join(wikiRoot, "link"), "dir");
          linkSync(
            join(wikiRoot, "wiki/people/ada.md"),
            join(outsideInRoot, "ada.md"),
          );
          linkSync(
            join(wikiRoot, "README.md"),
            join(outsideInRoot, "readme-hard.md"),
          );

          const before = fingerprint(wikiRoot);
          const outputs: string[] = [];

          const refusedPayloads = [
            recordedPreToolUseRequest(
              "Edit",
              "link/../wiki/people/ada.md",
              wikiRoot,
            ),
            recordedPreToolUseRequest(
              "Write",
              `${wikiRoot}/link/../wiki/people/ada.md`,
              wikiRoot,
            ),
            minimalPreToolUseRequest("Edit", "outside/ada.md"),
            recordedPreToolUseRequest(
              "Write",
              join(outsideInRoot, "ada.md"),
              wikiRoot,
            ),
          ];

          for (const payload of refusedPayloads) {
            const result = runClaudeHook(wikiRoot, payload);
            expect(result.exitCode, result.stderr).toBe(2);
            expect(result.stdout).toBe("");
            expectFixedRefusalMessage(result.stderr.trim());
            outputs.push(result.stdout, result.stderr);
          }

          const allowedPayloads = [
            recordedPreToolUseRequest(
              "Write",
              "link/../drafts/chapter.md",
              wikiRoot,
            ),
            minimalPreToolUseRequest("Write", "outside/readme-hard.md"),
          ];

          for (const payload of allowedPayloads) {
            const result = runClaudeHook(wikiRoot, payload);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toBe("");
            expect(result.stderr).toBe("");
            outputs.push(result.stdout, result.stderr);
          }

          assertNoNoteContentLeaked(outputs.join("\n"));
          expect(fingerprint(wikiRoot)).toBe(before);
        });
      });
    },
    testTimeoutForCommands(6),
  );

  test(
    "refuses with an inspection-failure message and Repair when a hard-link scan cannot inspect an unreadable guarded folder",
    () => {
      if (process.getuid?.() === 0) return;
      withTempFolder("agent-guard-unreadable-folder-", (wikiRoot) => {
        createLocalWiki(wikiRoot);
        const lockedSubfolder = join(wikiRoot, "wiki/locked");
        const noExecSubfolder = join(wikiRoot, "wiki/no-exec");
        const lockedLogSubfolder = join(wikiRoot, "weekly-log/locked");
        mkdirSync(lockedSubfolder);
        mkdirSync(noExecSubfolder);
        writeFileSync(join(noExecSubfolder, "entry.md"), "# Entry\n");
        mkdirSync(lockedLogSubfolder);

        withTempFolder("agent-guard-unreadable-outside-", (outsideDir) => {
          const unrelatedHardLink = join(outsideDir, "readme-hard.md");
          linkSync(join(wikiRoot, "README.md"), unrelatedHardLink);
          const before = fingerprint(wikiRoot);
          const expectedLockedMessage =
            'Refused by agent guard: could not inspect guarded folder "wiki/locked" while checking hard links. Repair: fix permissions on "wiki/locked" or replace the folder, then retry.';
          const expectedNoExecMessage =
            'Refused by agent guard: could not inspect guarded folder "wiki/no-exec" while checking hard links. Repair: fix permissions on "wiki/no-exec" or replace the folder, then retry.';
          const expectedLogMessage =
            'Refused by agent guard: could not inspect guarded folder "weekly-log/locked" while checking hard links. Repair: fix permissions on "weekly-log/locked" or replace the folder, then retry.';

          chmodSync(lockedSubfolder, 0o000);
          try {
            const decision = editDecision(wikiRoot, unrelatedHardLink);
            expect(decision).toEqual({
              kind: "refused",
              reason: "unreadable-folder",
              message: expectedLockedMessage,
            });
            if (decision.kind === "refused") {
              expect(decision.message).toContain("could not inspect");
              expect(decision.message).toContain("wiki/locked");
              expect(decision.message).toContain("Repair:");
            }

            const hookResult = runClaudeHook(
              wikiRoot,
              recordedPreToolUseRequest("Write", unrelatedHardLink, wikiRoot),
            );
            expect(hookResult.exitCode, hookResult.stderr).toBe(2);
            expect(hookResult.stdout).toBe("");
            expect(hookResult.stderr.trim()).toBe(expectedLockedMessage);
            expect(hookResult.stderr).toContain("could not inspect");
            expect(hookResult.stderr).toContain("wiki/locked");
            expect(hookResult.stderr).toContain("Repair:");
            assertNoNoteContentLeaked(
              `${hookResult.stdout}\n${hookResult.stderr}`,
            );
          } finally {
            chmodSync(lockedSubfolder, 0o755);
          }

          chmodSync(noExecSubfolder, 0o444);
          try {
            expect(editDecision(wikiRoot, unrelatedHardLink)).toEqual({
              kind: "refused",
              reason: "unreadable-folder",
              message: expectedNoExecMessage,
            });
          } finally {
            chmodSync(noExecSubfolder, 0o755);
          }

          chmodSync(lockedLogSubfolder, 0o000);
          try {
            expect(editDecision(wikiRoot, unrelatedHardLink)).toEqual({
              kind: "refused",
              reason: "unreadable-folder",
              message: expectedLogMessage,
            });
          } finally {
            chmodSync(lockedLogSubfolder, 0o755);
          }

          expect(fingerprint(wikiRoot)).toBe(before);
        });
      });
    },
    testTimeoutForCommands(2),
  );
});
