import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { unfinishedNextSteps } from "../src/ingestion/state-report/rules.ts";
import { readRhythmStatus } from "../src/relationship/rhythm-status/read.ts";
import type { RhythmRecordsAnswer } from "../src/relationship/rhythm-status/read.ts";
import {
  noteTitleOf,
  problemLineOf,
} from "../src/relationship/rhythm-status/rules.ts";
import { parseLocalDay, parseLogWeek } from "../src/shared/local-day/rules.ts";
import type { FamilyFindingsRead } from "../src/family/check-read/rules.ts";
import { appliedBriefWiki } from "./support/brief-refresh.ts";
import {
  deleteMarkedBlock,
  draftAuditClock,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
} from "./support/ingestion-wiki.ts";
import { parseJsonRecord } from "./support/json.ts";
import { rhythmProcessEnvironment } from "./support/rhythm-status.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const runDay = parseLocalDay("2026-05-15");
const runInstant = new Date("2026-05-15T12:00:00Z");
const emptyRecordLists = {
  today: [],
  rebuiltToday: 0,
  outOfDate: [],
  uncited: [],
  checkIn: { week: logWeekOf("2026-W19"), done: true },
  chapters: [],
  needsOwner: { suggestions: 0, dueNextTimeNotes: 0, staleFacts: 0 },
  pendingSuggestions: [],
};
const readLists: RhythmRecordsAnswer = {
  kind: "read",
  value: emptyRecordLists,
  recordFaults: [],
  noteTitles: new Map(),
};
const emptyStatusLists = {
  today: [],
  briefs: { rebuiltToday: 0, outOfDate: [] },
  uncited: [],
  checkIn: { week: logWeekOf("2026-W19"), done: true },
  chapters: [],
  needsOwner: { suggestions: 0, dueNextTimeNotes: 0, staleFacts: 0 },
  pendingSuggestions: [],
};

function logWeekOf(text: string) {
  const week = parseLogWeek(text);
  if (week === null) throw new Error(`Expected a log week: ${text}`);
  return week;
}
const fixedLine = (title: string | null) =>
  `A chapter apply for ${title ?? "a record"} never finished; run it again.`;
const fixedLength = [...fixedLine("")].length;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function cleanedTitle(title: string): string {
  return title.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ");
}

function keptTitleOf(line: string): string {
  const start = "A chapter apply for ".length;
  const end = line.indexOf(" never finished; run it again.");
  return line.slice(start, end).replace(/\.\.\.$/u, "");
}

function cutFault(title: string): string | null {
  const line = problemLineOf(fixedLine, title);
  const cleaned = cleanedTitle(title);
  const kept = keptTitleOf(line);
  const boundaries = new Set(
    [...graphemes.segment(cleaned)].map((part) => part.index),
  );
  if ([...line].length > 120) return `over 120: ${line}`;
  if (!cleaned.startsWith(kept)) return `not a prefix: ${line}`;
  if (!boundaries.has(kept.length)) return `split grapheme: ${line}`;
  if (!line.includes(`${kept}... never finished`))
    return `no cut mark: ${line}`;
  return null;
}

const busyStoreCondition = {
  storeId: firstStoreId,
  store: `${firstStoreId}.sqlite`,
  condition: "busy" as const,
  message: "The item store is busy.",
  repair: "wait for the running write to finish.",
};

function statusInput(overrides: {
  readonly readRecords?: () => Promise<RhythmRecordsAnswer>;
  readonly readFamilyFindings?: () => Promise<FamilyFindingsRead>;
  readonly stateRefused?: boolean;
  readonly selectedStore?: boolean;
}) {
  if (runDay === null) throw new Error("Expected a local day.");
  return {
    cli: "fixture-wiki",
    wikiRoot: ingestionWiki({
      storeId: overrides.selectedStore === true ? firstStoreId : null,
    }),
    environment: { XDG_STATE_HOME: newStateHome() },
    calendar: {
      read: () => ({ ok: true as const, instant: runInstant, day: runDay }),
    },
    readStateReport: () =>
      Promise.resolve(
        overrides.stateRefused === true
          ? {
              kind: "refused" as const,
              message: "The state folder cannot be read.",
            }
          : {
              kind: "read" as const,
              unfinished: [],
              pendingErasures: [],
              storeConditions:
                overrides.selectedStore === true ? [busyStoreCondition] : [],
            },
      ),
    readRecords: overrides.readRecords ?? (() => Promise.resolve(readLists)),
    readFamilyFindings:
      overrides.readFamilyFindings ??
      (() => Promise.resolve({ kind: "findings" as const, findings: [] })),
  };
}

