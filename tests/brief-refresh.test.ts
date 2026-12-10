import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  appliedBriefWiki,
  briefRefreshRecords,
  handEditBrief,
  markedBlockText,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  deleteMarkedBlock,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";

describe("brief refresh --record", () => {
  test("an up-to-date brief replies unchanged and changes no byte", async () => {
    const fixture = await appliedBriefWiki();
    const before = readFileSync(fixture.notePath);
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(briefRefreshRecords(outcome.envelope.result.data)).toEqual({
      records: [{ status: "unchanged", record: "person_ada" }],
      today: [],
      scheduledCoveredTo: {},
    });
    expect(readFileSync(fixture.notePath)).toEqual(before);
  });

  test("a deleted Coming up block is restored", async () => {
    const fixture = await appliedBriefWiki();
    const applied = readFileSync(fixture.notePath, "utf8");
    overwriteNoteFile(
      fixture.notePath,
      deleteMarkedBlock(applied, "Coming up"),
    );
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(
      briefRefreshRecords(outcome.envelope.result.data)["records"],
    ).toEqual([
      {
        status: "written",
        record: "person_ada",
        headingsWritten: ["Coming up"],
      },
    ]);
    const restored = readFileSync(fixture.notePath, "utf8");
    expect(markedBlockText(restored, "Coming up")).toBe(
      markedBlockText(applied, "Coming up"),
    );
  });

  test("a hand-edited brief is refused without --rescue and names the rescue command", async () => {
    const fixture = await appliedBriefWiki();
    handEditBrief(fixture.notePath);
    const edited = readFileSync(fixture.notePath);
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
    ]);
    expect(outcome.exitCode).not.toBe(0);
    expect(outcome.envelope.message).toContain(
      "brief refresh --record person_ada --rescue",
    );
    expect(readFileSync(fixture.notePath)).toEqual(edited);
  });

  test("both deleted generated blocks are restored in place and every other byte stays", async () => {
    const fixture = await appliedBriefWiki();
    const applied = readFileSync(fixture.notePath, "utf8");
    overwriteNoteFile(
      fixture.notePath,
      deleteMarkedBlock(
        deleteMarkedBlock(applied, "The story so far"),
        "Coming up",
      ),
    );
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(readFileSync(fixture.notePath, "utf8")).toBe(applied);
    const familyCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(
      familyCheck.kind === "envelope"
        ? readFamilyCheckFindings(familyCheck.envelope.result.data)
        : null,
    ).toEqual([]);
    const noteCheck = await fixture.cli.inProcess([
      "note",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(noteCheck.kind === "envelope" ? noteCheck.exitCode : null).toBe(0);
  });
});
