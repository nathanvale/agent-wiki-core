import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { morningLineOf } from "../src/relationship/rhythm-status/morning-line/rules.ts";
import {
  logRowNumberOf,
  maxLogRowNumberOf,
  parseLogRowId,
} from "../src/relationship/weekly-log/rules.ts";
import { initialLogRowNumber } from "../src/shared/item-store/rules.ts";
import type { fixtureWiki } from "./fixtures/consumer.ts";
import { buildDraftWithFrontMatter } from "./support/chapter-apply.ts";
import {
  parseEnvelopeData,
  reopenProcessEnv,
  runChapterReopenInProcess,
} from "./support/chapter-reopen.ts";
import { chapterPlanPlainOmitFields } from "./support/chapter-revision.ts";
import {
  evaluateDirectRowReconfirmation,
  revisionConfirmedPriorDayL3,
  revisionConfirmedSameDayL3,
  revisionConfirmedViaSpanL3,
  revisionReconfirmClock,
  revisionReconfirmDay,
  revisionReconfirmThroughLine,
  setupSeededRevisionReconfirmFixture,
} from "./support/chapter-revision-reconfirmation.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { exitCodeOf, runFixtureCliProcess } from "./support/fixture-process.ts";
import { readObject, readString } from "./support/json.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { writeOpenRowsLogFile } from "./support/weekly-log-open-rows.ts";
import { commandTimeoutMilliseconds } from "./support/wiki.ts";

const reconfirmedSameDayL4 =
  "L4\t2026-06-10\t2026-W24\tperson_ada\tpattern-confirmed\tOwner reconfirmed care pattern.\t-\tchapter 2025-11\tL1, L2\t-\tnormal\t-";
const dismissedSameDayL4 =
  "L4\t2026-06-10\t2026-W24\tperson_ada\tpattern-dismissed\tOwner dismissed care pattern.\t-\tchapter 2025-11\tL1, L2\t-\tnormal\t-";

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

