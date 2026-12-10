import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  fieldAt,
  appendToBrief,
  appliedBriefWiki,
  briefRefreshRecords,
  calendarBriefCli,
  handEditBrief,
  pushCalendarItems,
  runBriefRefreshInProcess,
  writeSecondPerson,
} from "./support/brief-refresh.ts";
import { createChapterApplyWiki } from "./support/chapter-apply.ts";
import {
  newStateHome,
  readSqlReceipts,
  storePathIn,
  storedIn,
} from "./support/ingestion-wiki.ts";

describe("brief refresh --all", () => {
  test("lists records with a future scheduled item, skips quiet ones, and names today's items earliest first", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const quietPath = writeSecondPerson(wiki, "person_bea");
    writeSecondPerson(wiki, "person_cy");
    const quietBytes = readFileSync(quietPath);
    const cli = calendarBriefCli(stateHome);
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_cy", occurred: "2026-05-15T18:00:00Z" },
      { id: "cal-2", record: "person_ada", occurred: "2026-05-15T15:00:00Z" },
      { id: "cal-3", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
    ]);
    const outcome = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(briefRefreshRecords(outcome.envelope.result.data)).toEqual({
      records: [
        {
          status: "written",
          record: "person_ada",
          headingsWritten: ["The story so far", "Coming up"],
        },
        {
          status: "written",
          record: "person_cy",
          headingsWritten: ["The story so far", "Coming up"],
        },
      ],
      today: [
        { record: "person_ada", at: "2026-05-15T15:00:00Z" },
        { record: "person_cy", at: "2026-05-15T18:00:00Z" },
      ],
      scheduledCoveredTo: { calendar: "2026-07-01T00:00:00Z" },
    });
    expect(readFileSync(quietPath)).toEqual(quietBytes);
  });

  test("names today's item of a record whose only scheduled item was earlier today, without writing that record", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const quietPath = writeSecondPerson(wiki, "person_bea");
    const quietBytes = readFileSync(quietPath);
    const cli = calendarBriefCli(stateHome);
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_bea", occurred: "2026-05-15T09:00:00Z" },
    ]);
    const outcome = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    const data = briefRefreshRecords(outcome.envelope.result.data);
    expect(data["today"]).toEqual([
      { record: "person_bea", at: "2026-05-15T09:00:00Z" },
    ]);
    expect(data["records"]).not.toContainEqual(
      expect.objectContaining({ record: "person_bea" }),
    );
    expect(readFileSync(quietPath)).toEqual(quietBytes);
  });

  test("a refused record does not stop the others and the run completes", async () => {
    const fixture = await appliedBriefWiki();
    handEditBrief(fixture.notePath);
    const editedBytes = readFileSync(fixture.notePath);
    writeSecondPerson(fixture.wiki, "person_bea");
    const cli = calendarBriefCli(fixture.stateHome);
    await pushCalendarItems(cli, fixture.wiki, [
      { id: "cal-1", record: "person_bea", occurred: "2026-05-22T09:00:00Z" },
    ]);
    const outcome = await runBriefRefreshInProcess(cli, fixture.wiki, [
      "--all",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const records = briefRefreshRecords(outcome.envelope.result.data)[
      "records"
    ];
    const finding = fieldAt(records, [0, "finding"]);
    expect(String(finding)).toContain("--rescue");
    expect(records).toEqual([
      {
        status: "refused",
        record: "person_ada",
        finding,
      },
      {
        status: "written",
        record: "person_bea",
        headingsWritten: ["The story so far", "Coming up"],
      },
    ]);
    expect(readFileSync(fixture.notePath)).toEqual(editedBytes);
  });

  test("--all --rescue keeps two edited records under two receipts", async () => {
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
    const adaPath = join(wiki, "wiki/people/ada-mercer.md");
    for (const path of [adaPath, beaPath]) {
      appendToBrief(path, "> - Bring the seed tin.");
    }
    const rescued = await runBriefRefreshInProcess(cli, wiki, [
      "--all",
      "--rescue",
    ]);
    expect(rescued.exitCode, rescued.envelope.message).toBe(0);
    const statuses = briefRefreshRecords(rescued.envelope.result.data)[
      "records"
    ];
    expect(
      [0, 1].map((index) => [
        fieldAt(statuses, [index, "status"]),
        fieldAt(statuses, [index, "record"]),
      ]),
    ).toEqual([
      ["rescued", "person_ada"],
      ["rescued", "person_bea"],
    ]);
    expect(
      readSqlReceipts(storePathIn(stateHome)).filter((receipt) =>
        receipt.operation_id.includes(":rescue:"),
      ),
    ).toHaveLength(2);
    expect(
      storedIn(stateHome).items.filter((item) => item.source === "reflection"),
    ).toHaveLength(2);
    const ownerNoteRows = readdirSync(join(wiki, "weekly-log"))
      .flatMap((name) =>
        readFileSync(join(wiki, "weekly-log", name), "utf8").split("\n"),
      )
      .filter((line) => line.split("\t")[4] === "owner-note");
    expect(ownerNoteRows.map((line) => line.split("\t")[3])).toEqual([
      "person_ada",
      "person_bea",
    ]);
  });
});
