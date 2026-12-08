import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { noteNameByteLimit } from "agent-wiki-core/note-name";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  assertNoTempFiles,
  createWikiTable,
  noteFileArgs,
  readProcessEnvelope,
  readProcessUnfinishedCases,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { spawnCoreCliJson, testTimeoutForCommands } from "./support/wiki.ts";

const sixCommandsTimeout = testTimeoutForCommands(6);
const eightCommandsTimeout = testTimeoutForCommands(8);

describe("note file enforces safe note file name byte limit in real CLI processes", () => {
  test(
    "succeeds at exact byte limit and refuses exact limit + 1 for ASCII and multibyte UTF-8 titles",
    () => {
      const exactTitle = "a".repeat(noteNameByteLimit - 3);
      const overAsciiTitle = "a".repeat(noteNameByteLimit - 2);
      const overMultibyteTitle = "ﬂ".repeat(106);
      expect(overMultibyteTitle.length).toBeLessThan(noteNameByteLimit);

      const wiki = familyWikiFixture({
        table: createWikiTable,
        notes: {
          "wiki/inbox/exact.md": `# ${exactTitle}\n\n## Notes\n\nBody.\n`,
          "wiki/inbox/over-ascii.md": `# ${overAsciiTitle}\n\n## Notes\n\nBody.\n`,
          "wiki/inbox/over-multibyte.md": `# ${overMultibyteTitle}\n\n## Notes\n\nBody.\n`,
        },
      });
      const stateHome = newStateHome();

      const exactRun = spawnCoreCliJson(
        noteFileArgs(wiki, "wiki/inbox/exact.md", "project"),
        { extraEnv: { XDG_STATE_HOME: stateHome } },
      );
      expect(exactRun.exitCode).toBe(0);
      expect(readProcessEnvelope(exactRun.stdout).causeCode).toBe(
        "SUCCESS_COMPLETED",
      );
      expect(existsSync(join(wiki, `wiki/projects/${exactTitle}.md`))).toBe(
        true,
      );
      expect(existsSync(join(wiki, "wiki/inbox/exact.md"))).toBe(false);
      assertNoTempFiles(wiki);

      const beforeRefusal = snapshotWikiFiles(wiki);
      for (const recordPath of [
        "wiki/inbox/over-ascii.md",
        "wiki/inbox/over-multibyte.md",
      ] as const) {
        const run = spawnCoreCliJson(
          noteFileArgs(wiki, recordPath, "project"),
          {
            extraEnv: { XDG_STATE_HOME: stateHome },
          },
        );
        expect(run.exitCode).toBe(3);
        const parsed = readProcessEnvelope(run.stdout);
        expect(parsed.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
        expect(parsed.message).toContain(String(noteNameByteLimit + 1));
        expect(parsed.message).toContain(String(noteNameByteLimit));
        expect(parsed.message).toContain("Repair:");
        expect(snapshotWikiFiles(wiki)).toEqual(beforeRefusal);
        assertNoTempFiles(wiki);
      }

      expect(readProcessUnfinishedCases(stateHome)).toEqual([]);
    },
    sixCommandsTimeout,
  );

  test(
    "refuses 220-char, 240-char, and 300-char inbox titles before transaction leaving inbox untouched",
    () => {
      const wiki = familyWikiFixture({
        table: createWikiTable,
        notes: {
          "wiki/inbox/len-220.md": `# ${"b".repeat(220)}\n\n## Notes\n\nBody.\n`,
          "wiki/inbox/len-240.md": `# ${"b".repeat(240)}\n\n## Notes\n\nBody.\n`,
          "wiki/inbox/len-300.md": `# ${"b".repeat(300)}\n\n## Notes\n\nBody.\n`,
        },
      });
      const stateHome = newStateHome();
      const before = snapshotWikiFiles(wiki);

      for (const length of [220, 240, 300] as const) {
        const run = spawnCoreCliJson(
          noteFileArgs(wiki, `wiki/inbox/len-${String(length)}.md`, "project"),
          { extraEnv: { XDG_STATE_HOME: stateHome } },
        );
        expect(run.exitCode).toBe(3);
        const parsed = readProcessEnvelope(run.stdout);
        expect(parsed.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
        expect(parsed.message).toContain(String(length + 3));
        expect(parsed.message).toContain(String(noteNameByteLimit));
        expect(parsed.message).toContain("Repair:");
        expect(snapshotWikiFiles(wiki)).toEqual(before);
        assertNoTempFiles(wiki);
      }

      expect(readProcessUnfinishedCases(stateHome)).toEqual([]);
    },
    eightCommandsTimeout,
  );
});