describe("rhythm problem lines", () => {
  test("a long title is cut on a grapheme boundary at every alignment, ends in ..., keeps the fixed text and drops format characters", () => {
    const emoji = "\u{1F1F5}\u{1F1F9}\u{1F44B}\u{1F3FD}1\u{FE0F}\u{20E3}";
    const unit = `Ame\u{0301}lie\u{00AD} ${emoji} `;
    const faults = Array.from({ length: 24 }, (_, shift) =>
      cutFault(`${"x".repeat(shift)}${unit.repeat(12)}`),
    ).filter((fault) => fault !== null);
    expect(faults).toEqual([]);
    const line = problemLineOf(fixedLine, unit.repeat(12));
    expect(line).toStartWith("A chapter apply for ");
    expect(line).toEndWith("... never finished; run it again.");
    expect(line).not.toContain("\u{00AD}");
  });

  test("a line of exactly 120 code points is kept whole, and one more cuts the title", () => {
    const fits = "a".repeat(120 - fixedLength);
    expect(problemLineOf(fixedLine, fits)).toBe(fixedLine(fits));
    const cut = problemLineOf(fixedLine, `${fits}b`);
    expect([...cut].length).toBeLessThanOrEqual(120);
    expect(cut).toContain("... never finished");
  });

  test("no title gives the fixed text", () => {
    expect(problemLineOf(fixedLine, null)).toBe(
      "A chapter apply for a record never finished; run it again.",
    );
  });

  test("only a normal note shows its title", () => {
    expect([
      noteTitleOf({ level: "normal", title: "Ada" }),
      noteTitleOf({ level: "normal", title: null }),
      noteTitleOf({ level: "high", title: "Ada" }),
      noteTitleOf({ level: "strictest", title: "Ada" }),
    ]).toEqual(["Ada", "a record", "a record", "a record"]);
  });
});

describe("rhythm status reader answers", () => {
  test("a busy store answer from the records reader gives null lists and one store problem", async () => {
    const read = await readRhythmStatus(
      statusInput({
        readRecords: () =>
          Promise.resolve({
            kind: "store-refused",
            reason: "busy",
            message: "The item store is busy.",
          }),
      }),
    );
    expect(read).toMatchObject({
      kind: "read",
      data: {
        today: null,
        briefs: null,
        uncited: null,
        problems: [
          {
            raisedBy: "store",
            kind: "busy",
            detail: "The item store is busy.",
          },
        ],
      },
    });
  });

  test("a store condition the state report names for the selected store is kept when the first inspection found the store clean", async () => {
    const read = await readRhythmStatus(statusInput({ selectedStore: true }));
    expect(read).toMatchObject({
      kind: "read",
      data: {
        today: [],
        problems: [
          {
            raisedBy: "store",
            kind: "busy",
            detail: "The item store is busy.",
          },
        ],
      },
    });
  });

  test("a store the records read already named is not named again from the state report", async () => {
    const read = await readRhythmStatus(
      statusInput({
        selectedStore: true,
        readRecords: () =>
          Promise.resolve({
            kind: "store-refused",
            reason: "corrupt",
            message: "The store file is corrupt.",
          }),
      }),
    );
    expect(read).toMatchObject({
      kind: "read",
      data: {
        today: null,
        problems: [{ raisedBy: "store", kind: "corrupt" }],
      },
    });
  });

  test("a refused state report read gives one state-unreadable problem and keeps the lists", async () => {
    const read = await readRhythmStatus(statusInput({ stateRefused: true }));
    const line =
      "The tool's state cannot be read; run state report for the repair.";
    const morningLine = `Problems: ${line.slice(0, -1)}. Today: nobody booked. Briefs rebuilt: 0. Needs you: nothing.`;
    expect(read).toEqual({
      kind: "read",
      message: morningLine,
      data: {
        ...emptyStatusLists,
        problems: [
          {
            raisedBy: "state-report",
            kind: "state-unreadable",
            detail: "The state folder cannot be read.",
            line,
          },
        ],
        morningLine,
      },
    });
  });

  test("a non-store records refusal gives one family-check problem", async () => {
    const read = await readRhythmStatus(
      statusInput({
        readRecords: () =>
          Promise.resolve({ kind: "refused", message: "Bad weekly log." }),
      }),
    );
    expect(read).toMatchObject({
      kind: "read",
      data: {
        today: null,
        problems: [
          {
            raisedBy: "family-check",
            check: "refused",
            detail: "Bad weekly log.",
          },
        ],
      },
    });
  });

  test("a record the surface refuses becomes one family-check problem and the other records stay listed", async () => {
    const read = await readRhythmStatus(
      statusInput({
        readRecords: () =>
          Promise.resolve({
            ...readLists,
            value: { ...emptyRecordLists, rebuiltToday: 2 },
            recordFaults: ["The note is being published. Repair: wait."],
          }),
      }),
    );
    const morningLine =
      "Problems: A record could not be read, so the lists leave it out; run family check for the finding. Today: nobody booked. Briefs rebuilt: 2. Needs you: nothing.";
    expect(read).toEqual({
      kind: "read",
      message: morningLine,
      data: {
        ...emptyStatusLists,
        briefs: { rebuiltToday: 2, outOfDate: [] },
        problems: [
          {
            raisedBy: "family-check",
            check: "refused",
            kind: "record-refused",
            detail: "The note is being published. Repair: wait.",
            line: "A record could not be read, so the lists leave it out; run family check for the finding.",
          },
        ],
        morningLine,
      },
    });
  });

  test("problems come in the order store, state report, family check", async () => {
    const read = await readRhythmStatus(
      statusInput({
        stateRefused: true,
        readRecords: () =>
          Promise.resolve({
            kind: "store-refused",
            reason: "corrupt",
            message: "The store file is corrupt.",
          }),
        readFamilyFindings: () =>
          Promise.resolve({
            kind: "findings",
            findings: [
              {
                path: "wiki/people/ada-example.md",
                check: "wiki-rule",
                kind: "fixture-note-rule",
                detail: "Marker found.",
              },
            ],
          }),
      }),
    );
    if (read.kind !== "read") throw new Error("Expected a read.");
    expect(
      read.data.problems.map((problem) => [problem.raisedBy, problem.kind]),
    ).toEqual([
      ["store", "corrupt"],
      ["state-report", "state-unreadable"],
      ["family-check", "fixture-note-rule"],
    ]);
  });

  test("a clock fault refuses the run with the clock's message", async () => {
    const read = await readRhythmStatus({
      ...statusInput({}),
      calendar: { read: () => ({ ok: false, message: "The clock failed." }) },
    });
    expect(read).toEqual({ kind: "refused", message: "The clock failed." });
  });
});

