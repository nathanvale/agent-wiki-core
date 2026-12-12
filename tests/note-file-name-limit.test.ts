import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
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
const studyCreatedDate = "2026-04-12";
const datedPrefixBytes = `${studyCreatedDate}-`.length;

function datedInboxNote(title: string): string {
  return `---\ncreated: ${studyCreatedDate}\n---\n\n# ${title}\n\n## Notes\n\nBody.\n`;
}

function expectFileSuccess(
  wiki: string,
  stateHome: string,
  args: readonly string[],
  sourcePath: string,
  targetPath: string,
): void {
  const run = spawnCoreCliJson(args, {
    extraEnv: { XDG_STATE_HOME: stateHome },
  });
  expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0);
  expect(readProcessEnvelope(run.stdout).causeCode).toBe("SUCCESS_COMPLETED");
  expect(Buffer.byteLength(basename(targetPath), "utf8")).toBe(
    noteNameByteLimit,
  );
  expect(existsSync(join(wiki, targetPath))).toBe(true);
  expect(existsSync(join(wiki, sourcePath))).toBe(false);
  assertNoTempFiles(wiki);
}

function expectFileRefusal(
  wiki: string,
  stateHome: string,
  args: readonly string[],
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

describe("note file enforces safe note file name byte limit in real CLI processes", () => {
  test(
    "succeeds at exact byte limit and refuses exact limit + 1 for ASCII and multibyte UTF-8 titles",
    () => {
      const exactTitle = "a".repeat(noteNameByteLimit - 3);
      const exactMultibyteTitle = `${"ﬂ".repeat(105)}a`;
      const overAsciiTitle = "a".repeat(noteNameByteLimit - 2);
      const overMultibyteTitle = "ﬂ".repeat(106);
      expect(exactMultibyteTitle.length).toBeLessThan(noteNameByteLimit);
      expect(Buffer.byteLength(exactMultibyteTitle, "utf8")).toBeGreaterThan(
        noteNameByteLimit,
      );
      expect(overMultibyteTitle.length).toBeLessThan(noteNameByteLimit);

      const wiki = familyWikiFixture({
        table: createWikiTable,
        notes: {
          "wiki/inbox/exact.md": `# ${exactTitle}\n\n## Notes\n\nBody.\n`,
          "wiki/inbox/exact-multibyte.md": `# ${exactMultibyteTitle}\n\n## Notes\n\nBody.\n`,
          "wiki/inbox/over-ascii.md": `# ${overAsciiTitle}\n\n## Notes\n\nBody.\n`,
          "wiki/inbox/over-multibyte.md": `# ${overMultibyteTitle}\n\n## Notes\n\nBody.\n`,
        },
      });
      const stateHome = newStateHome();

      expectFileSuccess(
        wiki,
        stateHome,
        noteFileArgs(wiki, "wiki/inbox/exact.md", "project"),
        "wiki/inbox/exact.md",
        `wiki/projects/${exactTitle}.md`,
      );
      expectFileSuccess(
        wiki,
        stateHome,
        noteFileArgs(wiki, "wiki/inbox/exact-multibyte.md", "project"),
        "wiki/inbox/exact-multibyte.md",
        `wiki/projects/${"fl".repeat(105)}a.md`,
      );

      const beforeRefusal = snapshotWikiFiles(wiki);
      for (const recordPath of [
        "wiki/inbox/over-ascii.md",
        "wiki/inbox/over-multibyte.md",
      ] as const) {
        expectFileRefusal(
          wiki,
          stateHome,
          noteFileArgs(wiki, recordPath, "project"),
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
      const exactAsciiTitle = "a".repeat(
        noteNameByteLimit - 3 - datedPrefixBytes,
      );
      const exactMultibyteTitle = "ﬂ".repeat(100);
      const overAsciiTitle = "a".repeat(
        noteNameByteLimit - 2 - datedPrefixBytes,
      );
      const overMultibyteTitle = `${"ﬂ".repeat(100)}a`;
      expect(exactMultibyteTitle.length).toBeLessThan(noteNameByteLimit);
      expect(Buffer.byteLength(exactMultibyteTitle, "utf8")).toBeGreaterThan(
        noteNameByteLimit,
      );

      const wiki = familyWikiFixture({
        table: createWikiTable,
        notes: {
          "wiki/inbox/study-exact-ascii.md": datedInboxNote(exactAsciiTitle),
          "wiki/inbox/study-exact-multibyte.md":
            datedInboxNote(exactMultibyteTitle),
          "wiki/inbox/study-over-ascii.md": datedInboxNote(overAsciiTitle),
          "wiki/inbox/study-over-multibyte.md":
            datedInboxNote(overMultibyteTitle),
        },
      });
      const stateHome = newStateHome();

      expectFileSuccess(
        wiki,
        stateHome,
        noteFileArgs(wiki, "wiki/inbox/study-exact-ascii.md", "study", "field"),
        "wiki/inbox/study-exact-ascii.md",
        `wiki/studies/${studyCreatedDate}-${exactAsciiTitle}.md`,
      );
      expectFileSuccess(
        wiki,
        stateHome,
        noteFileArgs(
          wiki,
          "wiki/inbox/study-exact-multibyte.md",
          "study",
          "field",
        ),
        "wiki/inbox/study-exact-multibyte.md",
        `wiki/studies/${studyCreatedDate}-${"fl".repeat(100)}.md`,
      );

      const beforeRefusal = snapshotWikiFiles(wiki);
      for (const recordPath of [
        "wiki/inbox/study-over-ascii.md",
        "wiki/inbox/study-over-multibyte.md",
      ] as const) {
        expectFileRefusal(
          wiki,
          stateHome,
          noteFileArgs(wiki, recordPath, "study", "field"),
          beforeRefusal,
          noteNameByteLimit + 1,
        );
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
        expectFileRefusal(
          wiki,
          stateHome,
          noteFileArgs(wiki, `wiki/inbox/len-${String(length)}.md`, "project"),
          before,
          length + 3,
        );
      }

      expect(readProcessUnfinishedCases(stateHome)).toEqual([]);
    },
    eightCommandsTimeout,
  );
});
