import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface } from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  calendarBriefCli,
  pushCalendarItems,
  runBriefRefreshInProcess,
  writeSecondPerson,
} from "./support/brief-refresh.ts";
import { createChapterApplyWiki } from "./support/chapter-apply.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { chatItem, exampleDeclarationsOracle } from "./support/ingestion.ts";
import { stopErasureAtStep } from "./support/ingestion-erasure-settle.ts";
import { firstErasureRequestId } from "./support/ingestion-erasure.ts";
import {
  newStateHome,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { parseJsonRecord } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const runClock = "2026-05-15T12:00:00Z";

async function rhythmStatus(cli: ReturnType<typeof fixtureWiki>, wiki: string) {
  const outcome = await cli.inProcess(["rhythm", "status", "--wiki", wiki]);
  if (outcome.kind !== "envelope") {
    throw new Error("Expected an envelope from rhythm status.");
  }
  return outcome;
}

async function calendarWiki(stateHome: string) {
  const wiki = createChapterApplyWiki();
  writeSecondPerson(wiki, "person_bea");
  writeSecondPerson(wiki, "person_cy");
  const cli = calendarBriefCli(stateHome, runClock);
  await pushCalendarItems(cli, wiki, [
    { id: "cal-1", record: "person_cy", occurred: "2026-05-15T15:00:00Z" },
    { id: "cal-2", record: "person_ada", occurred: "2026-05-15T18:00:00Z" },
    { id: "cal-3", record: "person_ada", occurred: "2026-06-20T09:00:00Z" },
  ]);
  return { cli, wiki };
}

function titleNote(wiki: string, notePath: string, title: string): void {
  const path = join(wiki, notePath);
  const text = readFileSync(path, "utf8");
  writeFileSync(
    path,
    text.replace("family: person\n", `family: person\ntitle: ${title}\n`),
  );
}

function problemDetails(data: unknown): readonly string[] {
  return problemField(data, "detail");
}

function problemLines(data: unknown): readonly string[] {
  return problemField(data, "line");
}

function problemField(data: unknown, field: string): readonly string[] {
  const problems: unknown =
    typeof data === "object" && data !== null
      ? Reflect.get(data, "problems")
      : undefined;
  return Array.isArray(problems)
    ? problems.map((problem: unknown) =>
        String(
          typeof problem === "object" && problem !== null
            ? Reflect.get(problem, field)
            : "",
        ),
      )
    : [];
}

async function listedWiki(stateHome: string) {
  const { cli, wiki } = await calendarWiki(stateHome);
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2025-11-01T00:00:00Z",
      through: "2025-12-01T00:00:00Z",
    },
    records: ["person_bea"],
    items: [
      chatItem("uncited-1", {
        record: "person_bea",
        occurred: "2025-11-10T09:00:00Z",
      }),
    ],
  });
  titleNote(wiki, "wiki/people/ada-mercer.md", "Ada Mercer");
  titleNote(wiki, "wiki/people/person_cy.md", "Cy Example");
  return { cli, wiki };
}

const listedData = {
  today: [
    { record: "person_cy", title: "Cy Example", at: "2026-05-15T15:00:00Z" },
    { record: "person_ada", title: "Ada Mercer", at: "2026-05-15T18:00:00Z" },
  ],
  briefs: { rebuiltToday: 0 },
  uncited: [{ record: "person_bea", count: 1 }],
  problems: [],
};

const processEnvironment = (stateHome: string) => ({
  XDG_STATE_HOME: stateHome,
  FIXTURE_WIKI_INGESTION: "on",
  FIXTURE_WIKI_RELATIONSHIP: "on",
  FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
  FIXTURE_WIKI_SCHEDULED_CALENDAR: "1",
  FIXTURE_WIKI_CLOCK: runClock,
  FIXTURE_WIKI_INGESTION_CLOCK: runClock,
  FIXTURE_WIKI_FAMILY_CLOCK: runClock,
  FIXTURE_WIKI_TIME_ZONE: "Europe/Lisbon",
});

