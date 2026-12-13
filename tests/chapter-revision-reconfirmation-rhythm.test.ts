import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import {
  maxLogRowNumberOf,
  parseLogRowId,
} from "../src/relationship/weekly-log/rules.ts";
import { initialLogRowNumber } from "../src/shared/item-store/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  buildDraftWithFrontMatter,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  parseEnvelopeData,
  reopenProcessEnv,
  runChapterReopenInProcess,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import {
  chapterPlanPlainOmitFields,
  seedRevisedChapterAndClosedRequest,
} from "./support/chapter-revision.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { storePathIn } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { writeOpenRowsLogFile } from "./support/weekly-log-open-rows.ts";
import { commandTimeoutMilliseconds } from "./support/wiki.ts";

const revisionClock = "2026-06-10T12:00:00Z";
const revisionDay = "2026-06-10";
const revisionReason = "Late reflection clarified the November visit.";
const throughLine =
  "Ada is a friend from the allotment who shared soup and seeds.";

const sightingNov =
  "L1\t2025-11-10\t2025-W46\tperson_ada\tcare\tBrought soup after frost.\t-\tchat:1\t-\t-\tnormal\t-";
const sightingDec =
  "L2\t2025-12-10\t2025-W50\tperson_ada\tcare\tChecked in after flu.\t-\tchat:1\t-\t-\tnormal\t-";
const confirmedSameDayL3 =
  "L3\t2026-06-10\t2026-W24\tperson_ada\tpattern-confirmed\tOwner confirmed care pattern.\t-\tchapter 2025-11\tL1, L2\t-\tnormal\t-";
const reconfirmedSameDayL4 =
  "L4\t2026-06-10\t2026-W24\tperson_ada\tpattern-confirmed\tOwner reconfirmed care pattern.\t-\tchapter 2025-11\tL1, L2\t-\tnormal\t-";
const dismissedSameDayL4 =
  "L4\t2026-06-10\t2026-W24\tperson_ada\tpattern-dismissed\tOwner dismissed care pattern.\t-\tchapter 2025-11\tL1, L2\t-\tnormal\t-";

async function setupSeededRevisionReconfirmFixture(revisedAfterLogRow = 3) {
  const first = await setupCleanFirstChapterWiki();
  const appliedFirst = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    first.draftPath,
  );
  expect(appliedFirst.exitCode, appliedFirst.envelope.message).toBe(0);

  writeOpenRowsLogFile(first.wiki, "2025.tsv", [sightingNov, sightingDec]);
  writeOpenRowsLogFile(first.wiki, "2026.tsv", [confirmedSameDayL3]);

  const decStems = await readPlanStems(first.cli, first.wiki);
  const v1PlainBlock = [
    `### ${first.stems.chapterKey} November · Seedlings planted`,
    `${first.stems.summaryStem} · approved by Ada`,
    "",
    "- Observed: We traded tomato seedlings on Saturday morning.",
  ].join("\n");
  const decDraftBlock = buildChapterBlock({
    heading: `${decStems.chapterKey} December · Winter care`,
    summaryLine: `${decStems.summaryStem} · approved by Ada`,
    claims: [
      "- Pattern: Ada regularly checks in with practical help during cold snaps. Owner confirmed 2026-05-15.",
    ],
    provenanceLine: `${decStems.provenanceStem}; claim evidence 1: chapter 2025-11, chapter 2025-12, log L3; approved ${first.closingDay} by Ada`,
  });
  const decDraftPath = writeDraftFile(
    buildDraftWithFrontMatter(throughLine, [decDraftBlock, v1PlainBlock]),
  );
  const appliedDec = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    decDraftPath,
  );
  expect(appliedDec.exitCode, appliedDec.envelope.message).toBe(0);

  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: first.stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(revisionClock),
    },
  });
  const reasonPath = writeReasonFile(first.wiki, revisionReason);
  const opened = await runChapterReopenInProcess(cli, [
    "--wiki",
    first.wiki,
    "--record",
    "person_ada",
    "--reference",
    "2025-11",
    "--because-file",
    reasonPath,
  ]);
  expect(opened.exitCode, opened.envelope.message).toBe(0);

  const storePath = storePathIn(first.stateHome);
  seedRevisedChapterAndClosedRequest({
    storePath,
    notePath: first.notePath,
    revisionDay,
    revisionReason,
    revisedAfterLogRow,
  });
  return {
    wiki: first.wiki,
    stateHome: first.stateHome,
    notePath: first.notePath,
    storePath,
    cli,
    decPlainBlock: [
      `### ${decStems.chapterKey} December · Winter care`,
      `${decStems.summaryStem} · approved by Ada`,
      "",
      "- Pattern: Ada regularly checks in with practical help during cold snaps. Owner confirmed 2026-05-15.",
    ].join("\n"),
    v2PlainBlock: [
      "### 2025-11 November · Seed swap clarified",
      `${first.stems.summaryStem} · approved by Ada · revised 10 Jun 2026`,
      `Revised because: ${revisionReason}`,
      "",
      "- Observed: Traded heirloom tomato seedlings after market.",
    ].join("\n"),
  };
}

