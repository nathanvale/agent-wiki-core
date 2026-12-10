import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import {
  appliedBriefWiki,
  briefRefreshRecords,
  calendarBriefCli,
  pushCalendarItems,
  runBriefRefreshInProcess,
  writeSecondPerson,
} from "./support/brief-refresh.ts";
import {
  createChapterApplyWiki,
  deleteMarkedBlock,
  overwriteNoteFile,
  readLatestBlockEntries,
} from "./support/chapter-apply.ts";
import {
  newStateHome,
  storePathIn,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { storeFingerprint } from "./support/reflection-add.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { cleanDraftRow } from "./support/weekly-log-apply.ts";

const writtenEffects = {
  completed: ["generated-blocks.write"],
  remaining: [],
  uncertain: [],
  inventoryComplete: true,
};

function weeklyLogBytes(wiki: string): string {
  const path = join(wiki, "weekly-log", "2026.tsv");
  return existsSync(path) ? readFileSync(path, "utf8") : "no weekly log";
}

describe("brief refresh replies and quiet runs", () => {
  test("a written run lists generated-blocks.write as completed, and the second run replies unchanged on SUCCESS_COMPLETED and changes no byte", async () => {
    const fixture = await appliedBriefWiki();
    overwriteNoteFile(
      fixture.notePath,
      deleteMarkedBlock(readFileSync(fixture.notePath, "utf8"), "Coming up"),
    );
    const first = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
    ]);
    expect(first.exitCode, first.envelope.message).toBe(0);
    expect(first.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(first.envelope.result.effects).toEqual(writtenEffects);
    const noteBytes = readFileSync(fixture.notePath);
    const storePath = storePathIn(fixture.stateHome);
    const storeBefore = storeFingerprint(storePath);
    const logBefore = weeklyLogBytes(fixture.wiki);
    const second = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
    ]);
    expect(second.exitCode, second.envelope.message).toBe(0);
    expect(second.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(second.envelope.result.effects).toEqual(writtenEffects);
    expect(briefRefreshRecords(second.envelope.result.data)["records"]).toEqual(
      [{ status: "unchanged", record: "person_ada" }],
    );
    expect(readFileSync(fixture.notePath)).toEqual(noteBytes);
    expect(storeFingerprint(storePath)).toBe(storeBefore);
    expect(weeklyLogBytes(fixture.wiki)).toBe(logBefore);
  });

  test("with a scheduled item and no log row, each block entry reads read log none and the store read-through", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const cli = calendarBriefCli(stateHome);
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
    ]);
    const outcome = await runBriefRefreshInProcess(cli, wiki, [
      "--record",
      "person_ada",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    const readThrough = storedIn(stateHome).readThrough;
    expect(readThrough).toBeGreaterThan(0);
    const entries = readLatestBlockEntries(stateHome).filter(
      (entry) =>
        entry.blockKey === "The story so far" || entry.blockKey === "Coming up",
    );
    expect(entries.map((entry) => entry.blockKey).toSorted()).toEqual([
      "Coming up",
      "The story so far",
    ]);
    for (const entry of entries) {
      expect(entry.fields).toContain(
        `read log none, store ${String(readThrough)}`,
      );
    }
  });

  test("a callout title minute that differs from its block entry is a presentation finding", async () => {
    const fixture = await appliedBriefWiki();
    const familyCheck = async () => {
      const outcome = await fixture.cli.inProcess([
        "family",
        "check",
        "--wiki",
        fixture.wiki,
      ]);
      if (outcome.kind !== "envelope") throw new Error("Expected envelope.");
      return readFamilyCheckFindings(outcome.envelope.result.data);
    };
    expect(await familyCheck()).toEqual([]);
    const before = readFileSync(fixture.notePath, "utf8");
    const titled = "> [!info] Coming up · rebuilt nightly, last 15 May ";
    const start = before.indexOf(titled);
    if (start < 0) throw new Error("Expected the Coming up callout title.");
    const titleEnd = before.indexOf("\n", start);
    overwriteNoteFile(
      fixture.notePath,
      `${before.slice(0, start)}${titled}3:47 am${before.slice(titleEnd)}`,
    );
    const findings = await familyCheck();
    expect(findings).toEqual([
      {
        path: "wiki/people/ada-mercer.md",
        check: "view",
        kind: "view-differs",
        detail:
          "Coming up changed on person_ada. Run: brief refresh --wiki <root> --record person_ada --rescue",
      },
      {
        path: "wiki/people/ada-mercer.md",
        check: "surface",
        kind: "presentation",
        detail:
          'Block "Coming up" in section "Relationship" has title note "rebuilt nightly, last 15 May 3:47 am" but its block entry was written at 2026-05-15T12:00:00.000Z. Repair: run `chapter apply` with the text you intend.',
      },
    ]);
  });

  test("an appended log row makes the next --all run written for that record only", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const beaPath = writeSecondPerson(wiki, "person_bea");
    const cli = calendarBriefCli(stateHome);
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
      { id: "cal-2", record: "person_bea", occurred: "2026-05-21T09:00:00Z" },
    ]);
    const first = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(first.exitCode, first.envelope.message).toBe(0);
    const beaBytes = readFileSync(beaPath);
    mkdirSync(join(wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(wiki, "weekly-log", "2026.tsv"),
      `${weeklyLogHeader}\n${cleanDraftRow({ kind: "commitment", what: "Return the seed tray." })}\n`,
      "utf8",
    );
    const next = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(next.exitCode, next.envelope.message).toBe(0);
    expect(briefRefreshRecords(next.envelope.result.data)["records"]).toEqual([
      {
        status: "written",
        record: "person_ada",
        headingsWritten: ["The story so far", "Coming up"],
      },
      { status: "unchanged", record: "person_bea" },
    ]);
    expect(readFileSync(beaPath)).toEqual(beaBytes);
  });
});
