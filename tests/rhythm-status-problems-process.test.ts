import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readRhythmStatus } from "../src/relationship/rhythm-status/read.ts";
import { missedNightAgeMilliseconds } from "../src/relationship/rhythm-status/rules.ts";
import { parseLocalDay, parseLogWeek } from "../src/shared/local-day/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  appliedBriefWiki,
  handEditBrief,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import {
  deleteMarkedBlock,
  draftAuditClock,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { newStateHome, pushArguments } from "./support/ingestion-wiki.ts";
import { parseJsonRecord } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import {
  bytesOfFolders,
  rhythmDataOf,
  rhythmPersonPath,
  rhythmProcessEnvironment,
  rhythmWiki,
} from "./support/rhythm-status.ts";
import { writeOpenRowsLogFile } from "./support/weekly-log-open-rows.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

type Fields = Readonly<Record<string, unknown>>;

function fieldsOf(value: unknown, field: string): Fields {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Expected an object at ${field}.`);
  }
  return Object.fromEntries(Object.entries(value));
}

function listOf(value: unknown, field: string): readonly Fields[] {
  if (!Array.isArray(value)) throw new Error(`Expected a list at ${field}.`);
  return value.map((entry: unknown, index) =>
    fieldsOf(entry, `${field}[${String(index)}]`),
  );
}

async function exitedJson(
  argv: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<Fields> {
  const run = await runFixtureCliProcess({
    script: "consumer-cli.ts",
    argv: [...argv, "--json"],
    env,
  });
  expect(exitCodeOf(run, argv.join(" ")), `${run.stderr}${run.stdout}`).toBe(0);
  if (run.kind !== "exited") throw new Error(`${argv.join(" ")} did not exit.`);
  const envelope = parseJsonRecord(run.stdout, argv.join(" "));
  return fieldsOf(
    fieldsOf(envelope["result"], "result")["data"],
    "result.data",
  );
}

const recordIds = /person_[a-z_]+/u;
const fingerprints = /sha256|[0-9a-f]{16}/u;

function lineFaults(problems: readonly Fields[]): readonly string[] {
  return problems.flatMap((problem) => {
    const line = String(problem["line"]);
    const faults = [
      ...([...line].length > 120 ? ["over 120"] : []),
      ...(line.includes("/") ? ["path"] : []),
      ...(recordIds.test(line) ? ["record ID"] : []),
      ...(fingerprints.test(line) ? ["fingerprint"] : []),
    ];
    return faults.map((fault) => `${fault}: ${line}`);
  });
}

function entriesOf(findings: readonly Fields[]) {
  return findings.map((finding) => ({
    check: finding["check"],
    kind: finding["kind"],
    detail: finding["detail"],
  }));
}

function processEnvironmentAt(
  stateHome: string,
  clock: string,
  ingestionClock = clock,
): Readonly<Record<string, string>> {
  return {
    ...rhythmProcessEnvironment(stateHome, clock),
    FIXTURE_WIKI_INGESTION_CLOCK: ingestionClock,
  };
}

const brokenSealRow = `L1\t2026-05-11\t2026-W20\tperson_ada\tnext-time\tAsk about the seed swap.\t-\tchat:1\t-\t-\tnormal\tv1:sha256:${"0".repeat(64)}`;

describe("rhythm status problems against the real family check and state report", () => {
  test(
    "a hand-edited block, a broken log row seal and a consumer wiki rule each appear once, equal family check's entries, and nothing changes",
    async () => {
      const fixture = await appliedBriefWiki();
      handEditBrief(fixture.notePath);
      writeFileSync(
        fixture.notePath,
        readFileSync(fixture.notePath, "utf8").replace(
          "## My notes\n",
          "## My notes\n\nWIKI_RULE_MARKER\n",
        ),
      );
      writeOpenRowsLogFile(fixture.wiki, "2026.tsv", [brokenSealRow]);
      const env = processEnvironmentAt(fixture.stateHome, draftAuditClock);
      const wikiArgs = ["--wiki", fixture.wiki];
      const before = bytesOfFolders([fixture.stateHome, fixture.wiki]);
      const status = await exitedJson(["rhythm", "status", ...wikiArgs], env);
      expect(bytesOfFolders([fixture.stateHome, fixture.wiki])).toEqual(before);
      const family = await exitedJson(["family", "check", ...wikiArgs], env);
      const state = await exitedJson(["state", "report"], env);
      const problems = listOf(status["problems"], "problems");
      const fromFamily = problems.filter(
        (problem) =>
          problem["raisedBy"] === "family-check" &&
          problem["check"] !== "refused",
      );
      expect(entriesOf(fromFamily)).toEqual(
        entriesOf(listOf(family["findings"], "findings")),
      );
      expect(
        problems.filter((problem) => problem["raisedBy"] === "state-report"),
      ).toHaveLength(listOf(state["unfinished"], "unfinished").length);
      const kinds = problems.map((problem) => problem["kind"]);
      for (const kind of ["view-differs", "seal-broken", "fixture-note-rule"]) {
        expect(
          kinds.filter((entry) => entry === kind),
          kind,
        ).toHaveLength(1);
      }
      expect(lineFaults(problems)).toEqual([]);
      expect(
        problems.find((problem) => problem["check"] === "wiki-rule")?.["line"],
      ).toBe(
        "The note for a record breaks a wiki rule; run family check for the finding.",
      );
      expect(
        problems.find((problem) => problem["check"] === "view")?.["line"],
      ).toBe(
        "A record: a generated block was edited by hand. Run brief refresh --rescue with the owner present.",
      );
    },
    testTimeoutForCommands(3),
  );

  test(
    "an unfinished chapter apply appears once with its next step, equal to state report's entry",
    async () => {
      const fixture = await setupCleanFirstChapterWiki();
      const env = processEnvironmentAt(fixture.stateHome, draftAuditClock);
      const crashed = await runFixtureCliProcess({
        script: "crash-consumer-cli.ts",
        argv: [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          fixture.draftPath,
        ],
        env: { ...env, FIXTURE_CRASH_AT: "before-temp-file" },
      });
      expect(crashed.kind, `${crashed.stderr}${crashed.stdout}`).toBe(
        "signalled",
      );
      const before = bytesOfFolders([fixture.stateHome, fixture.wiki]);
      const status = await exitedJson(
        ["rhythm", "status", "--wiki", fixture.wiki],
        env,
      );
      expect(bytesOfFolders([fixture.stateHome, fixture.wiki])).toEqual(before);
      const state = await exitedJson(["state", "report"], env);
      const fromState = listOf(status["problems"], "problems").filter(
        (problem) => problem["raisedBy"] === "state-report",
      );
      expect(listOf(state["unfinished"], "unfinished")).toHaveLength(1);
      expect(fromState).toEqual([
        {
          raisedBy: "state-report",
          kind: "chapter-apply",
          detail:
            "Next step: run the same chapter apply command again with the same draft, or rerun chapter apply --wiki <root> --record <id> --repair.",
          line: "A chapter apply for a record never finished; run it again.",
        },
      ]);
      expect(lineFaults(fromState)).toEqual([]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "a broken family table gives exit 0 and one refused problem",
    async () => {
      const stateHome = newStateHome();
      const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
      writeFileSync(join(wiki, "family-table.json"), "{ not json", "utf8");
      const env = processEnvironmentAt(stateHome, "2026-05-15T12:00:00Z");
      const status = await exitedJson(
        ["rhythm", "status", "--wiki", wiki],
        env,
      );
      expect(listOf(status["problems"], "problems")).toEqual([
        expect.objectContaining({
          raisedBy: "family-check",
          check: "refused",
          kind: "refused",
        }),
      ]);
    },
    testTimeoutForCommands(1),
  );
});

const readClock = "2026-05-15T12:00:00Z";

function hoursBefore(hours: number): string {
  return new Date(Date.parse(readClock) - Math.round(hours * 60 * 60) * 1000)
    .toISOString()
    .replace(".000Z", "Z");
}

const adaBatch = {
  version: 1,
  source: "chat",
  window: { from: "2026-05-01T00:00:00Z", through: "2026-05-14T00:00:00Z" },
  records: ["person_ada"],
  items: [
    {
      id: "c1",
      kind: "interaction",
      record: "person_ada",
      locator: "chat:c1",
      occurred: "2026-05-10T10:00:00Z",
      channel: "direct",
    },
  ],
};

async function missedNightProblems(pushedHoursBefore: readonly number[]) {
  const stateHome = newStateHome();
  const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
  const push = pushArguments(wiki, adaBatch);
  for (const hours of pushedHoursBefore) {
    const env = processEnvironmentAt(stateHome, readClock, hoursBefore(hours));
    expect(env["FIXTURE_WIKI_INGESTION_CLOCK"]).toBe(hoursBefore(hours));
    const pushed = await runFixtureCliProcess({
      script: "consumer-cli.ts",
      argv: push,
      env,
    });
    expect(
      exitCodeOf(pushed, "ingestion-batch push"),
      `${pushed.stderr}${pushed.stdout}`,
    ).toBe(0);
  }
  const status = await exitedJson(
    ["rhythm", "status", "--wiki", wiki],
    processEnvironmentAt(stateHome, readClock),
  );
  return {
    problems: listOf(status["problems"], "problems").filter(
      (problem) => problem["kind"] === "no-recent-push",
    ),
    morningLine: String(status["morningLine"]),
  };
}

describe("rhythm status missed night", () => {
  test(
    "a push 37 hours, or 36 hours and one second, before raises one no-recent-push problem that opens the morning line; 36 hours, 35 hours, an empty store and a quiet push 1 hour before raise none",
    async () => {
      expect(missedNightAgeMilliseconds).toBe(36 * 60 * 60 * 1000);
      const late = await missedNightProblems([37]);
      expect(late.problems).toEqual([
        {
          raisedBy: "store",
          kind: "no-recent-push",
          detail: `The newest push receipt arrived at ${hoursBefore(37)}. Repair: check that the nightly run ran, then push its batches.`,
          line: "No evidence pushed for over a day. Check that the nightly run ran.",
        },
      ]);
      expect(late.morningLine).toStartWith(
        "Problems: No evidence pushed for over a day. Check that the nightly run ran. Today:",
      );
      const oneSecondPast = 36 + 1 / 3600;
      expect(
        (await missedNightProblems([oneSecondPast])).problems.map(
          (problem) => problem["kind"],
        ),
        "a push 36 hours and one second before",
      ).toEqual(["no-recent-push"]);
      expect(
        (await missedNightProblems([36])).problems,
        "a push exactly 36 hours before",
      ).toEqual([]);
      expect(
        (await missedNightProblems([35])).problems,
        "a push 35 hours before",
      ).toEqual([]);
      expect(
        (await missedNightProblems([])).problems,
        "an empty store",
      ).toEqual([]);
      expect(
        (await missedNightProblems([37, 1])).problems,
        "a quiet push 1 hour before after one 37 hours before",
      ).toEqual([]);
    },
    testTimeoutForCommands(13),
  );
});

describe("rhythm status store problems beside a missed night", () => {
  test(
    "a family check store refusal stays listed after a missed night, since the missed night does not name the store",
    async () => {
      const stateHome = newStateHome();
      const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
      const pushed = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: pushArguments(wiki, adaBatch),
        env: processEnvironmentAt(stateHome, readClock, hoursBefore(37)),
      });
      expect(
        exitCodeOf(pushed, "ingestion-batch push"),
        `${pushed.stderr}${pushed.stdout}`,
      ).toBe(0);
      const today = parseLocalDay("2026-05-15");
      const week = parseLogWeek("2026-W19");
      if (today === null || week === null) {
        throw new Error("Expected a local day and a log week.");
      }
      const read = await readRhythmStatus({
        cli: "fixture-wiki",
        wikiRoot: wiki,
        environment: { XDG_STATE_HOME: stateHome },
        calendar: {
          read: () => ({ ok: true, instant: new Date(readClock), day: today }),
        },
        readStateReport: () =>
          Promise.resolve({
            kind: "read",
            unfinished: [],
            pendingErasures: [],
            storeConditions: [],
          }),
        readRecords: () =>
          Promise.resolve({
            kind: "read",
            value: {
              today: [],
              rebuiltToday: 0,
              outOfDate: [],
              uncited: [],
              checkIn: { week, done: true },
              chapters: [],
              needsOwner: {
                suggestions: 0,
                dueNextTimeNotes: 0,
                staleFacts: 0,
                reconfirmations: 0,
                proposedReopens: 0,
              },
              pendingSuggestions: [],
            },
            recordFaults: [],
            noteTitles: new Map(),
          }),
        readFamilyFindings: () =>
          Promise.resolve({
            kind: "store-refused",
            reason: "busy",
            message: "The item store is busy.",
          }),
      });
      expect(read.kind).toBe("read");
      if (read.kind !== "read") return;
      expect(
        read.data.problems.map((problem) =>
          problem.raisedBy === "store" ? problem.kind : problem.raisedBy,
        ),
      ).toEqual(["no-recent-push", "busy"]);
    },
    testTimeoutForCommands(2),
  );
});

describe("rhythm status family options", () => {
  test("a consumer with its own wiki rule and a non-default section heading gets the same family check entries from rhythm status as from family check", async () => {
    const stateHome = newStateHome();
    const wiki = rhythmWiki([{ recordId: "person_ada", name: "Ada Mercer" }]);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        sectionHeading: "Friendship",
        chapterLength: "monthly",
        clock: () => new Date(readClock),
      },
    });
    const refreshed = await runBriefRefreshInProcess(cli, wiki, [
      "--record",
      "person_ada",
    ]);
    expect(refreshed.exitCode, refreshed.envelope.message).toBe(0);
    const notePath = rhythmPersonPath(wiki, "Ada Mercer");
    const built = readFileSync(notePath, "utf8");
    expect(built).toContain("## Friendship");
    writeFileSync(
      notePath,
      deleteMarkedBlock(built, "Coming up").replace(
        "## My notes\n",
        "## My notes\n\nWIKI_RULE_MARKER\n",
      ),
    );
    const status = await rhythmDataOf(cli, [
      "rhythm",
      "status",
      "--wiki",
      wiki,
    ]);
    const family = await rhythmDataOf(cli, ["family", "check", "--wiki", wiki]);
    const findings = entriesOf(listOf(family["findings"], "findings"));
    expect(findings.map((finding) => finding.kind)).toEqual([
      "fixture-note-rule",
      "view-differs",
    ]);
    expect(
      entriesOf(
        listOf(status["problems"], "problems").filter(
          (problem) => problem["raisedBy"] === "family-check",
        ),
      ),
    ).toEqual(findings);
  });
});
