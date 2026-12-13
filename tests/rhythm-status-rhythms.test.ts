import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  standingFactsHeader,
  standingFactsHeading,
} from "../src/relationship/fact-tables/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushCalendarItems,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import {
  deleteMarkedBlock,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
} from "./support/relationship-recorded.ts";
import {
  putRhythmBlock,
  rhythmCli,
  rhythmDataOf,
  rhythmPersonPath,
  rhythmProcessEnvironment,
  rhythmWiki,
} from "./support/rhythm-status.ts";
import { writeOpenRowsLogFile } from "./support/weekly-log-open-rows.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

type Cli = ReturnType<typeof fixtureWiki>;

function at(day: string): string {
  return `${day}T12:00:00Z`;
}

async function statusOf(cli: Cli, wiki: string) {
  return await rhythmDataOf(cli, ["rhythm", "status", "--wiki", wiki]);
}

function needsYouOf(data: Readonly<Record<string, unknown>>): string {
  const line = String(data["morningLine"]);
  return line.slice(line.indexOf("Needs you: "));
}

async function checkInOracle(cli: Cli, wiki: string, week: string) {
  const data = await rhythmDataOf(cli, [
    "weekly-log",
    "plan",
    "--wiki",
    wiki,
    "--check-in",
    "--week",
    week,
  ]);
  return { week, done: data["checkInDone"] };
}

function chatItem(id: string, record: string, occurred: string) {
  return {
    id,
    kind: "interaction",
    record,
    locator: `chat:${id}`,
    occurred,
    channel: "direct",
  };
}

async function pushChat(
  cli: Cli,
  wiki: string,
  items: readonly ReturnType<typeof chatItem>[],
) {
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-05-01T00:00:00Z", through: "2026-05-16T00:00:00Z" },
    records: [...new Set(items.map((item) => item.record))],
    items,
  });
}

async function pushNothingToAdd(
  cli: Cli,
  wiki: string,
  id: string,
  occurred: string,
) {
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "reflection",
    window: { from: "2026-05-01T00:00:00Z", through: "2026-05-16T00:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id,
        kind: "own-words",
        record: "person_ada",
        locator: `reflection:${id}`,
        occurred,
        text: "Nothing to add",
      },
    ],
  });
}

describe("rhythm status checkIn", () => {
  test("the week just ended is not done and check-in is under Needs you; once Spec T's condition holds it is done and check-in is gone", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
    const cli = rhythmCli(stateHome, { clock: at("2026-05-15") });
    await pushChat(cli, wiki, [
      chatItem("w19", "person_ada", "2026-05-06T10:00:00Z"),
    ]);
    const open = await statusOf(cli, wiki);
    expect(open["checkIn"]).toEqual({ week: "2026-W19", done: false });
    expect(open["checkIn"]).toEqual(await checkInOracle(cli, wiki, "2026-W19"));
    expect(needsYouOf(open)).toContain("check-in");
    await pushNothingToAdd(cli, wiki, "w19-done", "2026-05-08T10:00:00Z");
    const done = await statusOf(cli, wiki);
    expect(done["checkIn"]).toEqual({ week: "2026-W19", done: true });
    expect(done["checkIn"]).toEqual(await checkInOracle(cli, wiki, "2026-W19"));
    expect(needsYouOf(done)).not.toContain("check-in");
  });

  test("a skipped week stays reported until it is done, then the next week is reported", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
    const cli = rhythmCli(stateHome, { clock: at("2026-05-20") });
    await pushChat(cli, wiki, [
      chatItem("w19", "person_ada", "2026-05-06T10:00:00Z"),
      chatItem("w20", "person_ada", "2026-05-13T10:00:00Z"),
    ]);
    const skipped = await statusOf(cli, wiki);
    expect(skipped["checkIn"]).toEqual(
      await checkInOracle(cli, wiki, "2026-W19"),
    );
    expect(skipped["checkIn"]).toEqual({ week: "2026-W19", done: false });
    expect(needsYouOf(skipped)).toContain("check-in");
    await pushNothingToAdd(cli, wiki, "w19-done", "2026-05-08T10:00:00Z");
    const next = await statusOf(cli, wiki);
    expect(next["checkIn"]).toEqual({ week: "2026-W20", done: false });
    expect(next["checkIn"]).toEqual(await checkInOracle(cli, wiki, "2026-W20"));
    await pushNothingToAdd(cli, wiki, "w20-done", "2026-05-14T10:00:00Z");
    const both = await statusOf(cli, wiki);
    expect(both["checkIn"]).toEqual({ week: "2026-W20", done: true });
    expect(both["checkIn"]).toEqual(await checkInOracle(cli, wiki, "2026-W20"));
  });

  test("on the Sunday of a week the reported week is the one before; on the Monday after it is that week", async () => {
    const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
    const sunday = await statusOf(
      rhythmCli(newStateHome(), { clock: at("2026-05-17") }),
      wiki,
    );
    const monday = await statusOf(
      rhythmCli(newStateHome(), { clock: at("2026-05-18") }),
      wiki,
    );
    expect([sunday["checkIn"], monday["checkIn"]]).toEqual([
      { week: "2026-W19", done: true },
      { week: "2026-W20", done: true },
    ]);
  });
});

