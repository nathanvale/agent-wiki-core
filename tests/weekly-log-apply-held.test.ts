import { describe, expect, test } from "bun:test";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  pushAprilChatBatch,
} from "./support/chapter-apply.ts";
import { createSecondWikiInStateHome } from "./support/chapter-apply-settle.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import {
  cleanDraftRow,
  consumerCliPath,
  crashProcessEnv,
  readWeeklyLogProcessResult,
  spawnCrashProcess,
  spawnPausedInTransaction,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const processTimeout = testTimeoutForCommands(8);

describe("spec P ticket 2 AC 7: real-process concurrency and wiki lock isolation", () => {
  test(
    "paused weekly-log apply blocks concurrent weekly-log apply and chapter apply on same wiki with HELD while allowing second wiki and item-store push",
    async () => {
      const stateHome = newStateHome();
      const wiki = createChapterApplyWiki();
      const chapterCli = createChapterApplyCli({ stateHome });
      await pushAprilChatBatch(chapterCli, wiki);
      const stems = await readPlanStems(chapterCli, wiki);
      const closingDay = draftAuditClock.slice(0, 10);
      const monthName = stems.chapterKey === "2025-11" ? "November" : "April";
      const chapterDraft = writeDraftFile(
        buildDraftWithFrontMatter(
          "Ada is a friend from the allotment who traded tomato seedlings in spring.",
          [
            buildChapterBlock({
              heading: `${stems.chapterKey} ${monthName} · Seedlings planted`,
              summaryLine: `${stems.summaryStem} · approved by Ada`,
              claims: [
                "- Observed: We traded tomato seedlings on Saturday morning.",
              ],
              provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${closingDay} by Ada`,
            }),
          ],
        ),
      );
      const draftPath = writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L1",
          date: "2026-04-02",
          week: "2026-W14",
          evidence: "chat:1",
        }),
      ]);
      const second = await createSecondWikiInStateHome(stateHome);
      const secondDraft = writeWeeklyLogDraft([
        cleanDraftRow({
          id: "L1",
          date: "2026-04-02",
          week: "2026-W14",
          evidence: "chat:1",
        }),
      ]);
      const concurrencyEnv = crashProcessEnv(stateHome, {
        FIXTURE_WIKI_CLOCK: draftAuditClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      });

      const paused = await spawnPausedInTransaction({
        argv: [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
          "--json",
        ],
        env: concurrencyEnv,
      });
      try {
        const secondApply = await spawnCrashProcess({
          cliPath: consumerCliPath,
          argv: [
            "weekly-log",
            "apply",
            "--wiki",
            wiki,
            "--record",
            "person_ada",
            "--draft",
            draftPath,
            "--json",
          ],
          env: concurrencyEnv,
        });
        expect(readWeeklyLogProcessResult(secondApply).causeCode).toBe(
          "DOMAIN_WIKI_WRITE_HELD",
        );

        const chapterContender = await spawnCrashProcess({
          cliPath: consumerCliPath,
          argv: [
            "chapter",
            "apply",
            "--wiki",
            wiki,
            "--record",
            "person_ada",
            "--draft",
            chapterDraft,
            "--json",
          ],
          env: concurrencyEnv,
        });
        expect(readWeeklyLogProcessResult(chapterContender).causeCode).toBe(
          "DOMAIN_WIKI_WRITE_HELD",
        );

        const otherWikiRun = await spawnCrashProcess({
          cliPath: consumerCliPath,
          argv: [
            "weekly-log",
            "apply",
            "--wiki",
            second.wiki,
            "--record",
            "person_ada",
            "--draft",
            secondDraft,
            "--json",
          ],
          env: concurrencyEnv,
        });
        expect(readWeeklyLogProcessResult(otherWikiRun).causeCode).toBe(
          "SUCCESS_COMPLETED",
        );

        const independentStoreCli = createChapterApplyCli({ stateHome });
        await pushAprilChatBatch(independentStoreCli, wiki);

        const finished = await paused.release();
        expect(finished).toMatchObject({ kind: "exited", exitCode: 0 });
        expect(readWeeklyLogProcessResult(finished).causeCode).toBe(
          "SUCCESS_COMPLETED",
        );
      } finally {
        await paused.cleanup();
      }
    },
    processTimeout,
  );
});