async function auditJanDraftCiting(
  fixture: Awaited<ReturnType<typeof setupSeededRevisionReconfirmFixture>>,
  logRef: string,
): Promise<readonly Record<string, unknown>[]> {
  const janStems = await readPlanStems(fixture.cli, fixture.wiki);
  const janBlock = buildChapterBlock({
    heading: `${janStems.chapterKey} January · New year`,
    summaryLine: `${janStems.summaryStem} · approved by Ada`,
    claims: [
      "- Pattern: Practical help continues across winter. Owner confirmed 2026-06-10.",
    ],
    provenanceLine: `${janStems.provenanceStem}; claim evidence 1: chapter 2025-12, chapter 2026-01, log ${logRef}; approved ${revisionReconfirmDay} by Ada`,
  });
  const draftPath = writeDraftFile(
    buildDraftWithFrontMatter(revisionReconfirmThroughLine, [
      janBlock,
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
  const rawFindings = auditDraft["findings"];
  expect(
    Array.isArray(rawFindings),
    "Expected draft.findings to be an array",
  ).toBe(true);
  if (!Array.isArray(rawFindings)) {
    throw new Error("Expected draft.findings to be an array");
  }
  return rawFindings.map((entry) => readObject(entry, "finding", (v) => v));
}

describe("AC 6 reconfirm, same-day boundary, and Spec N pattern-not-in-force", () => {
  test("logRowNumberOf returns null for unsafe integers and maxLogRowNumberOf returns initialLogRowNumber when empty and highest safe row otherwise", () => {
    expect(maxLogRowNumberOf([])).toBe(initialLogRowNumber);
    const id1 = parseLogRowId("L1");
    const id4 = parseLogRowId("L4");
    const id2 = parseLogRowId("L2");
    const unsafeId = parseLogRowId("L9007199254740993");
    if (id1 === null || id4 === null || id2 === null || unsafeId === null) {
      throw new Error("Expected valid log row IDs.");
    }
    expect(logRowNumberOf(unsafeId)).toBeNull();
    expect(Number(logRowNumberOf(id4))).toBe(4);
    expect(
      Number(
        maxLogRowNumberOf([
          { id: id1 },
          { id: unsafeId },
          { id: id4 },
          { id: id2 },
        ]),
      ),
    ).toBe(4);
    expect(
      evaluateDirectRowReconfirmation({
        confirmedRowId: "L9007199254740993",
        confirmedRowDate: "2026-06-09",
        revisedAfterLogRow: 3,
      }).items.map((item) => item.kind),
    ).toEqual(["later-chapter-pattern"]);
  });

  test(
    "lists both pattern-confirmed row and later-chapter Pattern: line in chapter plan JSON and plain output, and fires pattern-not-in-force until post-revision confirmation",
    async () => {
      const fixture = await setupSeededRevisionReconfirmFixture({
        revisedAfterLogRow: 3,
      });
      const env = reopenProcessEnv(fixture.stateHome, {
        FIXTURE_WIKI_CLOCK: revisionReconfirmClock,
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
          date: revisionReconfirmDay,
          patternKind: "care",
          revisedChapterKey: "2025-11",
          revisedDate: revisionReconfirmDay,
        },
        {
          kind: "later-chapter-pattern",
          chapterKey: "2025-12",
          claimPosition: 1,
          revisedChapterKey: "2025-11",
          revisedDate: revisionReconfirmDay,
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

      const findings = await auditJanDraftCiting(fixture, "L3");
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

  test("matches resting-on-chapter via approved-chapter detector span and later-chapter Pattern: via confirmed-row citation", async () => {
    const fixture = await setupSeededRevisionReconfirmFixture({
      revisedAfterLogRow: 3,
      confirmedRow: revisionConfirmedViaSpanL3,
      patternInThirdChapter: true,
    });
    const plan = await runInProcessData(
      fixture.cli,
      ["chapter", "plan", "--wiki", fixture.wiki, "--record", "person_ada"],
      "spanAndConfirmedRowPlan",
    );
    expect(plan["reconfirm"]).toEqual([
      {
        kind: "pattern-confirmed-row",
        rowId: "L3",
        date: revisionReconfirmDay,
        patternKind: "care",
        revisedChapterKey: "2025-11",
        revisedDate: revisionReconfirmDay,
      },
      {
        kind: "later-chapter-pattern",
        chapterKey: "2026-01",
        claimPosition: 1,
        revisedChapterKey: "2025-11",
        revisedDate: revisionReconfirmDay,
        reference: { kind: "confirmed-row", rowId: "L3" },
      },
    ]);
  });

  test("same-day boundary: L4 (> revisedAfterLogRow) clears both row and later-chapter line without editing disk bytes", async () => {
    const fixture = await setupSeededRevisionReconfirmFixture({
      revisedAfterLogRow: 3,
    });
    const noteBytesBefore = readFileSync(fixture.notePath);

    writeOpenRowsLogFile(fixture.wiki, "2026.tsv", [
      revisionConfirmedSameDayL3,
      reconfirmedSameDayL4,
    ]);
    const clearedData = await runInProcessData(
      fixture.cli,
      ["chapter", "plan", "--wiki", fixture.wiki, "--record", "person_ada"],
      "clearedData",
    );
    expect(clearedData["reconfirm"]).toEqual([]);
    expect(readFileSync(fixture.notePath).equals(noteBytesBefore)).toBe(true);
    expect(await auditJanDraftCiting(fixture, "L4")).toEqual([]);

    writeOpenRowsLogFile(fixture.wiki, "2026.tsv", [
      revisionConfirmedSameDayL3,
      dismissedSameDayL4,
    ]);
    const dismissed = await runInProcessData(
      fixture.cli,
      ["chapter", "plan", "--wiki", fixture.wiki, "--record", "person_ada"],
      "dismissed",
    );
    expect(dismissed["reconfirm"]).toEqual([]);
  });

  test("zero boundary: revisedAfterLogRow 0 clears both log row and later-chapter Pattern: line for L1 and prior-day L3 without date fallback", async () => {
    const l1AtOne = evaluateDirectRowReconfirmation({
      confirmedRowId: "L1",
      confirmedRowDate: revisionReconfirmDay,
      revisedAfterLogRow: 1,
    });
    expect<unknown>(l1AtOne.items).toEqual([
      {
        kind: "pattern-confirmed-row",
        rowId: "L1",
        date: revisionReconfirmDay,
        patternKind: "care",
        revisedChapterKey: "2025-11",
        revisedDate: revisionReconfirmDay,
      },
      {
        kind: "later-chapter-pattern",
        chapterKey: "2025-12",
        claimPosition: 1,
        revisedChapterKey: "2025-11",
        revisedDate: revisionReconfirmDay,
        reference: { kind: "chapter-ref", chapterKey: "2025-11" },
      },
    ]);
    const l1AtZero = evaluateDirectRowReconfirmation({
      confirmedRowId: "L1",
      confirmedRowDate: "2026-06-09",
      revisedAfterLogRow: 0,
    });
    expect(l1AtZero.items).toEqual([]);

    const priorDayControl = await setupSeededRevisionReconfirmFixture({
      revisedAfterLogRow: 3,
      confirmedRow: revisionConfirmedPriorDayL3,
    });
    const controlPlan = await runInProcessData(
      priorDayControl.cli,
      [
        "chapter",
        "plan",
        "--wiki",
        priorDayControl.wiki,
        "--record",
        "person_ada",
      ],
      "priorDayControlPlan",
    );
    expect(controlPlan["reconfirm"]).toEqual([
      {
        kind: "pattern-confirmed-row",
        rowId: "L3",
        date: "2026-06-09",
        patternKind: "care",
        revisedChapterKey: "2025-11",
        revisedDate: revisionReconfirmDay,
      },
      {
        kind: "later-chapter-pattern",
        chapterKey: "2025-12",
        claimPosition: 1,
        revisedChapterKey: "2025-11",
        revisedDate: revisionReconfirmDay,
        reference: { kind: "chapter-ref", chapterKey: "2025-11" },
      },
    ]);
    expect(
      (await auditJanDraftCiting(priorDayControl, "L3")).map((f) => f["kind"]),
    ).toEqual(["pattern-not-in-force"]);

    const zeroBoundary = await setupSeededRevisionReconfirmFixture({
      revisedAfterLogRow: 0,
      confirmedRow: revisionConfirmedPriorDayL3,
    });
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
    expect(await auditJanDraftCiting(zeroBoundary, "L3")).toEqual([]);
  });
});

describe("AC 8 rhythm status needsOwner reconfirmations and proposedReopens", () => {
  test("orders reconfirmations and proposedReopens right after staleFacts in exact literal morningLine for singular and plural", () => {
    const singular = morningLineOf({
      today: [],
      briefs: { rebuiltToday: 0 },
      checkIn: { done: true },
      chapters: [],
      needsOwner: {
        suggestions: 0,
        dueNextTimeNotes: 0,
        staleFacts: 1,
        reconfirmations: 1,
        proposedReopens: 1,
      },
      problems: [],
    });
    expect(singular.kind).toBe("built");
    expect(singular.kind === "built" ? String(singular.line) : "").toBe(
      "Problems: none. Today: nobody booked. Briefs rebuilt: 0. Needs you: 1 stale fact, 1 reconfirmation, 1 proposed reopen.",
    );

    const plural = morningLineOf({
      today: [],
      briefs: { rebuiltToday: 0 },
      checkIn: { done: true },
      chapters: [],
      needsOwner: {
        suggestions: 0,
        dueNextTimeNotes: 0,
        staleFacts: 2,
        reconfirmations: 2,
        proposedReopens: 2,
      },
      problems: [],
    });
    expect(plural.kind).toBe("built");
    expect(plural.kind === "built" ? String(plural.line) : "").toBe(
      "Problems: none. Today: nobody booked. Briefs rebuilt: 0. Needs you: 2 stale facts, 2 reconfirmations, 2 proposed reopens.",
    );
  });

  test("counts unsettled reconfirmations and proposed reopens in needsOwner and formats exact literal morningLine within 200 code points", async () => {
    const fixture = await setupSeededRevisionReconfirmFixture({
      revisedAfterLogRow: 3,
    });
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
    expect(morningLine).toBe(
      "Problems: none. Today: nobody booked. Briefs rebuilt: 0. Needs you: check-in, 1 chapter to close, 2 reconfirmations, 1 proposed reopen.",
    );

    writeOpenRowsLogFile(fixture.wiki, "2026.tsv", [
      revisionConfirmedSameDayL3,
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
    expect(readString(settled["morningLine"], "settledMorningLine")).toBe(
      "Problems: none. Today: nobody booked. Briefs rebuilt: 0. Needs you: check-in, 1 chapter to close.",
    );
  });
});
