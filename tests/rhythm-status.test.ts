import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import type { NoteSurface } from "../src/note-surface/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  pushCalendarItems,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { chatItem } from "./support/ingestion.ts";
import { stopErasureAtStep } from "./support/ingestion-erasure-settle.ts";
import { firstErasureRequestId } from "./support/ingestion-erasure.ts";
import {
  newStateHome,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { parseJsonRecord } from "./support/json.ts";
import {
  bytesOfFolders,
  rhythmCli,
  rhythmPersonPath,
  rhythmProcessEnvironment,
  rhythmWiki,
} from "./support/rhythm-status.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const runClock = "2026-05-15T12:00:00Z";

async function rhythmStatus(cli: ReturnType<typeof fixtureWiki>, wiki: string) {
  const outcome = await cli.inProcess(["rhythm", "status", "--wiki", wiki]);
  if (outcome.kind !== "envelope") {
    throw new Error("Expected an envelope from rhythm status.");
  }
  return outcome;
}

const people = [
  { recordId: "person_ada", name: "Ada Mercer" },
  { recordId: "person_bea", name: "Bea Quill" },
  { recordId: "person_cy", name: "Cy Example" },
] as const;

async function calendarWiki(stateHome: string) {
  const wiki = rhythmWiki(people);
  const cli = rhythmCli(stateHome, { clock: runClock });
  await pushCalendarItems(cli, wiki, [
    { id: "cal-1", record: "person_cy", occurred: "2026-05-15T15:00:00Z" },
    { id: "cal-2", record: "person_ada", occurred: "2026-05-15T18:00:00Z" },
    { id: "cal-3", record: "person_ada", occurred: "2026-06-20T09:00:00Z" },
  ]);
  return { cli, wiki };
}

function morningLineIn(value: unknown, inside?: "data"): string {
  const data: unknown =
    inside === undefined || typeof value !== "object" || value === null
      ? value
      : Reflect.get(value, inside);
  const line: unknown =
    typeof data === "object" && data !== null
      ? Reflect.get(data, "morningLine")
      : undefined;
  if (typeof line !== "string") throw new Error("Expected a morning line.");
  return line;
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
  return { cli, wiki };
}

const listedData = {
  today: [
    { record: "person_cy", title: "Cy Example", at: "2026-05-15T15:00:00Z" },
    { record: "person_ada", title: "Ada Mercer", at: "2026-05-15T18:00:00Z" },
  ],
  briefs: { rebuiltToday: 0, outOfDate: [] },
  uncited: [{ record: "person_bea", count: 1 }],
  problems: [],
};

describe("rhythm status lists", () => {
  test("today lists two records earliest first, briefs and uncited are read, and nothing changes", async () => {
    const stateHome = newStateHome();
    const { cli, wiki } = await listedWiki(stateHome);
    const before = bytesOfFolders([stateHome, wiki]);
    const outcome = await rhythmStatus(cli, wiki);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.data).toMatchObject(listedData);
    expect(outcome.envelope.message).toBe(
      morningLineIn(outcome.envelope.result.data),
    );
    expect(outcome.envelope.message).toStartWith(
      "Problems: none. Today: Cy Example, Ada Mercer. Briefs rebuilt: 0.",
    );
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
      const env = rhythmProcessEnvironment(stateHome, runClock);
      const json = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [...argv, "--json"],
        env,
      });
      expect(exitCodeOf(json, "rhythm status --json"), json.stdout).toBe(0);
      const parsed = parseJsonRecord(json.stdout, "rhythm status");
      expect(parsed).toMatchObject({
        result: {
          data: {
            ...listedData,
            briefs: {
              rebuiltToday: 1,
              outOfDate: [{ record: "person_ada", outOfDate: false }],
            },
          },
        },
      });
      const morningLine = morningLineIn(parsed["result"], "data");
      const plain = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv,
        env,
      });
      expect(exitCodeOf(plain, "rhythm status"), plain.stderr).toBe(0);
      expect(plain.stdout.trimEnd().split("\n")).toEqual([
        morningLine,
        "Today: Cy Example, Ada Mercer.",
        "Briefs rebuilt today: 1 record.",
        "Uncited: 1 item across 1 record.",
      ]);
      expect(bytesOfFolders([stateHome, wiki])).toEqual(before);
    },
    testTimeoutForCommands(2),
  );

  test("a record whose note the surface refuses is left out of the lists, and the refused family check is the one problem", async () => {
    const stateHome = newStateHome();
    const { wiki } = await listedWiki(stateHome);
    const cli = rhythmCli(stateHome, {
      clock: runClock,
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
          kind: "refused",
          line: "Family check could not run; run family check for the repair.",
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
      const rebuild = rhythmCli(stateHome, { clock: rebuiltAt });
      const refreshed = await runBriefRefreshInProcess(rebuild, wiki, [
        "--record",
        "person_ada",
      ]);
      expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
      const read = rhythmCli(stateHome, { clock: "2026-05-15T06:00:00Z" });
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
    const rebuild = rhythmCli(stateHome, { clock: "2026-03-29T00:30:00Z" });
    for (const record of ["person_ada", "person_cy"]) {
      const refreshed = await runBriefRefreshInProcess(rebuild, wiki, [
        "--record",
        record,
      ]);
      expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
    }
    const read = rhythmCli(stateHome, { clock: "2026-03-29T06:00:00Z" });
    const outcome = await rhythmStatus(read, wiki);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.data).toMatchObject({
      briefs: { rebuiltToday: 2 },
    });
  });
});

describe("rhythm status on a store that cannot be used", () => {
  test("a pending erasure and a corrupt store each give exit 0, null lists, unknown in the morning line and one store problem with its repair, changing nothing", async () => {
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
      expect(morningLineIn(outcome.envelope.result.data)).toMatch(
        /^Problems: .+ Today: unknown\. Briefs rebuilt: unknown\. Needs you: unknown\.$/u,
      );
      expect(problemDetails(outcome.envelope.result.data)).toEqual([
        expect.stringMatching(/\S/u),
      ]);
      const lines = problemLines(outcome.envelope.result.data);
      expect(lines).toHaveLength(1);
      for (const line of lines) {
        expect([...line].length, line).toBeLessThanOrEqual(120);
      }
      expect(lines.filter((line) => line.includes("/"))).toEqual([]);
      expect(bytesOfFolders(folders)).toEqual(before);
    }
  });

  test("a closed store still lists the family check findings that need no store", async () => {
    const stateHome = newStateHome();
    const { cli, wiki } = await calendarWiki(stateHome);
    stopErasureAtStep({
      stateHome,
      requestIdText: firstErasureRequestId,
      record: "person_ada",
      stopAt: "after-remove",
    });
    const notePath = rhythmPersonPath(wiki, "Bea Quill");
    writeFileSync(
      notePath,
      readFileSync(notePath, "utf8").replace(
        "## My notes\n",
        "## My notes\n\nWIKI_RULE_MARKER\n",
      ),
    );
    const outcome = await rhythmStatus(cli, wiki);
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.data).toMatchObject({
      today: null,
      problems: [
        { raisedBy: "store", kind: "pending-erasure" },
        {
          raisedBy: "family-check",
          check: "wiki-rule",
          line: "The note for a record breaks a wiki rule; run family check for the finding.",
        },
      ],
    });
  });
});
