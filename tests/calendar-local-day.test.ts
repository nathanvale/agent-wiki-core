import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  calendarCli,
  createNoteCalendarWiki,
  readCreatedField,
  relationshipWithZoneSettings,
} from "./support/calendar-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { newStateHome, runFixtureProcess } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  createWikiTable,
  noteCreateArgs,
  noteFileArgs,
  runNoteFileWithSeam,
} from "./support/note-create.ts";

type DayCase = readonly [
  timeZone: string,
  instant: string,
  expectedDay: string,
];

const localMidnightCases: readonly DayCase[] = [
  ["Australia/Melbourne", "2026-12-06T12:59:59Z", "2026-12-06"],
  ["Australia/Melbourne", "2026-12-06T13:00:00Z", "2026-12-07"],
  ["America/Los_Angeles", "2026-12-07T07:59:59Z", "2026-12-06"],
  ["America/Los_Angeles", "2026-12-07T08:00:00Z", "2026-12-07"],
];

const melbourneDstCases: readonly DayCase[] = [
  ["Australia/Melbourne", "2026-10-03T13:59:59Z", "2026-10-03"],
  ["Australia/Melbourne", "2026-10-03T14:00:00Z", "2026-10-04"],
  ["Australia/Melbourne", "2026-10-04T12:59:59Z", "2026-10-04"],
  ["Australia/Melbourne", "2026-10-04T13:00:00Z", "2026-10-05"],
  ["Australia/Melbourne", "2026-04-04T12:59:59Z", "2026-04-04"],
  ["Australia/Melbourne", "2026-04-04T13:00:00Z", "2026-04-05"],
  ["Australia/Melbourne", "2026-04-05T13:59:59Z", "2026-04-05"],
  ["Australia/Melbourne", "2026-04-05T14:00:00Z", "2026-04-06"],
];

const zoneMatrixCases: readonly DayCase[] = [
  ["Pacific/Kiritimati", "2026-05-14T09:59:59Z", "2026-05-14"],
  ["Pacific/Kiritimati", "2026-05-14T10:00:00Z", "2026-05-15"],
  ["Asia/Kolkata", "2026-05-14T18:29:59Z", "2026-05-14"],
  ["Asia/Kolkata", "2026-05-14T18:30:00Z", "2026-05-15"],
  ["Europe/Lisbon", "2026-05-14T22:59:59Z", "2026-05-14"],
  ["Europe/Lisbon", "2026-05-14T23:00:00Z", "2026-05-15"],
  ["America/New_York", "2026-07-04T03:59:59Z", "2026-07-03"],
  ["America/New_York", "2026-07-04T04:00:00Z", "2026-07-04"],
  ["Pacific/Pago_Pago", "2026-05-15T10:59:59Z", "2026-05-14"],
  ["Pacific/Pago_Pago", "2026-05-15T11:00:00Z", "2026-05-15"],
];

function createStudyCalendarWiki(
  notes: Readonly<Record<string, string>> = {},
): { readonly wikiRoot: string; readonly stateHome: string } {
  const wikiRoot = familyWikiFixture({
    table: createWikiTable,
    templates: {},
    notes,
  });
  return { wikiRoot, stateHome: newStateHome() };
}

function renderedTemplateOf(data: unknown): string {
  const record = readObject(data, "family render data", (fields) => fields);
  return readString(record["template"], "family render template");
}

function studyCreateArgs(wikiRoot: string, title: string): readonly string[] {
  return [...noteCreateArgs(wikiRoot, "study", title), "--variant", "field"];
}

function studyRenderArgs(wikiRoot: string): readonly string[] {
  return [
    "family",
    "render",
    "--wiki",
    wikiRoot,
    "--family",
    "study",
    "--variant",
    "field",
  ];
}

function assertDatedStudyOnDisk(
  wikiRoot: string,
  expectedDay: string,
  noteName: string,
  label?: string,
): string {
  const expectedPath = join(
    wikiRoot,
    `wiki/studies/${expectedDay}-${noteName}.md`,
  );
  expect(existsSync(expectedPath), label ?? expectedPath).toBe(true);
  expect(readCreatedField(expectedPath), label ?? expectedPath).toBe(
    expectedDay,
  );
  return expectedPath;
}

