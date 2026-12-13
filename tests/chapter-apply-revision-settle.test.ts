import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { overwriteNoteFile } from "./support/chapter-apply.ts";
import {
  assertUnfinishedApplyInStateReport,
  buildNovRevisionDraft,
  createRevisionCli,
  independentSealOfBlockKey,
  openReopenForChapter,
  readRawBlockEntriesForKey,
  removeMarkedBlock,
  revisionProcessEnv,
  runChapterApplyReviseInProcess,
  runRevisionCrashProcess,
  setupTwoChapterWiki,
} from "./support/chapter-apply-revision.ts";
import {
  parseEnvelopeData,
  readPendingPublicationsCount,
  readRawReopenRows,
} from "./support/chapter-reopen.ts";
import {
  runFixtureCliProcess,
  testTimeoutForCommands,
} from "./support/fixture-process.ts";
import { commandTimeoutMilliseconds } from "./support/wiki.ts";

describe("spec W AC 7: multi-revision chain, published-open crash recovery, close-failed, landed, and mid-publication settle", () => {
  test(
    "second revision (v1 -> v2 -> v3) keeps versions 1 and 2 whole with adapter_key null, writes version 3 replacing v2 while keeping v1 approved date, and chapter show prints v3",
    async () => {
      const fixture = await setupTwoChapterWiki();
      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
        reason: "First revision reason.",
        fileName: "reason-v2.txt",
      });
      const v2Draft = await buildNovRevisionDraft({
        cli: fixture.cli,
        wiki: fixture.wiki,
        novKey: fixture.novKey,
        decPlainBlock: fixture.decPlainBlock,
        momentTitle: "Second version title",
        claim: "- Observed: Traded heirloom seedlings at dawn.",
      });
      const v2Applied = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: v2Draft,
        chapterKey: fixture.novKey,
      });
      expect(v2Applied.exitCode, v2Applied.envelope.message).toBe(0);
      const afterV2 = readRawBlockEntriesForKey(
        fixture.storePath,
        `${fixture.novKey} November`,
      );
      expect(afterV2).toHaveLength(2);
      const v1Seal = afterV2[0]?.seal ?? "";
      const v2Seal = afterV2[1]?.seal ?? "";

      const v3Cli = createRevisionCli({
        stateHome: fixture.stateHome,
        clock: "2026-06-12T12:00:00Z",
      });
      await openReopenForChapter({
        cli: v3Cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
        reason: "Second revision clarified the afternoon walk.",
        fileName: "reason-v3.txt",
      });
      const v3Draft = await buildNovRevisionDraft({
        cli: v3Cli,
        wiki: fixture.wiki,
        novKey: fixture.novKey,
        decPlainBlock: fixture.decPlainBlock,
        momentTitle: "Third version title",
        claim: "- Observed: Traded heirloom seedlings and walked by the river.",
        throughLine:
          "Ada is a friend from the allotment who shared seedlings and a river walk.",
      });
      const v3Applied = await runChapterApplyReviseInProcess({
        cli: v3Cli,
        wiki: fixture.wiki,
        draftPath: v3Draft,
        chapterKey: fixture.novKey,
      });
      expect(v3Applied.exitCode, v3Applied.envelope.message).toBe(0);

      const entries = readRawBlockEntriesForKey(
        fixture.storePath,
        `${fixture.novKey} November`,
      );
      expect(entries).toHaveLength(3);
      expect(entries[0]).toMatchObject({
        version: 1,
        seal: v1Seal,
        adapter_key: null,
      });
      expect(entries[1]).toMatchObject({
        version: 2,
        seal: v2Seal,
        adapter_key: null,
      });
      expect(entries[2]?.version).toBe(3);
      expect(entries[2]?.fields).toContain(
        `approved ${fixture.closingDay} by Ada; revised 2026-06-12; replaces ${v2Seal}`,
      );

      const shown = await v3Cli.inProcess([
        "chapter",
        "show",
        "--wiki",
        fixture.wiki,
        "--record",
        "person_ada",
        "--chapter-key",
        fixture.novKey,
      ]);
      expect(
        shown.kind === "envelope" ? shown.exitCode : -1,
        "chapter show",
      ).toBe(0);
      if (shown.kind === "envelope") {
        expect(shown.envelope.result.data).toMatchObject({
          chapter: {
            heading: `${fixture.novKey} November · Third version title`,
          },
        });
      }
    },
    testTimeoutForCommands(8),
  );

  test(
    "SIGKILL via FIXTURE_CRASH_AT=after-revision-publish leaves unfinished case in state report (0 store open), refuses differing draft without closing, and settles cleanly with exact draft replying unchanged",
    async () => {
      const fixture = await setupTwoChapterWiki();
      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
      });
      const exactDraft = await buildNovRevisionDraft({
        cli: fixture.cli,
        wiki: fixture.wiki,
        novKey: fixture.novKey,
        decPlainBlock: fixture.decPlainBlock,
        momentTitle: "Published open crash",
        claim: "- Observed: Traded heirloom seedlings before the crash.",
      });
      const differentDraft = await buildNovRevisionDraft({
        cli: fixture.cli,
        wiki: fixture.wiki,
        novKey: fixture.novKey,
        decPlainBlock: fixture.decPlainBlock,
        momentTitle: "Different draft title",
        claim: "- Observed: Different text that does not match.",
      });

      const crash = await runRevisionCrashProcess({
        stateHome: fixture.stateHome,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
        crashAt: "after-revision-publish",
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("open");
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(0);
      expect(
        readRawBlockEntriesForKey(
          fixture.storePath,
          `${fixture.novKey} November`,
        ),
      ).toHaveLength(2);

      await assertUnfinishedApplyInStateReport(fixture);

      const refusedDiff = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: differentDraft,
        chapterKey: fixture.novKey,
      });
      expect(refusedDiff.exitCode, refusedDiff.envelope.message).toBe(3);
      expect(refusedDiff.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(refusedDiff.envelope.result.data).toBeNull();
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("open");

      const retry = await runFixtureCliProcess({
        script: "consumer-cli.ts",
        argv: [
          "chapter",
          "apply",
          "--wiki",
          fixture.wiki,
          "--record",
          "person_ada",
          "--draft",
          exactDraft,
          "--revise",
          fixture.novKey,
          "--json",
        ],
        env: revisionProcessEnv(fixture.stateHome),
        timeoutMilliseconds: commandTimeoutMilliseconds,
      });
      expect(retry.kind).toBe("exited");
      if (retry.kind === "exited") {
        expect(retry.exitCode, retry.stderr).toBe(0);
        const data = parseEnvelopeData(retry.stdout, "published-open retry");
        expect(data["status"]).toBe("unchanged");
      }
      expect(readRawReopenRows(fixture.storePath)[0]).toMatchObject({
        chapter_key: fixture.novKey,
        state: "closed",
        revised_after_log_row: 0,
      });
    },
    testTimeoutForCommands(8),
  );

  test(
    "published-open refuses seal-broken naming chapter reopen --from-edit and refuses missing naming chapter apply --repair without closing the open request",
    async () => {
      const fixture = await setupTwoChapterWiki();
      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
      });
      const exactDraft = await buildNovRevisionDraft({
        cli: fixture.cli,
        wiki: fixture.wiki,
        novKey: fixture.novKey,
        decPlainBlock: fixture.decPlainBlock,
        momentTitle: "Seal guarded recovery",
        claim: "- Observed: Published text guarded by seal check.",
      });
      const crash = await runRevisionCrashProcess({
        stateHome: fixture.stateHome,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
        crashAt: "after-revision-publish",
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });
      const cleanPublishedNote = readFileSync(fixture.notePath, "utf8");

      const brokenSealNote = cleanPublishedNote.replace(
        "Published text guarded by seal check.",
        "Tampered published text on disk.",
      );
      overwriteNoteFile(fixture.notePath, brokenSealNote);
      const brokenRefusal = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
      });
      expect(brokenRefusal.exitCode, brokenRefusal.envelope.message).toBe(3);
      expect(brokenRefusal.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(brokenRefusal.envelope.message).toContain("--from-edit");
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("open");

      const missingBlockNote = removeMarkedBlock(
        cleanPublishedNote,
        `${fixture.novKey} November`,
      );
      overwriteNoteFile(fixture.notePath, missingBlockNote);
      const missingRefusal = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
      });
      expect(missingRefusal.exitCode, missingRefusal.envelope.message).toBe(3);
      expect(missingRefusal.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(missingRefusal.envelope.message).toContain(
        "chapter apply --wiki <root> --record person_ada --repair",
      );
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("open");
    },
    testTimeoutForCommands(6),
  );

  test(
    "injected close-failed (SQLITE_BUSY) resolves to DOMAIN_WIKI_WRITE_UNCONFIRMED surfacing repair text and leaving request open, then settles cleanly on retry",
    async () => {
      const fixture = await setupTwoChapterWiki();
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
        momentTitle: "Close failure recovery",
        claim: "- Observed: Traded heirloom seedlings before the store lock.",
      });
      const busyCli = createRevisionCli({
        stateHome: fixture.stateHome,
        chapterReopenStoreSeam: {
          closeReopenRequest: () => ({
            kind: "refused",
            reason: "busy",
            message:
              "Item store locked during close (SQLITE_BUSY). Repair: wait and rerun.",
          }),
        },
      });
      const unconfirmed = await runChapterApplyReviseInProcess({
        cli: busyCli,
        wiki: fixture.wiki,
        draftPath,
        chapterKey: fixture.novKey,
      });
      expect(unconfirmed.exitCode, unconfirmed.envelope.message).not.toBe(0);
      expect(
        unconfirmed.envelope.result.causeCode,
        unconfirmed.envelope.message,
      ).toBe("DOMAIN_WIKI_WRITE_UNCONFIRMED");
      expect(unconfirmed.envelope.message).toContain("SQLITE_BUSY");
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("open");

      const retry = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath,
        chapterKey: fixture.novKey,
      });
      expect(retry.exitCode, retry.envelope.message).toBe(0);
      expect(retry.envelope.result.data).toMatchObject({ status: "unchanged" });
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("closed");
    },
    testTimeoutForCommands(6),
  );

  test(
    "landed state handles exact retry (unchanged), differing draft (precondition), seal-broken/missing (refused), and mid-publication after-rename SIGKILL settles cleanly",
    async () => {
      const fixture = await setupTwoChapterWiki();
      await openReopenForChapter({
        cli: fixture.cli,
        wiki: fixture.wiki,
        chapterKey: fixture.novKey,
      });
      const exactDraft = await buildNovRevisionDraft({
        cli: fixture.cli,
        wiki: fixture.wiki,
        novKey: fixture.novKey,
        decPlainBlock: fixture.decPlainBlock,
        momentTitle: "Mid-publication and landed",
        claim: "- Observed: Settled across after-rename crash.",
      });
      const differentDraft = await buildNovRevisionDraft({
        cli: fixture.cli,
        wiki: fixture.wiki,
        novKey: fixture.novKey,
        decPlainBlock: fixture.decPlainBlock,
        momentTitle: "Other landed title",
        claim: "- Observed: Different landed text.",
      });

      const crash = await runRevisionCrashProcess({
        stateHome: fixture.stateHome,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
        crashAt: "after-rename",
      });
      expect(crash).toMatchObject({ kind: "signalled", signalCode: "SIGKILL" });
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(1);

      const settled = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
      });
      expect(settled.exitCode, settled.envelope.message).toBe(0);
      expect(settled.envelope.result.data).toMatchObject({
        status: "unchanged",
      });
      expect(readPendingPublicationsCount(fixture.storePath)).toBe(0);
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("closed");

      const landedAgain = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
      });
      expect(landedAgain.exitCode, landedAgain.envelope.message).toBe(0);
      expect(landedAgain.envelope.result.data).toMatchObject({
        status: "unchanged",
      });
      expect(landedAgain.envelope.result.effects).toEqual({
        completed: ["relationship-section.write"],
        remaining: [],
        uncertain: [],
        inventoryComplete: true,
      });

      const landedDiff = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: differentDraft,
        chapterKey: fixture.novKey,
      });
      expect(landedDiff.exitCode, landedDiff.envelope.message).toBe(3);
      expect(landedDiff.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );

      const landedNote = readFileSync(fixture.notePath, "utf8");
      expect(
        readRawBlockEntriesForKey(
          fixture.storePath,
          `${fixture.novKey} November`,
        )[1]?.seal,
      ).toBe(
        independentSealOfBlockKey(landedNote, `${fixture.novKey} November`),
      );
      overwriteNoteFile(
        fixture.notePath,
        landedNote.replace(
          "Settled across after-rename crash.",
          "Edited landed.",
        ),
      );
      const landedBroken = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
      });
      expect(landedBroken.exitCode, landedBroken.envelope.message).toBe(3);
      expect(landedBroken.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );

      const landedMissingNote = removeMarkedBlock(
        landedNote,
        `${fixture.novKey} November`,
      );
      overwriteNoteFile(fixture.notePath, landedMissingNote);
      const landedMissing = await runChapterApplyReviseInProcess({
        cli: fixture.cli,
        wiki: fixture.wiki,
        draftPath: exactDraft,
        chapterKey: fixture.novKey,
      });
      expect(
        {
          exitCode: landedMissing.exitCode,
          causeCode: landedMissing.envelope.result.causeCode,
          transactionState: landedMissing.envelope.result.transactionState,
        },
        landedMissing.envelope.message,
      ).toEqual({
        exitCode: 3,
        causeCode: "DOMAIN_WIKI_WRITE_REFUSED",
        transactionState: "unchanged",
      });
      expect(landedMissing.envelope.message).toContain(
        "chapter apply --wiki <root> --record person_ada --repair",
      );
      expect(readFileSync(fixture.notePath, "utf8")).toBe(landedMissingNote);
      expect(readRawReopenRows(fixture.storePath)[0]?.state).toBe("closed");
    },
    testTimeoutForCommands(8),
  );
});
