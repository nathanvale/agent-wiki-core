import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  calendarBriefCli,
  pushCalendarItems,
  runBriefRefreshInProcess,
  writeSecondPerson,
} from "./support/brief-refresh.ts";
import { createChapterApplyWiki } from "./support/chapter-apply.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { chatItem } from "./support/ingestion.ts";
import { stopErasureAtStep } from "./support/ingestion-erasure-settle.ts";
import { firstErasureRequestId } from "./support/ingestion-erasure.ts";
import {
  newStateHome,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";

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
    { id: "cal-1", record: "person_cy", occurred: "2026-05-15T18:00:00Z" },
    { id: "cal-2", record: "person_ada", occurred: "2026-05-15T15:00:00Z" },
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

function problemLines(data: unknown): readonly string[] {
  const problems: unknown =
    typeof data === "object" && data !== null
      ? Reflect.get(data, "problems")
      : undefined;
  return Array.isArray(problems)
    ? problems.map((problem: unknown) =>
        String(
          typeof problem === "object" && problem !== null
            ? Reflect.get(problem, "line")
            : "",
        ),
      )
    : [];
}

describe("rhythm status lists", () => {
  test("today lists two records earliest first, briefs and uncited are read, and nothing changes", async () => {
    const stateHome = newStateHome();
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
    const before = bytesOfFolders([stateHome, wiki]);
    const outcome = await rhythmStatus(cli, wiki);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.message).toBe("Read what each rhythm owes today.");
    expect(outcome.envelope.result.data).toEqual({
      today: [
        {
          record: "person_ada",
          title: "Ada Mercer",
          at: "2026-05-15T15:00:00Z",
        },
        {
          record: "person_cy",
          title: "Cy Example",
          at: "2026-05-15T18:00:00Z",
        },
      ],
      briefs: { rebuiltToday: 0 },
      uncited: [{ record: "person_bea", count: 1 }],
      problems: [],
    });
    expect(bytesOfFolders([stateHome, wiki])).toEqual(before);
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
      expect(lines.map((line) => [...line].length <= 120)).toEqual([true]);
      expect(lines.filter((line) => line.includes("/"))).toEqual([]);
      expect(bytesOfFolders(folders)).toEqual(before);
    }
  });
});