const chapterPeople = [
  { recordId: "person_ada", name: "Ada Mercer" },
  { recordId: "person_bea", name: "Bea Quill", chapterLength: "quarterly" },
] as const;

async function approveChapter(
  cli: Cli,
  wiki: string,
  input: {
    readonly record: string;
    readonly key: string;
    readonly window: string;
    readonly approved: string;
  },
) {
  await putRhythmBlock(cli, wiki, {
    record: input.record,
    key: input.key,
    plain: approvedChapterPlainWith(
      `${input.key} · Allotment season`,
      "A season at the allotment · approved by Ada",
    ),
    appearance: "approved",
    fields: chapterFields({
      window: `${input.window} Europe/Lisbon`,
      counted: "4 texts",
      approved: input.approved,
    }),
  });
}

async function dueChaptersOracle(
  cli: Cli,
  wiki: string,
): Promise<readonly unknown[]> {
  const due: unknown[] = [];
  for (const person of chapterPeople) {
    const plan = await rhythmDataOf(cli, [
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      person.recordId,
    ]);
    if (plan["due"] === true) {
      due.push({
        record: person.recordId,
        title: person.name,
        dueOn: plan["dueOn"],
      });
    }
  }
  return due;
}

describe("rhythm status chapters", () => {
  test("a quarterly record appears on its dueOn and not the day before, a monthly one a month end sooner, and an approved chapter removes it", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki(chapterPeople);
    const writer = rhythmCli(stateHome);
    await approveChapter(writer, wiki, {
      record: "person_ada",
      key: "2026-04 April",
      window: "2026-04-01 to 2026-04-30",
      approved: "2026-05-01 by Ada",
    });
    await approveChapter(writer, wiki, {
      record: "person_bea",
      key: "2026-01 Q1 Jan to Mar",
      window: "2026-01-01 to 2026-03-31",
      approved: "2026-04-01 by Ada",
    });
    const days = ["2026-05-31", "2026-06-01", "2026-06-30", "2026-07-01"];
    const seen: unknown[] = [];
    for (const day of days) {
      const cli = rhythmCli(stateHome, { clock: at(day) });
      const chapters = (await statusOf(cli, wiki))["chapters"];
      expect(chapters, day).toEqual(await dueChaptersOracle(cli, wiki));
      seen.push(chapters);
    }
    expect(seen).toEqual([
      [],
      [{ record: "person_ada", title: "Ada Mercer", dueOn: "2026-06-01" }],
      [{ record: "person_ada", title: "Ada Mercer", dueOn: "2026-06-01" }],
      [
        { record: "person_ada", title: "Ada Mercer", dueOn: "2026-06-01" },
        { record: "person_bea", title: "Bea Quill", dueOn: "2026-07-01" },
      ],
    ]);
    await approveChapter(writer, wiki, {
      record: "person_ada",
      key: "2026-05 May",
      window: "2026-05-01 to 2026-05-31",
      approved: "2026-06-01 by Ada",
    });
    const closed = rhythmCli(stateHome, { clock: at("2026-06-01") });
    expect((await statusOf(closed, wiki))["chapters"]).toEqual([]);
  });
});

