import { describe, expect, test } from "bun:test";
import { chmodSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  agentGuardRefusalMessage,
  editDecision,
} from "../src/agent-guard/index.ts";
import {
  createLocalWiki,
  expectFixedRefusalMessage,
  fixtureFamilyTable,
  withTempFolder,
} from "./support/agent-guard.ts";
import { fingerprint, writeWikiFiles } from "./support/wiki.ts";

describe("editDecision", () => {
  test("refuses filed notes, unfiled notes, not-yet-existing notes, and weekly-log files without mutating disk", () => {
    withTempFolder("agent-guard-local-", (wikiRoot) => {
      createLocalWiki(wikiRoot);
      const before = fingerprint(wikiRoot);

      const filed = editDecision(
        wikiRoot,
        join(wikiRoot, "wiki/people/ada.md"),
      );
      expect(filed).toEqual({
        kind: "refused",
        reason: "note",
        message: agentGuardRefusalMessage,
      });
      expectFixedRefusalMessage(filed.kind === "refused" ? filed.message : "");

      for (const notePath of [
        "wiki/inbox/waiting.md",
        "wiki/people/brand-new.md",
        "wiki/new-family/future.md",
      ]) {
        expect(editDecision(wikiRoot, join(wikiRoot, notePath))).toEqual({
          kind: "refused",
          reason: "note",
          message: agentGuardRefusalMessage,
        });
      }

      for (const logPath of [
        "weekly-log/2026.md",
        "weekly-log/2027-new.md",
        "weekly-log/notes.txt",
      ]) {
        expect(editDecision(wikiRoot, join(wikiRoot, logPath))).toEqual({
          kind: "refused",
          reason: "weekly-log",
          message: agentGuardRefusalMessage,
        });
      }

      if (process.platform === "darwin" || process.platform === "win32") {
        expect(
          editDecision(wikiRoot, join(wikiRoot, "Wiki/people/ada.md")),
        ).toEqual({
          kind: "refused",
          reason: "note",
          message: agentGuardRefusalMessage,
        });
        expect(
          editDecision(wikiRoot, join(wikiRoot, "WEEKLY-LOG/2026.md")),
        ).toEqual({
          kind: "refused",
          reason: "weekly-log",
          message: agentGuardRefusalMessage,
        });
      }

      expect(fingerprint(wikiRoot)).toBe(before);
    });
  });

  test("allows configuration, family templates, non-markdown wiki files, sibling folders, drafts, and outside paths", () => {
    withTempFolder("agent-guard-allow-", (wikiRoot) => {
      createLocalWiki(wikiRoot);
      withTempFolder("agent-guard-draft-", (outsideDir) => {
        const allowedPaths = [
          join(wikiRoot, "family-table.json"),
          join(wikiRoot, "people-list.json"),
          join(wikiRoot, "archetypes.json"),
          join(wikiRoot, "templates/person.md"),
          join(wikiRoot, "src/index.ts"),
          join(wikiRoot, "README.md"),
          join(wikiRoot, "wiki/attachments/diagram.png"),
          join(wikiRoot, "wiki-backup/ada.md"),
          join(wikiRoot, "weekly-log-archive/2025.md"),
          join(outsideDir, "chapter-draft.md"),
          "templates/person.md",
          "wiki/people/../../README.md",
        ];

        for (const candidate of allowedPaths) {
          expect(editDecision(wikiRoot, candidate)).toEqual({
            kind: "allowed",
          });
        }
      });
    });
  });

  test("refuses relative paths, parent-step paths, and outside symlinks reaching notes, and refuses symlinks inside guarded folders as link", () => {
    withTempFolder("agent-guard-links-", (wikiRoot) => {
      createLocalWiki(wikiRoot);
      withTempFolder("agent-guard-outside-", (outsideDir) => {
        writeFileSync(join(outsideDir, "outside.md"), "# Outside\n");
        symlinkSync(
          join(wikiRoot, "wiki/people/ada.md"),
          join(outsideDir, "shortcut-to-note.md"),
        );
        symlinkSync(
          join(wikiRoot, "wiki/people"),
          join(outsideDir, "shortcut-to-people"),
          "dir",
        );
        symlinkSync(
          join(wikiRoot, "wiki/people/not-yet.md"),
          join(outsideDir, "dangling-to-note.md"),
        );
        symlinkSync(
          join(wikiRoot, "wiki/people/ada.md"),
          join(wikiRoot, "wiki/people/link-to-note.md"),
        );
        symlinkSync(
          join(outsideDir, "outside.md"),
          join(wikiRoot, "wiki/people/link-outside.md"),
        );
        symlinkSync(outsideDir, join(wikiRoot, "wiki/people/link-dir"), "dir");
        symlinkSync(
          join(outsideDir, "outside.md"),
          join(wikiRoot, "weekly-log/link-outside.md"),
        );

        for (const noteAlias of [
          "wiki/people/ada.md",
          "templates/../wiki/people/ada.md",
          join(outsideDir, "shortcut-to-note.md"),
          join(outsideDir, "shortcut-to-people/new-note.md"),
          join(outsideDir, "dangling-to-note.md"),
        ]) {
          expect(editDecision(wikiRoot, noteAlias)).toEqual({
            kind: "refused",
            reason: "note",
            message: agentGuardRefusalMessage,
          });
        }

        for (const guardedLink of [
          join(wikiRoot, "wiki/people/link-to-note.md"),
          join(wikiRoot, "wiki/people/link-outside.md"),
          join(wikiRoot, "wiki/people/link-dir/new-file.txt"),
          join(wikiRoot, "weekly-log/link-outside.md"),
        ]) {
          expect(editDecision(wikiRoot, guardedLink)).toEqual({
            kind: "refused",
            reason: "link",
            message: agentGuardRefusalMessage,
          });
        }
      });
    });
  });

  test("handles remote roots, invalid roots, symlinked wiki/, and unreadable family tables", () => {
    withTempFolder("agent-guard-remote-", (remoteRoot) => {
      writeWikiFiles(remoteRoot, {
        "family-table.json": fixtureFamilyTable,
        "weekly-log/2026.md": "# 2026\n",
        "src/index.ts": "export const remote = true;\n",
      });

      expect(
        editDecision(remoteRoot, join(remoteRoot, "weekly-log/2026.md")),
      ).toEqual({
        kind: "refused",
        reason: "weekly-log",
        message: agentGuardRefusalMessage,
      });
      for (const allowed of [
        "family-table.json",
        "src/index.ts",
        "drafts/chapter.md",
      ]) {
        expect(editDecision(remoteRoot, join(remoteRoot, allowed))).toEqual({
          kind: "allowed",
        });
      }
    });

    withTempFolder("agent-guard-empty-", (emptyRoot) => {
      const decision = editDecision(emptyRoot, join(emptyRoot, "README.md"));
      expect(decision.kind).toBe("refused");
      if (decision.kind === "refused") {
        expect(decision.reason).toBe("wiki-root");
        expect(decision.message).toContain("no wiki/ folder");
      }
    });

    withTempFolder("agent-guard-symlink-wiki-", (badRoot) => {
      withTempFolder("agent-guard-real-wiki-", (realWiki) => {
        writeWikiFiles(badRoot, { "family-table.json": fixtureFamilyTable });
        symlinkSync(realWiki, join(badRoot, "wiki"), "dir");

        const decision = editDecision(
          badRoot,
          join(badRoot, "wiki/people/ada.md"),
        );
        expect(decision.kind).toBe("refused");
        if (decision.kind === "refused") {
          expect(decision.reason).toBe("wiki-root");
          expect(decision.message).toContain("symbolic link");
        }
      });
    });

    withTempFolder("agent-guard-unreadable-table-", (localRoot) => {
      createLocalWiki(localRoot);
      const tablePath = join(localRoot, "family-table.json");
      chmodSync(tablePath, 0o000);
      try {
        expect(
          editDecision(localRoot, join(localRoot, "wiki/people/ada.md")),
        ).toEqual({
          kind: "refused",
          reason: "note",
          message: agentGuardRefusalMessage,
        });
        expect(editDecision(localRoot, join(localRoot, "README.md"))).toEqual({
          kind: "allowed",
        });
      } finally {
        chmodSync(tablePath, 0o644);
      }
    });
  });
});
