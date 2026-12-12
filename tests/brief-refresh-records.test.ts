import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface } from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  appendToBrief,
  appliedBriefWiki,
  briefRefreshRecords,
  fieldAt,
  pushCalendarItems,
  runBriefRefreshInProcess,
  writeSecondPerson,
} from "./support/brief-refresh.ts";
import {
  createChapterApplyWiki,
  draftAuditClock,
} from "./support/chapter-apply.ts";
import { newStateHome, storedIn } from "./support/ingestion-wiki.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

const strictestTable = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    "strictest-layer": {
      version: 1,
      about: "Strictest layer kept in locked storage.",
      privacyLevel: "strictest",
      sections: [],
      kinds: [],
      questions: [],
    },
  },
});

function markStrictest(wiki: string, notePath: string, recordId: string) {
  writeFileSync(join(wiki, "archetypes.json"), strictestTable, "utf8");
  const before = readFileSync(notePath, "utf8");
  const after = before.replace(
    `record_id: ${recordId}\n`,
    `record_id: ${recordId}\narchetypes:\n  - strictest-layer\n`,
  );
  if (after === before) throw new Error(`Expected ${recordId} front matter.`);
  writeFileSync(notePath, after, "utf8");
}

function countingCli(
  stateHome: string,
  reads: Map<string, number>,
  failingBirthdays: string | null = "person_bea",
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: {
      ...exampleDeclarationsOracle.sources,
      calendar: { channels: ["meeting"], scheduled: true as const },
    },
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      highestLevel: "high",
      clock: () => new Date(draftAuditClock),
      birthdays: (recordId) =>
        recordId === failingBirthdays
          ? Promise.reject(new Error("The contacts reader is offline."))
          : Promise.resolve([]),
    },
    noteSurface: (args): NoteSurface => {
      const inner = obsidianNoteSurface(args);
      return {
        ...inner,
        read: (recordId, section, options) => {
          reads.set(recordId, (reads.get(recordId) ?? 0) + 1);
          return inner.read(recordId, section, options);
        },
      };
    },
  });
}

