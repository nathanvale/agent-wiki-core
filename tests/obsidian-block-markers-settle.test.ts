import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NoteSurface, SurfaceMount } from "agent-wiki-core/notes";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import type { ObsidianSurfaceHooks } from "../src/note-surface/obsidian.ts";
import { startMarker } from "./support/block-marker-notes.ts";
import {
  approvedKey,
  commandKey,
  deletionAfterRenameFailures,
  inProcessDriver,
  processDriver,
  settleNotePath,
  familyCheckAsProcess,
  killedPut,
  putAsProcess,
  putPausedBeforeRename,
  savedFileExists,
  savedNamesIn,
  settleWiki,
  temporaryFilesIn,
} from "./support/block-marker-settle.ts";
import type { SettleWiki } from "./support/block-marker-settle.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function contentReadingSettle(
  mount: SurfaceMount,
  hooks: ObsidianSurfaceHooks,
): NoteSurface {
  const real = createObsidianNoteSurface(mount, hooks);
  return {
    get profile() {
      return real.profile;
    },
    list: (options) => real.list(options),
    read: (recordId, section, options) => real.read(recordId, section, options),
    prepare: (input) => real.prepare(input),
    preflight: (prepared, signal) => real.preflight(prepared, signal),
    publish: (prepared, run) => real.publish(prepared, run),
    async landed(savedName) {
      const text = readFileSync(join(mount.wikiRoot, settleNotePath), "utf8");
      return (
        (await real.landed(savedName)) &&
        text.split("\n").includes(startMarker(approvedKey))
      );
    },
    removeSavedFile: (savedName) => real.removeSavedFile(savedName),
  };
}

function neverStartedRerun(wiki: SettleWiki, before: string): void {
  expect(readFileSync(wiki.notePath, "utf8")).toBe(before);
  expect(familyCheckAsProcess(wiki)).toEqual([]);
  const rerun = putAsProcess(wiki, commandKey);
  expect(rerun.outcome).toBe("written");
  expect(temporaryFilesIn(wiki)).toEqual([]);
  expect(savedNamesIn(wiki)).toEqual([]);
}

describe("block markers check 5: a real process killed at each named point settles from one recorded fact", () => {
  test(
    "block markers check 5: killed after the row and before the temporary file, the write never started and the same input is written",
    () => {
      const wiki = settleWiki();
      const before = readFileSync(wiki.notePath, "utf8");
      expect(killedPut(wiki, commandKey, "before-temp-file")).toBe(true);
      expect(savedNamesIn(wiki)).toEqual([null]);
      expect(temporaryFilesIn(wiki)).toEqual([]);
      neverStartedRerun(wiki, before);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 5: killed after the temporary file and before the rename, the bytes are unchanged, the write never started and the same input is written",
    () => {
      const wiki = settleWiki();
      const before = readFileSync(wiki.notePath, "utf8");
      expect(killedPut(wiki, commandKey, "after-temp-file")).toBe(true);
      const [savedName] = savedNamesIn(wiki);
      expect(typeof savedName).toBe("string");
      expect(savedFileExists(wiki, savedName ?? "")).toBe(true);
      neverStartedRerun(wiki, before);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 5: killed after the rename, the write landed with no finding and the same input is unchanged",
    () => {
      const wiki = settleWiki();
      expect(killedPut(wiki, commandKey, "after-rename")).toBe(true);
      const [savedName] = savedNamesIn(wiki);
      expect(savedFileExists(wiki, savedName ?? "")).toBe(false);
      expect(familyCheckAsProcess(wiki)).toEqual([]);
      const rerun = putAsProcess(wiki, commandKey);
      expect(rerun.outcome).toBe("unchanged");
      expect(temporaryFilesIn(wiki)).toEqual([]);
      expect(savedNamesIn(wiki)).toEqual([]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "block markers check 5: killed after the rename and then the owner deletes the approved block with its markers, the write landed, its text is kept in its entry and it reads seal-missing",
    async () => {
      expect(await deletionAfterRenameFailures(processDriver)).toEqual([]);
    },
    testTimeoutForCommands(5),
  );

  test(
    "block markers check 5 negative control: a settle that reads the note's content fails the kill after the rename followed by the deletion",
    async () => {
      const failures = await deletionAfterRenameFailures(
        inProcessDriver(contentReadingSettle),
      );
      expect(failures.join("\n")).toContain("lost its approved text");
    },
    testTimeoutForCommands(5),
  );

  test(
    "block markers check 5: two runs started from a barrier end one written and one refused as held",
    async () => {
      const wiki = settleWiki();
      const first = await putPausedBeforeRename(wiki, commandKey);
      const second = putAsProcess(wiki, approvedKey);
      const firstReply = await first.released();
      expect([firstReply.outcome, second.causeCode]).toEqual([
        "written",
        "DOMAIN_INGESTION_HELD",
      ]);
      expect(temporaryFilesIn(wiki)).toEqual([]);
      expect(savedNamesIn(wiki)).toEqual([]);
    },
    testTimeoutForCommands(3),
  );
});
