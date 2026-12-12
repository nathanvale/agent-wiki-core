import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { unfinishedNextSteps } from "../src/ingestion/state-report/rules.ts";
import { readRhythmStatus } from "../src/relationship/rhythm-status/read.ts";
import type { RhythmRecordsAnswer } from "../src/relationship/rhythm-status/read.ts";
import {
  noteTitleOf,
  problemLineLimit,
  problemLineOf,
  stateReportLines,
} from "../src/relationship/rhythm-status/rules.ts";
import { parseLocalDay } from "../src/shared/local-day/rules.ts";
import { appliedBriefWiki } from "./support/brief-refresh.ts";
import {
  deleteMarkedBlock,
  draftAuditClock,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { parseJsonRecord } from "./support/json.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const runDay = parseLocalDay("2026-05-15");
const runInstant = new Date("2026-05-15T12:00:00Z");
const readLists: RhythmRecordsAnswer = {
  kind: "read",
  value: { today: [], rebuiltToday: 0, uncited: [] },
};

function statusInput(overrides: {
  readonly readRecords?: () => Promise<RhythmRecordsAnswer>;
  readonly stateRefused?: boolean;
}) {
  if (runDay === null) throw new Error("Expected a local day.");
  return {
    cli: "fixture-wiki",
    wikiRoot: ingestionWiki({ storeId: null }),
    environment: { XDG_STATE_HOME: newStateHome() },
    calendar: {
      read: () => ({ ok: true as const, instant: runInstant, day: runDay }),
    },
    readStateReport: () =>
      Promise.resolve(
        overrides.stateRefused === true
          ? {
              kind: "refused" as const,
              reason: "state-report" as const,
              message: "The state folder cannot be read.",
            }
          : {
              kind: "read" as const,
              unfinished: [],
              pendingErasures: [],
              storeConditions: [],
            },
      ),
    readRecords: overrides.readRecords ?? (() => Promise.resolve(readLists)),
  };
}

describe("rhythm problem lines", () => {
  test("a long title is cut on a grapheme boundary, ends in ..., keeps the fixed text and drops format characters", () => {
    const family = "\u{1F469}‍\u{1F469}‍\u{1F467}";
    const title = `Amélie­ ${family}`.repeat(20).slice(0, 400);
    const line = problemLineOf(stateReportLines["chapter-apply"], title);
    expect([...line].length).toBeLessThanOrEqual(problemLineLimit);
    expect(line.startsWith("A chapter apply for ")).toBe(true);
    expect(line.endsWith("... never finished; run it again.")).toBe(true);
    expect(line.includes("­")).toBe(false);
    const kept = line.slice(
      "A chapter apply for ".length,
      line.indexOf("... never finished"),
    );
    const segments = [
      ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
        kept,
      ),
    ].map((part) => part.segment);
    expect(segments.join("")).toBe(kept);
    expect(kept.at(-1)).not.toBe("‍");
    expect(kept.endsWith("\uD83D")).toBe(false);
  });

  test("a short title is kept whole and no title gives the fixed text", () => {
    expect(problemLineOf(stateReportLines.note, "Bea")).toBe(
      "A note write for Bea never finished; check the note by hand.",
    );
    expect(problemLineOf(stateReportLines.push, null)).toBe(
      "A push never finished; push the same batch again.",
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
  test("a busy store read after a clean condition read gives null lists and one store problem", async () => {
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

  test("a refused state report read gives one state-unreadable problem and keeps the lists", async () => {
    const read = await readRhythmStatus(statusInput({ stateRefused: true }));
    expect(read).toEqual({
      kind: "read",
      data: {
        today: [],
        briefs: { rebuiltToday: 0 },
        uncited: [],
        problems: [
          {
            raisedBy: "state-report",
            kind: "state-unreadable",
            detail: "The state folder cannot be read.",
            line: "The tool's state cannot be read; run state report for the repair.",
          },
        ],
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
    XDG_STATE_HOME: stateHome,
    HOME: stateHome,
    FIXTURE_CRASH_AT: crashAt,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
    FIXTURE_WIKI_CLOCK: draftAuditClock,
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
      expect(lines[0]).toBe("Read what each rhythm owes today.");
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
