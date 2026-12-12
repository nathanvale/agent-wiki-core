import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { noteNameByteLimit } from "agent-wiki-core/note-name";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readString } from "./support/json.ts";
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
const datedPrefixBytes = 11;

function expectCreateRefusal(
  args: readonly string[],
  wiki: string,
  stateHome: string,
  before: Readonly<Record<string, string>>,
  expectedBytes: number,
): void {
  const run = spawnCoreCliJson(args, {
    extraEnv: { XDG_STATE_HOME: stateHome },
  });
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(3);
  const parsed = readProcessEnvelope(run.stdout);
  expect(parsed.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
  expect(parsed.message).toContain(String(expectedBytes));
  expect(parsed.message).toContain(String(noteNameByteLimit));
  expect(parsed.message).toContain("Repair:");
  expect(snapshotWikiFiles(wiki)).toEqual(before);
  assertNoTempFiles(wiki);
}

function expectDatedStudyCreated(
  wiki: string,
  stateHome: string,
  title: string,
  expectedSlug: string,
): void {
  const run = spawnCoreCliJson(
    [...noteCreateArgs(wiki, "study", title), "--variant", "field"],
    { extraEnv: { XDG_STATE_HOME: stateHome } },
  );
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
  const parsed = readProcessEnvelope(run.stdout);
  expect(parsed.causeCode).toBe("SUCCESS_COMPLETED");
  const createdPath = readString(parsed.data?.["path"], "created.path");
  expect(createdPath).toMatch(
    new RegExp(`^wiki/studies/\\d{4}-\\d{2}-\\d{2}-${expectedSlug}\\.md$`),
  );
  expect(Buffer.byteLength(basename(createdPath), "utf8")).toBe(
    noteNameByteLimit,
  );
  expect(existsSync(join(wiki, createdPath))).toBe(true);
  assertNoTempFiles(wiki);
}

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

      expect(exactRun.exitCode, `${exactRun.stderr}${exactRun.stdout}`).toBe(0);
      expect(readProcessEnvelope(exactRun.stdout).causeCode).toBe(
        "SUCCESS_COMPLETED",
      );
      expect(existsSync(join(wiki, `wiki/projects/${exactTitle}.md`))).toBe(
        true,
      );
      assertNoTempFiles(wiki);

      const exactMultibyteTitle = `${"ﬂ".repeat(105)}a`;
      expect(exactMultibyteTitle.length).toBeLessThan(noteNameByteLimit);
      expect(Buffer.byteLength(exactMultibyteTitle, "utf8")).toBeGreaterThan(
        noteNameByteLimit,
      );
      const exactMultibyteRun = spawnCoreCliJson(
        noteCreateArgs(wiki, "project", exactMultibyteTitle),
        { extraEnv: { XDG_STATE_HOME: stateHome } },
      );
      expect(
        exactMultibyteRun.exitCode,
        `${exactMultibyteRun.stderr}${exactMultibyteRun.stdout}`,
      ).toBe(0);
      expect(readProcessEnvelope(exactMultibyteRun.stdout).causeCode).toBe(
        "SUCCESS_COMPLETED",
      );
      assertNoTempFiles(wiki);

      const beforeRefusal = snapshotWikiFiles(wiki);
      const overTitles = [
        "a".repeat(noteNameByteLimit - 2),
        "ﬂ".repeat(106),
      ] as const;

      for (const title of overTitles) {
        expectCreateRefusal(
          noteCreateArgs(wiki, "project", title),
          wiki,
          stateHome,
          beforeRefusal,
          noteNameByteLimit + 1,
        );
      }

      expect(readProcessUnfinishedCases(stateHome)).toEqual([]);
    },
    sixCommandsTimeout,
  );

  test(
    "succeeds at exact byte limit and refuses exact limit + 1 for dated-title study ASCII and multibyte titles",
    () => {
      const wiki = familyWikiFixture({ table: createWikiTable });
      const stateHome = newStateHome();
      const exactAsciiTitle = "a".repeat(
        noteNameByteLimit - 3 - datedPrefixBytes,
      );
      expectDatedStudyCreated(
        wiki,
        stateHome,
        exactAsciiTitle,
        exactAsciiTitle,
      );

      const exactMultibyteTitle = "ﬂ".repeat(100);
      expect(exactMultibyteTitle.length).toBeLessThan(noteNameByteLimit);
      expect(Buffer.byteLength(exactMultibyteTitle, "utf8")).toBeGreaterThan(
        noteNameByteLimit,
      );
      expectDatedStudyCreated(
        wiki,
        stateHome,
        exactMultibyteTitle,
        "fl".repeat(100),
      );

      const beforeRefusal = snapshotWikiFiles(wiki);
      const overTitles = [
        "a".repeat(noteNameByteLimit - 2 - datedPrefixBytes),
        `${"ﬂ".repeat(100)}a`,
      ] as const;

      for (const title of overTitles) {
        expectCreateRefusal(
          [...noteCreateArgs(wiki, "study", title), "--variant", "field"],
          wiki,
          stateHome,
          beforeRefusal,
          noteNameByteLimit + 1,
        );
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
        expectCreateRefusal(
          noteCreateArgs(wiki, "project", "x".repeat(length)),
          wiki,
          stateHome,
          before,
          length + 3,
        );
      }

      expect(readProcessUnfinishedCases(stateHome)).toEqual([]);
    },
    eightCommandsTimeout,
  );
});