function processEnv(stateHome: string, crashAt: string) {
  return {
    ...rhythmProcessEnvironment(stateHome, draftAuditClock),
    HOME: stateHome,
    FIXTURE_CRASH_AT: crashAt,
  };
}

describe("rhythm status in a real process", () => {
  test(
    "an unfinished brief refresh is a state-report problem with its next step, and running it again clears it",
    async () => {
      const fixture = await appliedBriefWiki();
      const applied = readFileSync(fixture.notePath, "utf8");
      overwriteNoteFile(
        fixture.notePath,
        deleteMarkedBlock(applied, "Coming up"),
      );
      const brief = ["brief", "refresh", "--wiki", fixture.wiki, "--all"];
      const crashed = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv: brief,
        env: processEnv(fixture.stateHome, "before-temp-file"),
      });
      expect(crashed.kind, crashed.stderr).toBe("signalled");
      const status = ["rhythm", "status", "--wiki", fixture.wiki];
      const env = processEnv(fixture.stateHome, "never");
      const json = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [...status, "--json"],
        env,
      });
      expect(
        exitCodeOf(json, "rhythm status --json"),
        `${json.stderr}${json.stdout}`,
      ).toBe(0);
      expect(parseJsonRecord(json.stdout, "rhythm status")).toMatchObject({
        result: {
          data: {
            problems: [
              {
                raisedBy: "state-report",
                kind: "brief-refresh",
                detail: unfinishedNextSteps["brief-refresh"],
              },
              {
                raisedBy: "family-check",
                check: "view",
                kind: "view-differs",
                line: "A record: a generated block was edited by hand. Run brief refresh --rescue with the owner present.",
              },
            ],
          },
        },
      });
      const plain = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: status,
        env,
      });
      expect(
        exitCodeOf(plain, "rhythm status"),
        `${plain.stderr}${plain.stdout}`,
      ).toBe(0);
      const lines = plain.stdout.trimEnd().split("\n");
      expect(lines[0]).toBe(
        "Problems: A brief refresh never finished; run the same brief refresh again +1 more. Today: nobody booked. Briefs rebuilt: 1. Needs you: check-in, 1 chapter to close.",
      );
      expect(lines).toContain(
        "Problem: A brief refresh never finished; run the same brief refresh again.",
      );
      expect(lines.filter((line) => line.startsWith("Uncited:"))).toEqual([]);
      const rerun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: brief,
        env,
      });
      expect(
        exitCodeOf(rerun, "brief refresh again"),
        `${rerun.stderr}${rerun.stdout}`,
      ).toBe(0);
      const after = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [...status, "--json"],
        env,
      });
      expect(
        exitCodeOf(after, "rhythm status after"),
        `${after.stderr}${after.stdout}`,
      ).toBe(0);
      expect(parseJsonRecord(after.stdout, "rhythm status")).toMatchObject({
        result: { data: { problems: [] } },
      });
    },
    testTimeoutForCommands(6),
  );
});