async function runInProcessData(
  cli: ReturnType<typeof fixtureWiki>,
  argv: readonly string[],
  label: string,
): Promise<Record<string, unknown>> {
  const outcome = await cli.inProcess([...argv]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") {
    throw new Error(`Expected envelope for ${label}`);
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return readObject(outcome.envelope.result.data, label, (v) => v);
}

describe("AC 6 reconfirm, same-day boundary, and Spec N pattern-not-in-force", () => {
  test("maxLogRowNumberOf returns initialLogRowNumber when empty and highest row number otherwise", () => {
    expect(maxLogRowNumberOf([])).toBe(initialLogRowNumber);
    const id1 = parseLogRowId("L1");
    const id4 = parseLogRowId("L4");
    const id2 = parseLogRowId("L2");
    if (id1 === null || id4 === null || id2 === null) {
      throw new Error("Expected valid log row IDs.");
    }
    expect(
      Number(maxLogRowNumberOf([{ id: id1 }, { id: id4 }, { id: id2 }])),
    ).toBe(4);
  });

  test(
    "lists both pattern-confirmed row and later-chapter Pattern: line in chapter plan JSON and plain output, and fires pattern-not-in-force until post-revision confirmation",
    async () => {
      const fixture = await setupSeededRevisionReconfirmFixture(3);
      const env = reopenProcessEnv(fixture.stateHome, {
        FIXTURE_WIKI_CLOCK: revisionClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      });
      const jsonRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "plan",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--json",
        ],
        env,
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      if (jsonRun.kind !== "exited") {
        throw new Error(`Expected exited json run, got ${jsonRun.kind}`);
      }
      expect(jsonRun.exitCode, jsonRun.stderr).toBe(0);
      const data = parseEnvelopeData(jsonRun.stdout, "reconfirm plan json");
      expect(data["reconfirm"]).toEqual([
        {
          kind: "pattern-confirmed-row",
          rowId: "L3",
          date: revisionDay,
          patternKind: "care",
          revisedChapterKey: "2025-11",
          revisedDate: revisionDay,
        },
        {
          kind: "later-chapter-pattern",
          chapterKey: "2025-12",
          claimPosition: 1,
          revisedChapterKey: "2025-11",
          revisedDate: revisionDay,
          reference: { kind: "chapter-ref", chapterKey: "2025-11" },
        },
      ]);

      const plainRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "plan",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
        ],
        env,
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      if (plainRun.kind !== "exited") {
        throw new Error(`Expected exited plain run, got ${plainRun.kind}`);
      }
      expect(
        exitCodeOf(plainRun, "reconfirm plan plain"),
        plainRun.stderr,
      ).toBe(0);
      expectPlainCovers(data, plainRun.stdout, {
        omit: chapterPlanPlainOmitFields,
        allowPlainLines: [/^Chapter plan for /, /^Status: /, /^Archetypes: /],
        context: "chapter plan reconfirm plain",
      });
      expectNoLeak(plainRun.stdout, [fixture.stateHome], {
        context: "chapter plan reconfirm plain",
      });

      const janStems = await readPlanStems(fixture.cli, fixture.wiki);
      const janWithL3 = buildChapterBlock({
        heading: `${janStems.chapterKey} January · New year`,
        summaryLine: `${janStems.summaryStem} · approved by Ada`,
        claims: [
          "- Pattern: Practical help continues across winter. Owner confirmed 2026-06-10.",
        ],
        provenanceLine: `${janStems.provenanceStem}; claim evidence 1: chapter 2025-12, chapter 2026-01, log L3; approved ${revisionDay} by Ada`,
      });
      const draftPath = writeDraftFile(
        buildDraftWithFrontMatter(throughLine, [
          janWithL3,
          fixture.decPlainBlock,
          fixture.v2PlainBlock,
        ]),
      );
      const auditData = await runInProcessData(
        fixture.cli,
        [
          "chapter",
          "plan",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        "auditPlan",
      );
      const auditDraft = readObject(auditData["draft"], "auditDraft", (v) => v);
      const findings = Array.isArray(auditDraft["findings"])
        ? auditDraft["findings"].map((entry) =>
            readObject(entry, "finding", (v) => v),
          )
        : [];
      expect(findings.map((f) => f["kind"])).toEqual(["pattern-not-in-force"]);
      expect(readString(findings[0]?.["detail"], "detail")).toContain(
        "after the chapter revision",
      );
      expect(readString(findings[0]?.["detail"], "detail")).toContain(
        "2025-11",
      );
    },
    { timeout: commandTimeoutMilliseconds * 3 },
  );

  test("same-day boundary: L4 (> revisedAfterLogRow) clears both row and later-chapter line without editing disk bytes, and revisedAfterLogRow 0 allows L1+", async () => {
    const fixture = await setupSeededRevisionReconfirmFixture(3);
    const noteBytesBefore = readFileSync(fixture.notePath);

    writeOpenRowsLogFile(fixture.wiki, "2026.tsv", [
      confirmedSameDayL3,
      reconfirmedSameDayL4,
    ]);
    const clearedData = await runInProcessData(
      fixture.cli,
      ["chapter", "plan", "--wiki", fixture.wiki, "--record", "person_ada"],
      "clearedData",
    );
    expect(clearedData["reconfirm"]).toEqual([]);
    expect(readFileSync(fixture.notePath).equals(noteBytesBefore)).toBe(true);

    const janStems = await readPlanStems(fixture.cli, fixture.wiki);
    const janWithL4 = buildChapterBlock({
      heading: `${janStems.chapterKey} January · New year`,
      summaryLine: `${janStems.summaryStem} · approved by Ada`,
      claims: [
        "- Pattern: Practical help continues across winter. Owner confirmed 2026-06-10.",
      ],
      provenanceLine: `${janStems.provenanceStem}; claim evidence 1: chapter 2025-12, chapter 2026-01, log L4; approved ${revisionDay} by Ada`,
    });
    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter(throughLine, [
        janWithL4,
        fixture.decPlainBlock,
        fixture.v2PlainBlock,
      ]),
    );
    const cleanAudit = await runInProcessData(
      fixture.cli,
      [
        "chapter",
        "plan",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ],
      "cleanAudit",
    );
    const cleanDraft = readObject(cleanAudit["draft"], "cleanDraft", (v) => v);
    expect(cleanDraft["findings"]).toEqual([]);

    writeOpenRowsLogFile(fixture.wiki, "2026.tsv", [
      confirmedSameDayL3,
      dismissedSameDayL4,
    ]);
    const dismissed = await runInProcessData(
      fixture.cli,
      ["chapter", "plan", "--wiki", fixture.wiki, "--record", "person_ada"],
      "dismissed",
    );
    expect(dismissed["reconfirm"]).toEqual([]);

    const zeroBoundary = await setupSeededRevisionReconfirmFixture(0);
    const zeroPlan = await runInProcessData(
      zeroBoundary.cli,
      [
        "chapter",
        "plan",
        "--wiki",
        zeroBoundary.wiki,
        "--record",
        "person_ada",
      ],
      "zeroPlan",
    );
    expect(zeroPlan["reconfirm"]).toEqual([]);
  });
});

