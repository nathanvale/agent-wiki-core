import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  buildDraftWithFrontMatter,
  overwriteNoteFile,
  runChapterApplyInProcess,
  standingFactsBlock,
  standingFactsWithExtraRow,
} from "./support/chapter-apply.ts";
import {
  buildRevisedChapterBlock,
  openReopenForChapter,
  readRawBlockEntriesForKey,
  readRevisionPlanStems,
  revisionClock,
  revisionProcessEnv,
  revisionThroughLine,
  runChapterApplyReviseInProcess,
  setupTwoChapterWiki,
} from "./support/chapter-apply-revision.ts";
import {
  readRawReopenRows,
  runChapterReopenInProcess,
} from "./support/chapter-reopen.ts";
import { writeDraftFile } from "./support/draft-audit.ts";
import {
  runFixtureCliProcess,
  testTimeoutForCommands,
} from "./support/fixture-process.ts";
import { expectNoLeak, expectPlainCovers } from "./support/output-checks.ts";
import { bytesOfFolders } from "./support/rhythm-status.ts";
import {
  expectOwnerRequired,
  ownerRequiredText,
  runRelationshipRoute,
  unattendedVariable,
} from "./support/unattended-runs.ts";
import { commandTimeoutMilliseconds } from "./support/wiki.ts";

