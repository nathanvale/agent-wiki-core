import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDraftWithFrontMatter,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  buildNovRevisionDraft,
  buildRevisedChapterBlock,
  createRevisionCli,
  extractRawMarkedBlock,
  openReopenForChapter,
  readRevisionPlanStems,
  requireOkEnvelope,
  revisionClock,
  revisionDay,
  revisionReason,
  revisionThroughLine,
  runChapterApplyReviseInProcess,
  runRevisionConsumerProcess,
  setupTwoChapterWiki,
  startPausedRevisionApply,
} from "./support/chapter-apply-revision.ts";
import {
  parseEnvelopeData,
  readRawReopenRows,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import { revisionConfirmedSameDayL3 } from "./support/chapter-revision-reconfirmation.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { testTimeoutForCommands } from "./support/fixture-process.ts";
import { readList, readObject, readString } from "./support/json.ts";
import {
  cleanDraftRow,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";
import { writeOpenRowsLogFile } from "./support/weekly-log-open-rows.ts";

const sightingNov =
  "L1\t2025-11-10\t2025-W46\tperson_ada\tcare\tBrought soup after frost.\t-\tchat:1\t-\t-\tnormal\t-";
const sightingDec =
  "L2\t2025-12-10\t2025-W50\tperson_ada\tcare\tChecked in after flu.\t-\tchat:1\t-\t-\tnormal\t-";
const postRevisionConfirmL4 =
  "L4\t2026-06-10\t2026-W24\tperson_ada\tpattern-confirmed\tOwner reconfirmed care pattern.\t-\tchapter 2025-11\tL1, L2\t-\tnormal\t-";

async function setupPatternTwoChapterWiki() {
  const first = await setupCleanFirstChapterWiki();
  const appliedFirst = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    first.draftPath,
  );
  expect(appliedFirst.exitCode, appliedFirst.envelope.message).toBe(0);

  writeOpenRowsLogFile(first.wiki, "2025.tsv", [sightingNov, sightingDec]);
  writeOpenRowsLogFile(first.wiki, "2026.tsv", [revisionConfirmedSameDayL3]);

  const decStems = await readPlanStems(first.cli, first.wiki);
  const novPlainBlock = [
    `### ${first.stems.chapterKey} November · Seedlings planted`,
    `${first.stems.summaryStem} · approved by Ada`,
    "",
    "- Observed: We traded tomato seedlings on Saturday morning.",
  ].join("\n");
  const decClaim =
    "- Pattern: Ada regularly checks in with practical help during cold snaps. Owner confirmed 2026-05-15.";
  const decPlainBlock = [
    `### ${decStems.chapterKey} December · Winter care`,
    `${decStems.summaryStem} · approved by Ada`,
    "",
    decClaim,
  ].join("\n");
  const decDraftPath = writeDraftFile(
    buildDraftWithFrontMatter(revisionThroughLine, [
      buildChapterBlock({
        heading: `${decStems.chapterKey} December · Winter care`,
        summaryLine: `${decStems.summaryStem} · approved by Ada`,
        claims: [decClaim],
        provenanceLine: `${decStems.provenanceStem}; claim evidence 1: chapter 2025-11, chapter 2025-12, log L3; approved ${first.closingDay} by Ada`,
      }),
      novPlainBlock,
    ]),
  );
  const appliedDec = await runChapterApplyInProcess(
    first.cli,
    first.wiki,
    decDraftPath,
  );
  expect(appliedDec.exitCode, appliedDec.envelope.message).toBe(0);

  const cli = createRevisionCli({ stateHome: first.stateHome });
  return {
    wiki: first.wiki,
    stateHome: first.stateHome,
    notePath: first.notePath,
    storePath: `${first.stateHome}/fixture-wiki/item-store`,
    cli,
    novKey: first.stems.chapterKey,
    decKey: decStems.chapterKey,
    decPlainBlock,
    decBlockBefore: extractRawMarkedBlock(
      readFileSync(first.notePath, "utf8"),
      `${decStems.chapterKey} December`,
    ),
  };
}

async function setupPausedContention(input: {
  readonly momentTitle: string;
  readonly claim: string;
  readonly seedLog?: boolean;
}) {
  const fixture = await setupTwoChapterWiki();
  if (input.seedLog === true) {
    writeOpenRowsLogFile(fixture.wiki, "2025.tsv", [sightingNov]);
  }
  await openReopenForChapter({
    cli: fixture.cli,
    wiki: fixture.wiki,
    chapterKey: fixture.novKey,
  });
  const draftPath = await buildNovRevisionDraft({
    cli: fixture.cli,
    wiki: fixture.wiki,
    novKey: fixture.novKey,
    decPlainBlock: fixture.decPlainBlock,
    momentTitle: input.momentTitle,
    claim: input.claim,
  });
  const noteBytesBefore = readFileSync(fixture.notePath);
  const paused = await startPausedRevisionApply({
    stateHome: fixture.stateHome,
    wiki: fixture.wiki,
    draftPath,
    chapterKey: fixture.novKey,
  });
  return { fixture, noteBytesBefore, paused };
}

function reopenCliArgv(
  wiki: string,
  chapterKey: string,
  extra: readonly string[],
): readonly string[] {
  return [
    "chapter",
    "reopen",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--reference",
    chapterKey,
    ...extra,
    "--json",
  ];
}

describe("spec W AC 6 & contention: real chapter apply --revise drives reconfirm, pattern-not-in-force, rhythm status, same-day clear, and before-transaction lock re-reads", () => {
  test(
    "revising an earlier chapter via real chapter apply --revise triggers reconfirm (JSON + plain), pattern-not-in-force, and rhythm status needsOwner.reconfirmations, then same-day pattern-confirmed clears all three leaving later chapter bytes untouched",
    async () => {
      const fixture = await setupPatternTwoChapterWiki();
      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
      });
      const revPlan = await readRevisionPlanStems(
        fixture.cli,
        fixture.wiki,
        fixture.novKey,
      );
      const revNovBlock = buildRevisedChapterBlock({
        heading: `${fixture.novKey} November · Soup and seedlings clarified`,
        summaryLine: `${revPlan.summaryStem} · approved by Ada${revPlan.summaryRevisionTail}`,
        reason: revPlan.revisionReason,
        claims: [
          "- Observed: Traded heirloom tomato seedlings after market frost.",
        ],
        provenanceLine: `${revPlan.provenanceStem}; claim evidence 1: chat:1; approved ${revPlan.originalApprovedDate} by Ada; ${revPlan.provenanceRevisionTail}`,
      });
      const revDraft = writeDraftFile(
        buildDraftWithFrontMatter(revisionThroughLine, [
          fixture.decPlainBlock,
          revNovBlock,
        ]),
      );
      const applied = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: revDraft,
        chapterKey: fixture.novKey,
      });
      expect(applied.exitCode, applied.envelope.message).toBe(0);

      const planArgv = [
        "chapter",
        "plan",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
      ];
      const rhythmArgv = ["rhythm", "status", "--wiki", fixture.wiki];

      const planAfter = requireOkEnvelope(
        await fixture.cli.inProcess(planArgv),
        "chapter plan after revise",
      );
      const planData = readObject(
        planAfter.envelope.result.data,
        "plan",
        (v) => v,
      );
      const reconfirmItems = readList(planData["reconfirm"], "reconfirm");
      expect(reconfirmItems).toHaveLength(2);

      const plainPlan = await runRevisionConsumerProcess({
        stateHome: fixture.stateHome,
        argv: planArgv,
      });
      expect(plainPlan.kind).toBe("exited");
      if (plainPlan.kind === "exited") {
        expect(plainPlan.exitCode, plainPlan.stderr).toBe(0);
        expect(plainPlan.stdout).toContain("Reconfirm");
      }

      const janStems = await readPlanStems(fixture.cli, fixture.wiki);
      const v2NovPlain = [
        `### ${fixture.novKey} November · Soup and seedlings clarified`,
        `${revPlan.summaryStem} · approved by Ada${revPlan.summaryRevisionTail}`,
        `Revised because: ${revisionReason}`,
        "",
        "- Observed: Traded heirloom tomato seedlings after market frost.",
      ].join("\n");
      const buildJanDraft = (
        stems: Awaited<ReturnType<typeof readPlanStems>>,
        logRowId: "L3" | "L4",
      ) =>
        writeDraftFile(
          buildDraftWithFrontMatter(revisionThroughLine, [
            buildChapterBlock({
              heading: `${stems.chapterKey} January · New year check`,
              summaryLine: `${stems.summaryStem} · approved by Ada`,
              claims: [
                "- Pattern: Ada regularly checks in during cold snaps. Owner confirmed 2026-06-10.",
              ],
              provenanceLine: `${stems.provenanceStem}; claim evidence 1: chapter 2025-11, chapter 2025-12, log ${logRowId}; approved ${revisionDay} by Ada`,
            }),
            fixture.decPlainBlock,
            v2NovPlain,
          ]),
        );
      const readDraftFindingKinds = async (
        draftPath: string,
        label: string,
      ) => {
        const res = requireOkEnvelope(
          await fixture.cli.inProcess([...planArgv, "--draft", draftPath]),
          label,
        );
        const auditData = readObject(res.envelope.result.data, label, (v) => v);
        const auditDraft = readObject(auditData["draft"], label, (v) => v);
        return readList(auditDraft["findings"], "findings").map((f) =>
          readString(readObject(f, "finding", (v) => v)["kind"], "kind"),
        );
      };
      expect(
        await readDraftFindingKinds(
          buildJanDraft(janStems, "L3"),
          "draft audit before reconfirm",
        ),
      ).toContain("pattern-not-in-force");

      const rhythmBefore = requireOkEnvelope(
        await fixture.cli.inProcess(rhythmArgv),
        "rhythm status before clear",
      );
      const rhythmData = readObject(
        rhythmBefore.envelope.result.data,
        "rhythmData",
        (v) => v,
      );
      expect(rhythmData["needsOwner"]).toMatchObject({ reconfirmations: 2 });
      const morningLine = readString(rhythmData["morningLine"], "morningLine");
      expect([...morningLine].length).toBeLessThanOrEqual(200);

      writeOpenRowsLogFile(fixture.wiki, "2026.tsv", [
        revisionConfirmedSameDayL3,
        postRevisionConfirmL4,
      ]);
      const planCleared = requireOkEnvelope(
        await fixture.cli.inProcess(planArgv),
        "chapter plan after clear",
      );
      expect(planCleared.envelope.result.data).toMatchObject({ reconfirm: [] });
      const janStemsAfter = await readPlanStems(fixture.cli, fixture.wiki);
      expect(
        await readDraftFindingKinds(
          buildJanDraft(janStemsAfter, "L4"),
          "draft audit after reconfirm",
        ),
      ).toEqual([]);
      const rhythmCleared = requireOkEnvelope(
        await fixture.cli.inProcess(rhythmArgv),
        "rhythm status after clear",
      );
      expect(rhythmCleared.envelope.result.data).toMatchObject({
        needsOwner: { reconfirmations: 0 },
      });
      expect(
        extractRawMarkedBlock(
          readFileSync(fixture.notePath, "utf8"),
          `${fixture.decKey} December`,
        ),
      ).toBe(fixture.decBlockBefore);
    },
    testTimeoutForCommands(10),
  );

  test(
    "before-transaction contention: weekly-log apply appending row L2 while chapter apply --revise waits before the lock records revised_after_log_row >= 2",
    async () => {
      const { fixture, paused } = await setupPausedContention({
        momentTitle: "Contended log revision",
        claim: "- Observed: Seedlings noted during contention check.",
        seedLog: true,
      });
      try {
        const logDraftPath = writeWeeklyLogDraft([
          cleanDraftRow({
            id: "L2",
            date: revisionDay,
            week: "2026-W24",
            kind: "interaction",
            what: "Quick wave at the market gate.",
            evidence: "chat:1",
          }),
        ]);
        const logRun = await runRevisionConsumerProcess({
          stateHome: fixture.stateHome,
          argv: [
            "weekly-log",
            "apply",
            "--wiki",
            fixture.wiki,
            "--record",
            "person_ada",
            "--draft",
            logDraftPath,
            "--json",
          ],
          extraEnv: { FIXTURE_WIKI_CLOCK: revisionClock },
        });
        expect(logRun.kind).toBe("exited");
        if (logRun.kind === "exited") {
          expect(logRun.exitCode, logRun.stderr).toBe(0);
        }

        const ended = await paused.release();
        expect(ended.kind).toBe("exited");
        if (ended.kind === "exited") {
          expect(ended.exitCode, ended.stderr).toBe(0);
          const data = parseEnvelopeData(ended.stdout, "contended apply");
          expect(data["status"]).toBe("written");
        }
        const rows = readRawReopenRows(fixture.storePath);
        expect(rows[0]?.state).toBe("closed");
        expect(rows[0]?.revised_after_log_row ?? 0).toBeGreaterThanOrEqual(2);
      } finally {
        await paused.stop();
      }
    },
    testTimeoutForCommands(10),
  );

  test(
    "before-transaction contention: chapter reopen --dismiss closing the request while chapter apply --revise waits before the lock refuses cleanly with zero note bytes changed",
    async () => {
      const { fixture, noteBytesBefore, paused } = await setupPausedContention({
        momentTitle: "Dismissed before lock",
        claim: "- Observed: Should never land after dismiss.",
      });
      try {
        const dismissed = await runRevisionConsumerProcess({
          stateHome: fixture.stateHome,
          argv: reopenCliArgv(fixture.wiki, fixture.novKey, ["--dismiss"]),
        });
        expect(dismissed.kind).toBe("exited");
        if (dismissed.kind === "exited") {
          expect(dismissed.exitCode, dismissed.stderr).toBe(0);
        }

        const ended = await paused.release();
        expect(ended.kind).toBe("exited");
        if (ended.kind === "exited") {
          expect(ended.exitCode, ended.stderr).toBe(3);
          expect(ended.stdout).toContain("DOMAIN_PRECONDITION_UNMET");
        }
        expect(
          Buffer.compare(readFileSync(fixture.notePath), noteBytesBefore),
        ).toBe(0);
      } finally {
        await paused.stop();
      }
    },
    testTimeoutForCommands(10),
  );

  test(
    "before-transaction contention: dismiss and reopen with a different reason at the same target seal while chapter apply --revise waits refuses DOMAIN_PRECONDITION_UNMET, leaves the new request open, and writes zero note bytes",
    async () => {
      const { fixture, noteBytesBefore, paused } = await setupPausedContention({
        momentTitle: "Replaced reopen before lock",
        claim: "- Observed: Should never close the replacement request.",
      });
      try {
        const dismissed = await runRevisionConsumerProcess({
          stateHome: fixture.stateHome,
          argv: reopenCliArgv(fixture.wiki, fixture.novKey, ["--dismiss"]),
        });
        expect(dismissed.kind).toBe("exited");
        if (dismissed.kind === "exited") {
          expect(dismissed.exitCode, dismissed.stderr).toBe(0);
        }

        const replacementReason =
          "Reopened with a different reason while chapter apply waited for the lock.";
        const replacementReasonPath = writeReasonFile(
          fixture.wiki,
          `${replacementReason}\n`,
          "reason-replacement.txt",
        );
        const reopened = await runRevisionConsumerProcess({
          stateHome: fixture.stateHome,
          argv: reopenCliArgv(fixture.wiki, fixture.novKey, [
            "--because-file",
            replacementReasonPath,
          ]),
        });
        expect(reopened.kind).toBe("exited");
        if (reopened.kind === "exited") {
          expect(reopened.exitCode, reopened.stderr).toBe(0);
        }

        const ended = await paused.release();
        expect(ended.kind).toBe("exited");
        if (ended.kind === "exited") {
          expect(ended.exitCode, ended.stderr).toBe(3);
          expect(ended.stdout).toContain("DOMAIN_PRECONDITION_UNMET");
          expect(ended.stdout).toContain(
            `chapter plan --wiki <root> --record person_ada --revise ${fixture.novKey}`,
          );
        }
        expect(
          Buffer.compare(readFileSync(fixture.notePath), noteBytesBefore),
        ).toBe(0);
        const rows = readRawReopenRows(fixture.storePath);
        expect(rows[0]).toMatchObject({
          chapter_key: fixture.novKey,
          state: "open",
          reason: replacementReason,
        });
      } finally {
        await paused.stop();
      }
    },
    testTimeoutForCommands(10),
  );
});
