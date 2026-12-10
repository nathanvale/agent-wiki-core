import { describe, expect, test } from "bun:test";
import { renameSync } from "node:fs";
import { parseLocalDay } from "../src/shared/local-day/rules.ts";
import { writeWeeklyLogRows } from "../src/relationship/weekly-log/apply/rows-write.ts";
import { readWeeklyLog } from "../src/shared/weekly-log.ts";
import { createChapterApplyWiki } from "./support/chapter-apply.ts";

function ownerNoteWriteWith(renameError: Error) {
  const today = parseLocalDay("2026-05-30");
  if (today === null) throw new Error("Expected a local day.");
  return writeWeeklyLogRows({
    wikiRoot: createChapterApplyWiki(),
    today,
    rows: [
      {
        record: "person_ada",
        what: "Kept from a hand edit to The story so far.",
        evidence: "reflection:00000000-0000-8000-8000-000000000000",
        level: "normal",
      },
    ],
    archetypeTable: null,
    fileSeam: {
      rename: () => {
        throw renameError;
      },
    },
  });
}

describe("writing owner-note rows when the weekly log file cannot be renamed into place", () => {
  test("a plain filesystem error is refused with its cause first and one Repair step", () => {
    const outcome = ownerNoteWriteWith(new Error("EIO: i/o error, rename"));
    expect(outcome.kind).toBe("refused");
    const message = outcome.kind === "refused" ? outcome.message : "";
    expect(message).toMatch(
      /^EIO: i\/o error, rename\. Repair: (?!.*Repair:).+$/,
    );
  });

  test("an error that already names its Repair is refused as it is", () => {
    const named = "The disk is read-only. Repair: remount it as writable.";
    const outcome = ownerNoteWriteWith(new Error(named));
    expect(outcome).toEqual({ kind: "refused", message: named });
  });
});

describe("writing an owner-note row the weekly log would not read back", () => {
  test("a summary over the 200-character limit is refused before the log is changed", () => {
    const today = parseLocalDay("2026-05-30");
    if (today === null) throw new Error("Expected a local day.");
    const wikiRoot = createChapterApplyWiki();
    const before = readWeeklyLog(wikiRoot, {
      archetypeTable: { kind: "absent" },
    });
    const outcome = writeWeeklyLogRows({
      wikiRoot,
      today,
      rows: [
        {
          record: "person_ada",
          what: "w".repeat(201),
          evidence: "reflection:00000000-0000-8000-8000-000000000000",
          level: "normal",
        },
      ],
      archetypeTable: null,
    });
    expect(outcome.kind).toBe("refused");
    const message = outcome.kind === "refused" ? outcome.message : "";
    expect(message).toMatch(
      /^The owner-note row for person_ada cannot be written as a weekly-log row: Row summary must be 1 to 200 visible characters and not '-'\. Repair: /,
    );
    expect(
      readWeeklyLog(wikiRoot, { archetypeTable: { kind: "absent" } }),
    ).toEqual(before);
  });
});

describe("writing owner-note rows when the weekly log folder cannot be committed after the rename", () => {
  test("the write is unconfirmed, not refused, and the row is in the log", () => {
    const today = parseLocalDay("2026-05-30");
    if (today === null) throw new Error("Expected a local day.");
    const wikiRoot = createChapterApplyWiki();
    let renamed = false;
    const outcome = writeWeeklyLogRows({
      wikiRoot,
      today,
      rows: [
        {
          record: "person_ada",
          what: "Kept from a hand edit to The story so far.",
          evidence: "reflection:00000000-0000-8000-8000-000000000000",
          level: "normal",
        },
      ],
      archetypeTable: null,
      fileSeam: {
        rename: (fromPath, toPath) => {
          renameSync(fromPath, toPath);
          renamed = true;
        },
        fsyncFolder: () => {
          if (renamed) throw new Error("EIO: i/o error, fsync");
        },
      },
    });
    expect(outcome).toEqual({
      kind: "unconfirmed",
      message:
        "EIO: i/o error, fsync. Repair: check that the wiki's weekly-log folder can be written, then run brief refresh again.",
    });
    const log = readWeeklyLog(wikiRoot, { archetypeTable: { kind: "absent" } });
    expect(
      log.kind === "valid"
        ? log.rows.map((row) => [row.record, row.what])
        : log.kind,
    ).toEqual([["person_ada", "Kept from a hand edit to The story so far."]]);
  });
});