describe("local midnight across note create, note file and family render", () => {
  for (const [timeZone, instant, expectedDay] of localMidnightCases) {
    test(`note create in ${timeZone} at ${instant} stamps ${expectedDay}`, async () => {
      const fixture = createStudyCalendarWiki();
      const cli = calendarCli({
        stateHome: fixture.stateHome,
        calendar: { timeZone, clock: () => new Date(instant) },
      });
      const run = await cli.inProcess(
        studyCreateArgs(fixture.wikiRoot, "Midnight Study"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      assertDatedStudyOnDisk(fixture.wikiRoot, expectedDay, "midnight-study");
    });

    test(`note file in ${timeZone} at ${instant} stamps ${expectedDay}`, async () => {
      const fixture = createStudyCalendarWiki({
        "wiki/inbox/midnight-study.md":
          "# Midnight Study\n\n## Site\n\nRecorded near midnight.\n",
      });
      const cli = calendarCli({
        stateHome: fixture.stateHome,
        calendar: { timeZone, clock: () => new Date(instant) },
      });
      const run = await cli.inProcess(
        noteFileArgs(
          fixture.wikiRoot,
          "wiki/inbox/midnight-study.md",
          "study",
          "field",
        ),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      expect(
        existsSync(join(fixture.wikiRoot, "wiki/inbox/midnight-study.md")),
      ).toBe(false);
      assertDatedStudyOnDisk(fixture.wikiRoot, expectedDay, "midnight-study");
    });

    test(`family render in ${timeZone} at ${instant} renders ${expectedDay}`, async () => {
      const fixture = createStudyCalendarWiki();
      const cli = calendarCli({
        stateHome: fixture.stateHome,
        calendar: { timeZone, clock: () => new Date(instant) },
      });
      const run = await cli.inProcess(studyRenderArgs(fixture.wikiRoot));
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      expect(renderedTemplateOf(run.envelope.result.data)).toContain(
        `created: "${expectedDay}"`,
      );
    });
  }
});

describe("daylight saving in Australia/Melbourne for note create", () => {
  for (const [timeZone, instant, expectedDay] of melbourneDstCases) {
    test(`note create in ${timeZone} at ${instant} stamps ${expectedDay}`, async () => {
      const fixture = createStudyCalendarWiki();
      const cli = calendarCli({
        stateHome: fixture.stateHome,
        calendar: { timeZone, clock: () => new Date(instant) },
      });
      const run = await cli.inProcess(
        studyCreateArgs(fixture.wikiRoot, "Daylight Study"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      assertDatedStudyOnDisk(fixture.wikiRoot, expectedDay, "daylight-study");
    });
  }
});

describe("date-only headers, later-day repeat and zone defaults", () => {
  test("note file in America/Los_Angeles at 2026-12-06T20:00:00Z keeps date-only created 2026-12-06 unchanged", async () => {
    const fixture = createStudyCalendarWiki({
      "wiki/inbox/kept-date-study.md": [
        "---",
        "created: 2026-12-06",
        "reviewed: 2026-12-06",
        "---",
        "",
        "# Kept Date Study",
        "",
        "## Site",
        "",
        "Filed in Los Angeles.",
        "",
      ].join("\n"),
    });
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: {
        timeZone: "America/Los_Angeles",
        clock: () => new Date("2026-12-06T20:00:00Z"),
      },
    });
    const run = await cli.inProcess(
      noteFileArgs(
        fixture.wikiRoot,
        "wiki/inbox/kept-date-study.md",
        "study",
        "field",
      ),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    const expectedPath = assertDatedStudyOnDisk(
      fixture.wikiRoot,
      "2026-12-06",
      "kept-date-study",
    );
    expect(readFileSync(expectedPath, "utf8")).toContain(
      'reviewed: "2026-12-06"',
    );
  });

  test("note file in Australia/Melbourne stopped at 2026-12-06T12:59:59Z and repeated at 2026-12-06T13:00:00Z finishes on exact bytes with one note dated 2026-12-06", async () => {
    const fixture = createStudyCalendarWiki({
      "wiki/inbox/melbourne-repeat.md":
        "# Melbourne Repeat\n\n## Site\n\nCrossed local midnight.\n",
    });
    const argv = noteFileArgs(
      fixture.wikiRoot,
      "wiki/inbox/melbourne-repeat.md",
      "study",
      "field",
    );
    const stopped = await runNoteFileWithSeam({
      stateHome: fixture.stateHome,
      argv,
      calendar: {
        timeZone: "Australia/Melbourne",
        clock: () => new Date("2026-12-06T12:59:59Z"),
      },
      fileSeam: {
        unlink: () => {
          throw new Error("simulated crash before remove");
        },
      },
    });
    expect(stopped.kind).toBe("envelope");
    if (stopped.kind !== "envelope") return;
    expect(stopped.exitCode, stopped.envelope.message).toBe(3);
    expect(stopped.envelope.result.causeCode).toBe(
      "DOMAIN_NOTE_FILE_UNCONFIRMED",
    );
    const earlierPath = join(
      fixture.wikiRoot,
      "wiki/studies/2026-12-06-melbourne-repeat.md",
    );
    const unfiledPath = join(
      fixture.wikiRoot,
      "wiki/inbox/melbourne-repeat.md",
    );
    expect(existsSync(earlierPath)).toBe(true);
    expect(existsSync(unfiledPath)).toBe(true);
    const earlierBytes = readFileSync(earlierPath, "utf8");

    const laterCli = calendarCli({
      stateHome: newStateHome(),
      calendar: {
        timeZone: "Australia/Melbourne",
        clock: () => new Date("2026-12-06T13:00:00Z"),
      },
    });
    const repeat = await laterCli.inProcess(argv);
    expect(repeat.kind).toBe("envelope");
    if (repeat.kind !== "envelope") return;
    expect(repeat.exitCode, repeat.envelope.message).toBe(0);
    expect(repeat.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(existsSync(unfiledPath)).toBe(false);
    expect(
      existsSync(
        join(fixture.wikiRoot, "wiki/studies/2026-12-07-melbourne-repeat.md"),
      ),
    ).toBe(false);
    expect(readFileSync(earlierPath, "utf8")).toBe(earlierBytes);
    expect(readCreatedField(earlierPath)).toBe("2026-12-06");
  });

  test("note create with no declared zone at 2026-12-06T13:00:00Z uses UTC day 2026-12-06", async () => {
    const fixture = createStudyCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: { clock: () => new Date("2026-12-06T13:00:00Z") },
    });
    const created = await cli.inProcess(
      studyCreateArgs(fixture.wikiRoot, "Created Utc Study"),
    );
    expect(created.kind).toBe("envelope");
    if (created.kind !== "envelope") return;
    expect(created.exitCode, created.envelope.message).toBe(0);
    assertDatedStudyOnDisk(fixture.wikiRoot, "2026-12-06", "created-utc-study");
  });

  test("note file with no declared zone at 2026-12-06T13:00:00Z uses UTC day 2026-12-06", async () => {
    const fixture = createStudyCalendarWiki({
      "wiki/inbox/default-utc-study.md":
        "# Default Utc Study\n\n## Site\n\nNo declared zone.\n",
    });
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: { clock: () => new Date("2026-12-06T13:00:00Z") },
    });
    const filed = await cli.inProcess(
      noteFileArgs(
        fixture.wikiRoot,
        "wiki/inbox/default-utc-study.md",
        "study",
        "field",
      ),
    );
    expect(filed.kind).toBe("envelope");
    if (filed.kind !== "envelope") return;
    expect(filed.exitCode, filed.envelope.message).toBe(0);
    assertDatedStudyOnDisk(fixture.wikiRoot, "2026-12-06", "default-utc-study");
  });

  test("family render with no declared zone at 2026-12-06T13:00:00Z uses UTC day 2026-12-06", async () => {
    const fixture = createStudyCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      calendar: { clock: () => new Date("2026-12-06T13:00:00Z") },
    });
    const rendered = await cli.inProcess(studyRenderArgs(fixture.wikiRoot));
    expect(rendered.kind).toBe("envelope");
    if (rendered.kind !== "envelope") return;
    expect(rendered.exitCode, rendered.envelope.message).toBe(0);
    expect(renderedTemplateOf(rendered.envelope.result.data)).toContain(
      'created: "2026-12-06"',
    );
  });

  test("note create with relationship.timeZone Australia/Melbourne alone at 2026-12-06T13:00:00Z stamps 2026-12-07", async () => {
    const fixture = createStudyCalendarWiki();
    const cli = calendarCli({
      stateHome: fixture.stateHome,
      familyClock: () => new Date("2026-12-06T13:00:00Z"),
      relationship: relationshipWithZoneSettings("Australia/Melbourne"),
    });
    const run = await cli.inProcess(
      studyCreateArgs(fixture.wikiRoot, "Fallback Zone Study"),
    );
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") return;
    expect(run.exitCode, run.envelope.message).toBe(0);
    assertDatedStudyOnDisk(
      fixture.wikiRoot,
      "2026-12-07",
      "fallback-zone-study",
    );
  });

  test("generated zone matrix matches hand-written local days across note create, note file and family render", async () => {
    for (const [
      index,
      [timeZone, instant, expectedDay],
    ] of zoneMatrixCases.entries()) {
      const noteName = `matrix-study-${String(index + 1)}`;
      const title = `Matrix Study ${String(index + 1)}`;
      const fixture = createStudyCalendarWiki({
        [`wiki/inbox/${noteName}.md`]: `# ${title}\n\n## Site\n\nMatrix case.\n`,
      });
      const cli = calendarCli({
        stateHome: fixture.stateHome,
        calendar: { timeZone, clock: () => new Date(instant) },
      });
      const label = `${timeZone} ${instant}`;

      const created = await cli.inProcess(
        studyCreateArgs(fixture.wikiRoot, `Created ${title}`),
      );
      expect(created.kind, label).toBe("envelope");
      if (created.kind !== "envelope") continue;
      expect(created.exitCode, `${label}: ${created.envelope.message}`).toBe(0);
      assertDatedStudyOnDisk(
        fixture.wikiRoot,
        expectedDay,
        `created-${noteName}`,
        label,
      );

      const filed = await cli.inProcess(
        noteFileArgs(
          fixture.wikiRoot,
          `wiki/inbox/${noteName}.md`,
          "study",
          "field",
        ),
      );
      expect(filed.kind, label).toBe("envelope");
      if (filed.kind !== "envelope") continue;
      expect(filed.exitCode, `${label}: ${filed.envelope.message}`).toBe(0);
      assertDatedStudyOnDisk(fixture.wikiRoot, expectedDay, noteName, label);

      const rendered = await cli.inProcess(studyRenderArgs(fixture.wikiRoot));
      expect(rendered.kind, label).toBe("envelope");
      if (rendered.kind !== "envelope") continue;
      expect(rendered.exitCode, `${label}: ${rendered.envelope.message}`).toBe(
        0,
      );
      expect(
        renderedTemplateOf(rendered.envelope.result.data),
        label,
      ).toContain(`created: "${expectedDay}"`);
    }
  });

  test("fixture consumer-cli process in Australia/Melbourne at 2026-12-06T13:00:00Z writes created 2026-12-07", () => {
    const fixture = createNoteCalendarWiki();
    const run = runFixtureProcess(
      fixture.stateHome,
      studyCreateArgs(fixture.wikiRoot, "Process Melbourne Study"),
      {
        extraEnv: {
          FIXTURE_WIKI_TIME_ZONE: "Australia/Melbourne",
          FIXTURE_WIKI_FAMILY_CLOCK: "2026-12-06T13:00:00Z",
        },
      },
    );
    expect(run.exitCode, run.stderr).toBe(0);
    assertDatedStudyOnDisk(
      fixture.wikiRoot,
      "2026-12-07",
      "process-melbourne-study",
    );
  });
});