describe("spec W AC 4: chapter apply --revise plain output, ordinary-closing isolation, ineligible causes, and unattended refusals", () => {
  test(
    "without --revise refuses an edited approved chapter and allows a Standing-facts-only update while keeping an open reopen request open; real-process plain output passes expectPlainCovers and expectNoLeak",
    async () => {
      const fixture = await setupTwoChapterWiki({ includeStandingFacts: true });
      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
      });
      const plan = await readRevisionPlanStems(
        fixture.cli,
        fixture.wiki,
        fixture.novKey,
      );
      const revisedNovBlock = buildRevisedChapterBlock({
        heading: `${fixture.novKey} November · Plain output revision`,
        summaryLine: `${plan.summaryStem} · approved by Ada${plan.summaryRevisionTail}`,
        reason: plan.revisionReason,
        claims: ["- Observed: We traded heirloom seedlings at the shed."],
        provenanceLine: `${plan.provenanceStem}; claim evidence 1: chat:1; approved ${plan.originalApprovedDate} by Ada; ${plan.provenanceRevisionTail}`,
      });
      const revisionDraftPath = writeDraftFile(
        buildDraftWithFrontMatter(revisionThroughLine, [
          standingFactsBlock(),
          fixture.decPlainBlock,
          revisedNovBlock,
        ]),
      );

      const withoutRevise = await runChapterApplyInProcess(
        fixture.cli,
        fixture.wiki,
        revisionDraftPath,
      );
      expect(withoutRevise.exitCode, withoutRevise.envelope.message).toBe(3);
      expect(withoutRevise.envelope.message).toContain(
        "earlier-chapter-changed",
      );

      const standingOnlyDraft = writeDraftFile(
        buildDraftWithFrontMatter(
          "Ada is a friend from the allotment who shared seedlings and winter check-ins.",
          [
            standingFactsWithExtraRow(
              "| Tea spot | Mint tea at the shed | 2026-04-12 | 2026-04-12 |",
            ),
            fixture.decPlainBlock,
            fixture.novPlainBlock,
          ],
        ),
      );
      const standingApplied = await runChapterApplyInProcess(
        fixture.cli,
        fixture.wiki,
        standingOnlyDraft,
      );
      expect(standingApplied.exitCode, standingApplied.envelope.message).toBe(
        0,
      );
      expect(standingApplied.envelope.result.data).toMatchObject({
        status: "written",
        headingsWritten: ["Standing facts"],
      });
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("open");

      const updatedRevisionDraft = writeDraftFile(
        buildDraftWithFrontMatter(revisionThroughLine, [
          standingFactsWithExtraRow(
            "| Tea spot | Mint tea at the shed | 2026-04-12 | 2026-04-12 |",
          ),
          fixture.decPlainBlock,
          revisedNovBlock,
        ]),
      );
      const plainRun = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          updatedRevisionDraft,
          "--revise",
          fixture.novKey,
        ],
        env: revisionProcessEnv(fixture.stateHome),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(plainRun.kind).toBe("exited");
      if (plainRun.kind === "exited") {
        expect(plainRun.exitCode, plainRun.stderr).toBe(0);
        expect(plainRun.stderr).toBe("");
        expectPlainCovers(
          {
            status: "written",
            record: "person_ada",
            headingsWritten: [
              `${fixture.novKey} November · Plain output revision`,
            ],
            chapterKey: fixture.novKey,
            location: "wiki/people/ada-mercer.md",
          },
          plainRun.stdout,
          { allowPlainValues: ["1"], context: "chapter apply --revise plain" },
        );
        const seals = readRawBlockEntriesForKey(
          fixture.storePath,
          `${fixture.novKey} November`,
        ).map((row, idx) => ({
          label: `seal[${String(idx)}]`,
          value: row.seal,
        }));
        expectNoLeak(
          `${plainRun.stdout}\n${plainRun.stderr}`,
          [{ label: "locator", value: "chat:1" }, ...seals],
          { context: "chapter apply --revise plain" },
        );
      }
    },
    testTimeoutForCommands(8),
  );

  test(
    "all four ineligible causes (no request, proposed, missing chapter, seal mismatch) refuse DOMAIN_PRECONDITION_UNMET with null data and zero bytes changed",
    async () => {
      const fixture = await setupTwoChapterWiki();
      const dummyDraft = writeDraftFile(
        buildDraftWithFrontMatter(revisionThroughLine, [
          fixture.decPlainBlock,
          fixture.novPlainBlock,
        ]),
      );
      const folders = [fixture.stateHome, fixture.wiki];
      const beforeNoReq = bytesOfFolders(folders);

      const noReq = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: dummyDraft,
        chapterKey: fixture.novKey,
      });
      expect(
        {
          exitCode: noReq.exitCode,
          causeCode: noReq.envelope.result.causeCode,
          data: noReq.envelope.result.data,
        },
        noReq.envelope.message,
      ).toEqual({
        exitCode: 3,
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        data: null,
      });
      expect(noReq.envelope.message).toContain("has no open reopen request");
      expect(bytesOfFolders(folders)).toEqual(beforeNoReq);

      const tampered = fixture.noteTextBefore.replace(
        "\n\n^c-2025-11",
        "\n> Proposed hand edit line.\n\n^c-2025-11",
      );
      overwriteNoteFile(fixture.notePath, tampered);
      const proposedRun = await runChapterReopenInProcess(fixture.cli, [
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--reference",
        fixture.novKey,
        "--from-edit",
      ]);
      expect(proposedRun.exitCode, proposedRun.envelope.message).toBe(0);
      const beforeProposed = bytesOfFolders(folders);
      const proposedRefused = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: dummyDraft,
        chapterKey: fixture.novKey,
      });
      expect(
        {
          exitCode: proposedRefused.exitCode,
          causeCode: proposedRefused.envelope.result.causeCode,
          data: proposedRefused.envelope.result.data,
        },
        proposedRefused.envelope.message,
      ).toEqual({
        exitCode: 3,
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        data: null,
      });
      expect(proposedRefused.envelope.message).toContain(
        "only has a proposed reopen request",
      );
      expect(bytesOfFolders(folders)).toEqual(beforeProposed);

      const missingDb = new Database(fixture.storePath, {
        create: false,
        readwrite: true,
      });
      try {
        missingDb
          .query(
            "INSERT INTO reopen_requests (record_id, chapter_key, state, reason, proposed_lines, target_seal, revised_after_log_row, opened_at, updated_at, closed_at, operation_id) VALUES ('person_ada', '2024-01', 'open', 'Reopen missing chapter.', '', ?, NULL, '2026-06-10T10:00:00.000Z', '2026-06-10T10:00:00.000Z', NULL, 'op_missing_chapter')",
          )
          .run(`v1:sha256:${"e".repeat(64)}`);
      } finally {
        missingDb.close();
      }
      const beforeMissing = bytesOfFolders(folders);
      const unknownChapter = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: dummyDraft,
        chapterKey: "2024-01",
      });
      expect(
        {
          exitCode: unknownChapter.exitCode,
          causeCode: unknownChapter.envelope.result.causeCode,
          data: unknownChapter.envelope.result.data,
        },
        unknownChapter.envelope.message,
      ).toEqual({
        exitCode: 3,
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        data: null,
      });
      expect(unknownChapter.envelope.message).toContain(
        "was not found as an approved chapter",
      );
      expect(bytesOfFolders(folders)).toEqual(beforeMissing);

      const cleanupDb = new Database(fixture.storePath, {
        create: false,
        readwrite: true,
      });
      try {
        cleanupDb
          .query(
            "DELETE FROM reopen_requests WHERE record_id = 'person_ada' AND chapter_key = '2024-01'",
          )
          .run();
      } finally {
        cleanupDb.close();
      }

      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
      });
      const db = new Database(fixture.storePath, {
        create: false,
        readwrite: true,
      });
      try {
        db.query(
          "UPDATE reopen_requests SET target_seal = ? WHERE record_id = 'person_ada' AND chapter_key = ?",
        ).run(`v1:sha256:${"f".repeat(64)}`, fixture.novKey);
      } finally {
        db.close();
      }
      const beforeMismatch = bytesOfFolders(folders);
      const sealMismatch = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: dummyDraft,
        chapterKey: fixture.novKey,
      });
      expect(
        {
          exitCode: sealMismatch.exitCode,
          causeCode: sealMismatch.envelope.result.causeCode,
          data: sealMismatch.envelope.result.data,
        },
        sealMismatch.envelope.message,
      ).toEqual({
        exitCode: 3,
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        data: null,
      });
      expect(sealMismatch.envelope.message).toContain("no longer matches");
      expect(bytesOfFolders(folders)).toEqual(beforeMismatch);
    },
    testTimeoutForCommands(8),
  );

  test(
    "unattended --revise via --unattended option or WIKI_UNATTENDED refuses DOMAIN_OWNER_REQUIRED with zero bytes changed",
    async () => {
      const fixture = await setupTwoChapterWiki();
      const dummyDraft = writeDraftFile(
        buildDraftWithFrontMatter(revisionThroughLine, [
          fixture.decPlainBlock,
          fixture.novPlainBlock,
        ]),
      );
      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
      });
      const folders = [fixture.stateHome, fixture.wiki];
      const beforeUnattended = bytesOfFolders(folders);
      const reviseArgv = [
        "chapter",
        "apply",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--draft",
        dummyDraft,
        "--revise",
        fixture.novKey,
      ];
      const byOption = runRelationshipRoute(
        fixture.stateHome,
        [...reviseArgv, "--unattended"],
        { FIXTURE_WIKI_CLOCK: revisionClock },
      );
      expectOwnerRequired(
        byOption,
        ownerRequiredText("chapter apply --draft --revise", "option"),
      );
      const byEnv = runRelationshipRoute(fixture.stateHome, reviseArgv, {
        FIXTURE_WIKI_CLOCK: revisionClock,
        ...unattendedVariable,
      });
      expectOwnerRequired(
        byEnv,
        ownerRequiredText("chapter apply --draft --revise", "variable"),
      );
      expect(bytesOfFolders(folders)).toEqual(beforeUnattended);
    },
    testTimeoutForCommands(6),
  );
});