describe("brief refresh one record at a time", () => {
  test("--all reads each record once to plan and the written one once more to check, and isolates a failing birthdays reader and a record above the wiki's highest level", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const beaPath = writeSecondPerson(wiki, "person_bea");
    const cyPath = writeSecondPerson(wiki, "person_cy");
    const reads = new Map<string, number>();
    const cli = countingCli(stateHome, reads);
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
      { id: "cal-2", record: "person_bea", occurred: "2026-05-21T09:00:00Z" },
      { id: "cal-3", record: "person_cy", occurred: "2026-05-22T09:00:00Z" },
    ]);
    markStrictest(wiki, cyPath, "person_cy");
    const beaBytes = readFileSync(beaPath);
    const cyBytes = readFileSync(cyPath);
    reads.clear();
    const outcome = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    const records = briefRefreshRecords(outcome.envelope.result.data)[
      "records"
    ];
    const beaFinding = fieldAt(records, [1, "finding"]);
    const cyFinding = fieldAt(records, [2, "finding"]);
    expect(String(beaFinding)).toContain("Birthdays reader threw.");
    expect(String(cyFinding)).toContain("strictest");
    expect(records).toEqual([
      {
        status: "written",
        record: "person_ada",
        headingsWritten: ["The story so far", "Coming up"],
      },
      { status: "refused", record: "person_bea", finding: beaFinding },
      { status: "refused", record: "person_cy", finding: cyFinding },
    ]);
    expect(Object.fromEntries(reads)).toEqual({
      person_ada: 2,
      person_bea: 1,
      person_cy: 1,
    });
    expect(readFileSync(beaPath)).toEqual(beaBytes);
    expect(readFileSync(cyPath)).toEqual(cyBytes);
  });

  test("--record on a record above the wiki's highest level is refused and changes nothing", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const cyPath = writeSecondPerson(wiki, "person_cy");
    const cli = countingCli(stateHome, new Map());
    await pushCalendarItems(cli, wiki, [
      { id: "cal-3", record: "person_cy", occurred: "2026-05-22T09:00:00Z" },
    ]);
    markStrictest(wiki, cyPath, "person_cy");
    const cyBytes = readFileSync(cyPath);
    const outcome = await runBriefRefreshInProcess(cli, wiki, [
      "--record",
      "person_cy",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(outcome.envelope.message).toContain("strictest");
    expect(readFileSync(cyPath)).toEqual(cyBytes);
  });

  test("a generated block the surface cannot read is refused even with --rescue and points to My notes", async () => {
    const fixture = await appliedBriefWiki();
    appendToBrief(fixture.notePath, "A loose line outside the callout.");
    const editedBytes = readFileSync(fixture.notePath);
    const itemsBefore = storedIn(fixture.stateHome).items.length;
    const outcome = await runBriefRefreshInProcess(fixture.cli, fixture.wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(outcome.envelope.message).toContain("My notes");
    expect(readFileSync(fixture.notePath)).toEqual(editedBytes);
    expect(storedIn(fixture.stateHome).items).toHaveLength(itemsBefore);
  });

  test("a hand-kept brief stays unchanged under --all and --record, and only --record --rescue adopts it", async () => {
    const applied = await appliedBriefWiki();
    const handKept = readFileSync(applied.notePath, "utf8");
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki({ noteText: handKept });
    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const cli = countingCli(stateHome, new Map());
    const keptBytes = readFileSync(notePath);
    for (const args of [["--all"], ["--record", "person_ada"]]) {
      const outcome = await runBriefRefreshInProcess(cli, wiki, args);
      expect(outcome.exitCode, outcome.envelope.message).toBe(0);
      expect(
        briefRefreshRecords(outcome.envelope.result.data)["records"],
      ).toEqual([{ status: "unchanged", record: "person_ada" }]);
    }
    expect(readFileSync(notePath)).toEqual(keptBytes);
    const adopted = await runBriefRefreshInProcess(cli, wiki, [
      "--record",
      "person_ada",
      "--rescue",
    ]);
    expect(adopted.exitCode, adopted.envelope.message).toBe(0);
    expect(
      briefRefreshRecords(adopted.envelope.result.data)["records"],
    ).toEqual([
      {
        status: "written",
        record: "person_ada",
        headingsWritten: ["The story so far", "Coming up"],
      },
    ]);
    const again = await runBriefRefreshInProcess(cli, wiki, [
      "--record",
      "person_ada",
    ]);
    expect(again.exitCode, again.envelope.message).toBe(0);
    expect(briefRefreshRecords(again.envelope.result.data)["records"]).toEqual([
      { status: "unchanged", record: "person_ada" },
    ]);
  });

  test("a new scheduled item rewrites only its own record on the next --all run", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const beaPath = writeSecondPerson(wiki, "person_bea");
    const cli = countingCli(stateHome, new Map(), null);
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
      { id: "cal-2", record: "person_bea", occurred: "2026-05-21T09:00:00Z" },
    ]);
    const first = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(first.exitCode, first.envelope.message).toBe(0);
    const beaBytes = readFileSync(beaPath);
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
      { id: "cal-2", record: "person_bea", occurred: "2026-05-21T09:00:00Z" },
      { id: "cal-4", record: "person_ada", occurred: "2026-05-18T09:00:00Z" },
    ]);
    const second = await runBriefRefreshInProcess(cli, wiki, ["--all"]);
    expect(second.exitCode, second.envelope.message).toBe(0);
    expect(briefRefreshRecords(second.envelope.result.data)["records"]).toEqual(
      [
        {
          status: "written",
          record: "person_ada",
          headingsWritten: ["The story so far", "Coming up"],
        },
        { status: "unchanged", record: "person_bea" },
      ],
    );
    expect(readFileSync(beaPath)).toEqual(beaBytes);
  });

  test("Coming up lists a birthday 20 days away and not one 40 days away, and writes no birthday field", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      ingestionSources: {
        ...exampleDeclarationsOracle.sources,
        calendar: { channels: ["meeting"], scheduled: true as const },
      },
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date(draftAuditClock),
        birthdays: (_recordId, from, to) =>
          Promise.resolve(
            [
              { date: "2026-06-04", contactSource: "google" },
              { date: "2026-06-24", contactSource: "google" },
            ].filter((row) => row.date >= from && row.date <= to),
          ),
      },
    });
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
    ]);
    const outcome = await runBriefRefreshInProcess(cli, wiki, [
      "--record",
      "person_ada",
    ]);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    const text = readFileSync(notePath, "utf8");
    expect(text).toContain(
      "> [!info] Coming up · rebuilt nightly, last 15 May 1:00 pm\n>\n> | Date | What |",
    );
    expect(text).toContain("> | 2026-06-04 | Birthday |");
    expect(text).not.toContain("%%");
    expect(text).not.toContain("provenance:");
    expect(text).not.toContain("2026-06-24");
    expect(text.toLowerCase()).not.toContain("birthday:");
  });

  test("a moved scheduled item moves the Next line, and a retracted one leaves Nothing booked yet", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const cli = countingCli(stateHome, new Map(), null);
    const nextLine = async (): Promise<string | undefined> => {
      const outcome = await runBriefRefreshInProcess(cli, wiki, [
        "--record",
        "person_ada",
      ]);
      expect(outcome.exitCode, outcome.envelope.message).toBe(0);
      return readFileSync(notePath, "utf8")
        .split("\n")
        .find((line) => line.startsWith("> - **Next:**"));
    };
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_ada", occurred: "2026-05-20T09:00:00Z" },
    ]);
    expect(await nextLine()).toBe("> - **Next:** Wednesday 20 May");
    await pushCalendarItems(cli, wiki, [
      { id: "cal-1", record: "person_ada", occurred: "2026-05-22T09:00:00Z" },
    ]);
    expect(await nextLine()).toBe("> - **Next:** Friday 22 May");
    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "calendar",
      window: { from: "2026-05-01T00:00:00Z", through: "2026-07-01T00:00:00Z" },
      records: ["person_ada"],
      items: [],
      retractions: [{ id: "cal-1", record: "person_ada" }],
    });
    expect(await nextLine()).toBe("> - **Next:** Nothing booked yet");
  });
});