function standingFactsPlain(rows: readonly string[]): string {
  return [
    `### ${standingFactsHeading}`,
    "",
    `| ${standingFactsHeader.join(" | ")} |`,
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

const pendingSuggestionRow =
  "L2\t2026-05-11\t2026-W20\tperson_ada\tsuggestion\tcare: Bring soup round.\t-\tchat:c1\t-\t-\tnormal\t-";
const passedNextTimeRow =
  "L1\t2026-05-08\t2026-W19\tperson_ada\tnext-time\tBring the photo album.\t-\tcalendar:m-past\t-\t-\tnormal\t-";
const acceptingRow =
  "L3\t2026-05-12\t2026-W20\tperson_ada\tcare\tBrought soup round.\t-\tchat:c1\tL2\t-\tnormal\t-";

async function ownerOracle(cli: Cli, wiki: string) {
  const counts = {
    suggestions: 0,
    dueNextTimeNotes: 0,
    staleFacts: 0,
    reconfirmations: 0,
    proposedReopens: 0,
  };
  const pending: unknown[] = [];
  for (const record of ["person_ada", "person_bea"]) {
    const log = await rhythmDataOf(cli, [
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      record,
    ]);
    const plan = await rhythmDataOf(cli, [
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      record,
    ]);
    const suggestions = Array.isArray(log["pendingSuggestions"])
      ? log["pendingSuggestions"].length
      : Number.NaN;
    counts.suggestions += suggestions;
    counts.dueNextTimeNotes += Array.isArray(log["dueNotes"])
      ? log["dueNotes"].length
      : Number.NaN;
    counts.staleFacts += Array.isArray(plan["staleFacts"])
      ? plan["staleFacts"].length
      : Number.NaN;
    counts.reconfirmations += Array.isArray(plan["reconfirm"])
      ? plan["reconfirm"].length
      : Number.NaN;
    if (suggestions > 0) pending.push({ record, count: suggestions });
  }
  return { needsOwner: counts, pendingSuggestions: pending };
}

describe("rhythm status needsOwner", () => {
  test("one pending suggestion, one due next-time note and one stale fact are each counted once; accepting the suggestion clears it", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([
      { recordId: "person_ada", name: "Ada Mercer" },
      { recordId: "person_bea", name: "Bea Quill" },
    ]);
    const cli = rhythmCli(stateHome);
    await pushCalendarItems(cli, wiki, [
      { id: "m-past", record: "person_ada", occurred: "2026-05-10T10:00:00Z" },
    ]);
    await putRhythmBlock(cli, wiki, {
      record: "person_ada",
      key: standingFactsHeading,
      plain: standingFactsPlain([
        "| Lease | Negotiating renewal | 2025-01 | 2025-11-01 |",
      ]),
      appearance: "command",
      fields: "row 1: group=situation; known-by=said; evidence=chat:c1",
    });
    writeOpenRowsLogFile(wiki, "2026.tsv", [
      passedNextTimeRow,
      pendingSuggestionRow,
    ]);
    const open = await statusOf(cli, wiki);
    expect(open["problems"]).toEqual([]);
    const expected = {
      needsOwner: {
        suggestions: 1,
        dueNextTimeNotes: 1,
        staleFacts: 1,
        reconfirmations: 0,
        proposedReopens: 0,
      },
      pendingSuggestions: [{ record: "person_ada", count: 1 }],
    };
    expect({
      needsOwner: open["needsOwner"],
      pendingSuggestions: open["pendingSuggestions"],
    }).toEqual(expected);
    expect(await ownerOracle(cli, wiki)).toEqual(expected);
    expect(needsYouOf(open)).toContain(
      "1 suggestion, 1 due next-time note, 1 stale fact",
    );
    writeOpenRowsLogFile(wiki, "2026.tsv", [
      passedNextTimeRow,
      pendingSuggestionRow,
      acceptingRow,
    ]);
    const accepted = await statusOf(cli, wiki);
    expect({
      needsOwner: accepted["needsOwner"],
      pendingSuggestions: accepted["pendingSuggestions"],
    }).toEqual({
      needsOwner: {
        suggestions: 0,
        dueNextTimeNotes: 1,
        staleFacts: 1,
        reconfirmations: 0,
        proposedReopens: 0,
      },
      pendingSuggestions: [],
    });
  });
});

function problemLinesOf(data: Readonly<Record<string, unknown>>): unknown[] {
  return Array.isArray(data["problems"])
    ? data["problems"].map((problem: unknown): unknown => {
        if (typeof problem !== "object" || problem === null) return undefined;
        const line: unknown = Reflect.get(problem, "line");
        return line;
      })
    : [];
}

describe("rhythm status titles", () => {
  test(
    "a normal note is named by its title and a high note as a record in today, chapters, problem lines and the morning line",
    async () => {
      const stateHome = newStateHome();
      const wiki = rhythmWiki([
        { recordId: "person_ada", name: "Ada Mercer" },
        { recordId: "person_bea", name: "Bea Quill", level: "high" },
      ]);
      const cli = rhythmCli(stateHome);
      await pushCalendarItems(cli, wiki, [
        { id: "cal-1", record: "person_bea", occurred: "2026-05-15T15:00:00Z" },
        { id: "cal-2", record: "person_ada", occurred: "2026-05-15T18:00:00Z" },
      ]);
      for (const [record, name] of [
        ["person_ada", "Ada Mercer"],
        ["person_bea", "Bea Quill"],
      ] as const) {
        const refreshed = await runBriefRefreshInProcess(cli, wiki, [
          "--record",
          record,
        ]);
        expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
        const notePath = rhythmPersonPath(wiki, name);
        overwriteNoteFile(
          notePath,
          deleteMarkedBlock(readFileSync(notePath, "utf8"), "Coming up"),
        );
      }
      const argv = ["rhythm", "status", "--wiki", wiki];
      const env = rhythmProcessEnvironment(stateHome);
      const json = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [...argv, "--json"],
        env,
      });
      expect(
        exitCodeOf(json, "rhythm status --json"),
        `${json.stderr}${json.stdout}`,
      ).toBe(0);
      const data = await statusOf(cli, wiki);
      const shown = {
        message: String(data["morningLine"]),
        today: data["today"],
        chapters: data["chapters"],
        lines: problemLinesOf(data),
      };
      expect(JSON.stringify(shown)).not.toContain("Bea Quill");
      expect(json.stdout).toContain(JSON.stringify(shown.message));
      expect(data["today"]).toEqual([
        { record: "person_bea", title: "a record", at: "2026-05-15T15:00:00Z" },
        {
          record: "person_ada",
          title: "Ada Mercer",
          at: "2026-05-15T18:00:00Z",
        },
      ]);
      expect(data["chapters"]).toMatchObject([
        { record: "person_ada", title: "Ada Mercer" },
        { record: "person_bea", title: "a record" },
      ]);
      const { lines } = shown;
      expect(lines).toContain(
        "Ada Mercer: a generated block was edited by hand. Run brief refresh --rescue with the owner present.",
      );
      expect(lines).toContain(
        "A record: a generated block was edited by hand. Run brief refresh --rescue with the owner present.",
      );
      expect(String(data["morningLine"])).toContain(
        "Today: a record, Ada Mercer.",
      );
    },
    testTimeoutForCommands(1),
  );
});