describe("AC 8 rhythm status needsOwner reconfirmations and proposedReopens", () => {
  test("counts unsettled reconfirmations and proposed reopens in needsOwner and formats literal morningLine within 200 code points", async () => {
    const fixture = await setupSeededRevisionReconfirmFixture(3);
    const noteText = readFileSync(fixture.notePath, "utf8");
    writeFileSync(
      fixture.notePath,
      noteText.replace(
        "> - Pattern: Ada regularly checks in",
        "> - Observed: Hand-edited rescue note.\n> - Pattern: Ada regularly checks in",
      ),
      "utf8",
    );
    const proposed = await runChapterReopenInProcess(fixture.cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      "2025-12",
      "--from-edit",
    ]);
    expect(proposed.exitCode, proposed.envelope.message).toBe(0);

    const data = await runInProcessData(
      fixture.cli,
      ["rhythm", "status", "--wiki", fixture.wiki],
      "status",
    );
    expect(data["needsOwner"]).toEqual({
      suggestions: 0,
      dueNextTimeNotes: 0,
      staleFacts: 0,
      reconfirmations: 2,
      proposedReopens: 1,
    });
    const morningLine = readString(data["morningLine"], "morningLine");
    expect([...morningLine].length).toBeLessThanOrEqual(200);
    expect(morningLine).toContain("2 reconfirmations, 1 proposed reopen");

    writeOpenRowsLogFile(fixture.wiki, "2026.tsv", [
      confirmedSameDayL3,
      reconfirmedSameDayL4,
    ]);
    const dismissed = await runChapterReopenInProcess(fixture.cli, [
      "--wiki",
      fixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      "2025-12",
      "--dismiss",
    ]);
    expect(dismissed.exitCode, dismissed.envelope.message).toBe(0);

    const settled = await runInProcessData(
      fixture.cli,
      ["rhythm", "status", "--wiki", fixture.wiki],
      "settled",
    );
    expect(settled["needsOwner"]).toEqual({
      suggestions: 0,
      dueNextTimeNotes: 0,
      staleFacts: 0,
      reconfirmations: 0,
      proposedReopens: 0,
    });
  });
});
