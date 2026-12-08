import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { noteNameByteLimit } from "agent-wiki-core/note-name";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  assertNoTempFiles,
  createWikiTable,
  noteCreateArgs,
  readProcessEnvelope,
  readProcessUnfinishedCases,
  snapshotWikiFiles,
} from "./support/note-create.ts";
import { spawnCoreCliJson, testTimeoutForCommands } from "./support/wiki.ts";

const sixCommandsTimeout = testTimeoutForCommands(6);
const eightCommandsTimeout = testTimeoutForCommands(8);

describe("note create enforces safe note file name byte limit in real CLI processes", () => {
  test(
    "succeeds at exact byte limit and refuses exact limit + 1 for ASCII and multibyte UTF-8 titles",
    () => {
      const wiki = familyWikiFixture({ table: createWikiTable });
      const stateHome = newStateHome();
      const exactTitle = "a".repeat(noteNameByteLimit - 3);
      const exactRun = spawnCoreCliJson(
        noteCreateArgs(wiki, "project", exactTitle),
        { extraEnv: { XDG_STATE_HOME: stateHome } },
      );

      expect(exactRun.exitCode).toBe(0);
      expect(readProcessEnvelope(exactRun.stdout).causeCode).toBe(
        "SUCCESS_COMPLETED",
      );
      expect(existsSync(join(wiki, `wiki/projects/${exactTitle}.md`))).toBe(
        true,
      );
      assertNoTempFiles(wiki);

      const exactMultibyteTitle = `${"ﬂ".repeat(105)}a`;
      expect(exactMultibyteTitle.length).toBeLessThan(noteNameByteLimit);
      const exactMultibyteRun = spawnCoreCliJson(
        noteCreateArgs(wiki, "project", exactMultibyteTitle),
        { extraEnv: { XDG_STATE_HOME: stateHome } },
      );
      expect(exactMultibyteRun.exitCode).toBe(0);
      expect(readProcessEnvelope(exactMultibyteRun.stdout).causeCode).toBe(
        "SUCCESS_COMPLETED",
      );

      const beforeRefusal = snapshotWikiFiles(wiki);
      const overTitles = [
        "a".repeat(noteNameByteLimit - 2),
        "ﬂ".repeat(106),
      ] as const;

      for (const title of overTitles) {
        const run = spawnCoreCliJson(noteCreateArgs(wiki, "project", title), {
          extraEnv: { XDG_STATE_HOME: stateHome },
        });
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
    "refuses 220-char, 240-char, and 300-char titles before transaction with zero unfinished cases",
    () => {
      const wiki = familyWikiFixture({ table: createWikiTable });
      const stateHome = newStateHome();
      const before = snapshotWikiFiles(wiki);

      for (const length of [220, 240, 300] as const) {
        const run = spawnCoreCliJson(
          noteCreateArgs(wiki, "project", "x".repeat(length)),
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