describe("rhythm status lists", () => {
  test("today lists two records earliest first, briefs and uncited are read, and nothing changes", async () => {
    const stateHome = newStateHome();
    const { cli, wiki } = await listedWiki(stateHome);
    const before = bytesOfFolders([stateHome, wiki]);
    const outcome = await rhythmStatus(cli, wiki);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.message).toBe("Read what each rhythm owes today.");
    expect(outcome.envelope.result.data).toEqual(listedData);
    expect(bytesOfFolders([stateHome, wiki])).toEqual(before);
  });

  test(
    "a real process with every fixture clock and the time zone set reads the lists, prints one plain line per list and changes nothing",
    async () => {
      const stateHome = newStateHome();
      const { cli, wiki } = await listedWiki(stateHome);
      const refreshed = await runBriefRefreshInProcess(cli, wiki, [
        "--record",
        "person_ada",
      ]);
      expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
      const before = bytesOfFolders([stateHome, wiki]);
      const argv = ["rhythm", "status", "--wiki", wiki];
      const env = processEnvironment(stateHome);
      const json = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [...argv, "--json"],
        env,
      });
      expect(exitCodeOf(json, "rhythm status --json"), json.stdout).toBe(0);
      expect(parseJsonRecord(json.stdout, "rhythm status")).toMatchObject({
        result: { data: { ...listedData, briefs: { rebuiltToday: 1 } } },
      });
      const plain = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv,
        env,
      });
      expect(exitCodeOf(plain, "rhythm status"), plain.stderr).toBe(0);
      expect(plain.stdout.trimEnd().split("\n")).toEqual([
        "Read what each rhythm owes today.",
        "Today: Cy Example, Ada Mercer.",
        "Briefs rebuilt today: 1 record.",
        "Uncited: 1 item across 1 record.",
      ]);
      expect(bytesOfFolders([stateHome, wiki])).toEqual(before);
    },
    testTimeoutForCommands(2),
  );

  test("a record whose note the surface refuses is left out of the lists and named as one problem", async () => {
    const stateHome = newStateHome();
    const { wiki } = await listedWiki(stateHome);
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
        clock: () => new Date(runClock),
      },
      noteSurface: (args): NoteSurface => {
        const inner = obsidianNoteSurface(args);
        return {
          ...inner,
          read: (recordId, section, options) =>
            recordId === "person_cy"
              ? Promise.resolve({
                  kind: "refused",
                  fault: {
                    kind: "unavailable",
                    repair: "Read the note again.",
                  },
                })
              : inner.read(recordId, section, options),
        };
      },
    });
    const outcome = await rhythmStatus(cli, wiki);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.data).toMatchObject({
      today: [listedData.today[1]],
      uncited: listedData.uncited,
      problems: [
        {
          raisedBy: "family-check",
          check: "refused",
          kind: "record-refused",
          line: "A record could not be read, so the lists leave it out; run family check for the finding.",
        },
      ],
    });
    expect(problemDetails(outcome.envelope.result.data)).toEqual([
      expect.stringContaining("Read the note again."),
    ]);
  });

  const runDays = [
    ["local 23:59 the day before is not counted", "2026-05-14T22:59:00Z", 0],
    ["local 00:00 is counted", "2026-05-14T23:00:00Z", 1],
    ["local 00:30 read at 07:00 is counted", "2026-05-14T23:30:00Z", 1],
    [
      "local 23:30 read the next morning is not counted",
      "2026-05-14T22:30:00Z",
      0,
    ],
  ] as const;

  for (const [label, rebuiltAt, expected] of runDays) {
    test(`briefs.rebuiltToday: a rebuild at ${label}`, async () => {
      const stateHome = newStateHome();
      const { wiki } = await calendarWiki(stateHome);
      const rebuild = calendarBriefCli(stateHome, rebuiltAt);
      const refreshed = await runBriefRefreshInProcess(rebuild, wiki, [
        "--record",
        "person_ada",
      ]);
      expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
      const read = calendarBriefCli(stateHome, "2026-05-15T06:00:00Z");
      const outcome = await rhythmStatus(read, wiki);
      expect(outcome.exitCode, outcome.envelope.message).toBe(0);
      expect(outcome.envelope.result.data).toMatchObject({
        briefs: { rebuiltToday: expected },
      });
    });
  }

  test("briefs.rebuiltToday counts records, not blocks, on a daylight-saving change day", async () => {
    const stateHome = newStateHome();
    const { wiki } = await calendarWiki(stateHome);
    const rebuild = calendarBriefCli(stateHome, "2026-03-29T00:30:00Z");
    const refreshed = await runBriefRefreshInProcess(rebuild, wiki, ["--all"]);
    expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
    const read = calendarBriefCli(stateHome, "2026-03-29T06:00:00Z");
    const outcome = await rhythmStatus(read, wiki);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.data).toMatchObject({
      briefs: { rebuiltToday: 2 },
    });
  });
});

describe("rhythm status on a store that cannot be used", () => {
  test("a pending erasure and a corrupt store each give exit 0, null lists and one store problem, changing nothing", async () => {
    const pendingHome = newStateHome();
    const pending = await calendarWiki(pendingHome);
    stopErasureAtStep({
      stateHome: pendingHome,
      requestIdText: firstErasureRequestId,
      record: "person_ada",
      stopAt: "after-remove",
    });
    const corruptHome = newStateHome();
    const corrupt = await calendarWiki(corruptHome);
    writeFileSync(storePathIn(corruptHome), "not a database at all");
    const cases = [
      { home: pendingHome, ...pending, kind: "pending-erasure" },
      { home: corruptHome, ...corrupt, kind: "corrupt" },
    ] as const;
    for (const entry of cases) {
      const folders = [storeFolderIn(entry.home), entry.home, entry.wiki];
      const before = bytesOfFolders(folders);
      const outcome = await rhythmStatus(entry.cli, entry.wiki);
      expect(outcome.exitCode, outcome.envelope.message).toBe(0);
      expect(outcome.envelope.result.data).toMatchObject({
        today: null,
        briefs: null,
        uncited: null,
        problems: [{ raisedBy: "store", kind: entry.kind }],
      });
      const lines = problemLines(outcome.envelope.result.data);
      expect(lines).toHaveLength(1);
      for (const line of lines) {
        expect([...line].length, line).toBeLessThanOrEqual(120);
      }
      expect(lines.filter((line) => line.includes("/"))).toEqual([]);
      expect(bytesOfFolders(folders)).toEqual(before);
    }
  });
});
