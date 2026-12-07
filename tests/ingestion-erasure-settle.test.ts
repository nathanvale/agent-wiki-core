import { describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  epochFloorPathIn,
  eraseArguments,
  firstErasureRequestId,
  pushBatchOk,
  resumeEraseArguments,
  unknownErasureRequestId,
} from "./support/ingestion-erasure.ts";
import { assertForgetHardRules } from "./support/ingestion-erasure-hard-rules.ts";
import {
  assertAllFiveStoreReadersSucceed,
  assertAllPendingRefusals,
  assertBelowFloorRoute,
  combinedFixtureEnv,
  createStoreReaderWiki,
  expectNoLeak,
  readStateReportJson,
  seedRecordBatch,
  stopErasureAtStep,
  storeReadingCommands,
} from "./support/ingestion-erasure-settle.ts";
import {
  firstStoreId,
  newStateHome,
  parseProcessEnvelope,
  pushArguments,
  runCrashFixtureProcess,
  runFixtureProcess,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

describe("spec G check 7: crash replay and state report", () => {
  test(
    "pending stops across prepare, floor, remove, and clean refuse all 5 store-reading routes and blocked push modes, then resume cleanly",
    async () => {
      const pendingStops: readonly {
        readonly stopAt:
          | "after-prepare-commit"
          | "after-floor-write"
          | "after-remove"
          | "after-clean";
        readonly expectedPhase: "prepared" | "removed" | "cleaned";
        readonly expectedFloorPresent: boolean;
      }[] = [
        {
          stopAt: "after-prepare-commit",
          expectedPhase: "prepared",
          expectedFloorPresent: false,
        },
        {
          stopAt: "after-floor-write",
          expectedPhase: "prepared",
          expectedFloorPresent: true,
        },
        {
          stopAt: "after-remove",
          expectedPhase: "removed",
          expectedFloorPresent: true,
        },
        {
          stopAt: "after-clean",
          expectedPhase: "cleaned",
          expectedFloorPresent: true,
        },
      ];

      for (const entry of pendingStops) {
        const { stopAt } = entry;
        const stateHome = newStateHome();
        const targetRecord = `person_pending_${stopAt.replaceAll("-", "_")}`;
        const { wiki, draftPath, batchPath } =
          createStoreReaderWiki(targetRecord);
        await pushBatchOk(
          stateHome,
          wiki,
          seedRecordBatch(targetRecord, `seed-${stopAt}`),
        );
        stopErasureAtStep({
          stateHome,
          requestIdText: firstErasureRequestId,
          record: targetRecord,
          stopAt,
        });

        await assertForgetHardRules({
          stateHome,
          targetRecord,
          expectFinished: false,
          expectedStoreEpoch: 1,
          expectedFloorPresent: entry.expectedFloorPresent,
          expectedPendingPhase: entry.expectedPhase,
          label: `at ${stopAt}`,
        });

        assertAllPendingRefusals({
          stateHome,
          wiki,
          record: targetRecord,
          draftPath,
          batchPath,
          requestId: firstErasureRequestId,
        });

        const resumed = runFixtureProcess(
          stateHome,
          [...resumeEraseArguments(wiki, firstErasureRequestId), "--json"],
          { extraEnv: combinedFixtureEnv },
        );
        expect(resumed.exitCode).toBe(0);
        const resumedEnvelope = parseProcessEnvelope(resumed);
        expect(resumedEnvelope["result"]).toMatchObject({
          causeCode: "SUCCESS_COMPLETED",
          data: { requestId: firstErasureRequestId, storeEpoch: 1 },
        });

        const reportAfter = readStateReportJson(stateHome);
        expect(reportAfter.unfinished).toEqual([]);
        expect(reportAfter.pendingErasures).toEqual([]);
        await assertForgetHardRules({
          stateHome,
          targetRecord,
          sentinelText: "Spec G check 7 item.",
          expectFinished: true,
          expectedStoreEpoch: 1,
          expectedFloorPresent: true,
          expectedPendingPhase: null,
          label: `after resuming ${stopAt}`,
        });
        expectNoLeak({
          texts: [resumed.stdout, resumed.stderr],
          stateHome,
          recordId: targetRecord,
        });
        assertAllFiveStoreReadersSucceed({
          stateHome,
          wiki,
          record: targetRecord,
          draftPath,
          batchPath,
        });
      }
    },
    testTimeoutForCommands(12),
  );

  test(
    "before-prepare-commit leaves nothing pending; after-complete lets readers succeed and --resume-erase closes without note counts or record ID",
    async () => {
      const stateHomeBefore = newStateHome();
      const targetBefore = "person_before_prepare";
      const beforeFixture = createStoreReaderWiki(targetBefore);
      await pushBatchOk(
        stateHomeBefore,
        beforeFixture.wiki,
        seedRecordBatch(targetBefore, "before-1"),
      );
      stopErasureAtStep({
        stateHome: stateHomeBefore,
        requestIdText: firstErasureRequestId,
        record: targetBefore,
        stopAt: "before-prepare-commit",
      });
      const beforeReport = readStateReportJson(stateHomeBefore);
      expect(beforeReport.pendingErasures).toEqual([]);
      expect(existsSync(epochFloorPathIn(stateHomeBefore))).toBe(false);
      await assertForgetHardRules({
        stateHome: stateHomeBefore,
        targetRecord: targetBefore,
        expectFinished: false,
        expectedStoreEpoch: 0,
        expectedFloorPresent: false,
        expectedPendingPhase: null,
        label: "at before-prepare-commit",
      });
      assertAllFiveStoreReadersSucceed({
        stateHome: stateHomeBefore,
        ...beforeFixture,
        record: targetBefore,
      });

      const stateHomeComplete = newStateHome();
      const targetComplete = "person_after_complete";
      const completeFixture = createStoreReaderWiki(targetComplete);
      await pushBatchOk(
        stateHomeComplete,
        completeFixture.wiki,
        seedRecordBatch(targetComplete, "complete-1"),
      );
      stopErasureAtStep({
        stateHome: stateHomeComplete,
        requestIdText: firstErasureRequestId,
        record: targetComplete,
        stopAt: "after-complete",
      });
      await assertForgetHardRules({
        stateHome: stateHomeComplete,
        targetRecord: targetComplete,
        sentinelText: "Spec G check 7 item.",
        expectFinished: true,
        expectedStoreEpoch: 1,
        expectedFloorPresent: true,
        expectedPendingPhase: null,
        label: "at after-complete",
      });
      assertAllFiveStoreReadersSucceed({
        stateHome: stateHomeComplete,
        ...completeFixture,
        record: targetComplete,
      });

      for (const attempt of [1, 2]) {
        const resumed = runFixtureProcess(
          stateHomeComplete,
          [
            ...resumeEraseArguments(
              completeFixture.wiki,
              firstErasureRequestId,
            ),
            "--json",
          ],
          { extraEnv: combinedFixtureEnv },
        );
        expect(resumed.exitCode, `attempt ${String(attempt)}`).toBe(0);
        const envelope = parseProcessEnvelope(resumed);
        const result = readObject(
          envelope["result"],
          "resume result",
          (v) => v,
        );
        const data = readObject(result["data"], "resume data", (v) => v);
        expect(data["requestId"]).toBe(firstErasureRequestId);
        expect(data["noteCounts"]).toBeUndefined();
        await assertForgetHardRules({
          stateHome: stateHomeComplete,
          targetRecord: targetComplete,
          sentinelText: "Spec G check 7 item.",
          expectFinished: true,
          expectedStoreEpoch: 1,
          expectedFloorPresent: true,
          expectedPendingPhase: null,
          label: `after-complete resume ${String(attempt)}`,
        });
        expectNoLeak({
          texts: [resumed.stdout, resumed.stderr],
          stateHome: stateHomeComplete,
          recordId: targetComplete,
        });
      }
    },
    testTimeoutForCommands(8),
  );

  test(
    "real-process SIGKILL stops via crash-consumer-cli preserve AtMostOneOpenCase and FinishedCleanly on resume",
    async () => {
      const stateHome = newStateHome();
      const targetRecord = "person_sigkill_replay";
      const { wiki, draftPath, batchPath } =
        createStoreReaderWiki(targetRecord);
      await pushBatchOk(
        stateHome,
        wiki,
        seedRecordBatch(targetRecord, "sigkill-seed-1"),
      );
      stopErasureAtStep({
        stateHome,
        requestIdText: firstErasureRequestId,
        record: targetRecord,
        stopAt: "after-remove",
      });

      const killedAtOpen = runCrashFixtureProcess(
        stateHome,
        [...resumeEraseArguments(wiki, firstErasureRequestId), "--json"],
        "case-open-nothing-saved",
        combinedFixtureEnv,
      );
      expect(killedAtOpen.killed).toBe(true);
      const reportAtOpen = readStateReportJson(stateHome);
      expect(reportAtOpen.unfinished).toHaveLength(1);
      const openOpId = String(reportAtOpen.unfinished[0]?.["operationId"]);
      await assertForgetHardRules({
        stateHome,
        targetRecord,
        expectFinished: false,
        expectedStoreEpoch: 1,
        expectedFloorPresent: true,
        expectedPendingPhase: "removed",
        label: "at SIGKILL case-open-nothing-saved",
      });

      assertAllPendingRefusals({
        stateHome,
        wiki,
        record: targetRecord,
        draftPath,
        batchPath,
        requestId: firstErasureRequestId,
      });
      const reportStillOpen = readStateReportJson(stateHome);
      expect(reportStillOpen.unfinished).toHaveLength(1);
      expect(String(reportStillOpen.unfinished[0]?.["operationId"])).toBe(
        openOpId,
      );

      for (const crashAt of [
        "saved-not-confirmed",
        "read-back-done-case-not-settled",
      ] as const) {
        const killed = runCrashFixtureProcess(
          stateHome,
          [...resumeEraseArguments(wiki, firstErasureRequestId), "--json"],
          crashAt,
          combinedFixtureEnv,
        );
        expect(killed.killed).toBe(true);
        const midReport = readStateReportJson(stateHome);
        expect(midReport.unfinished).toHaveLength(1);
        expect(midReport.unfinished[0]?.["erasure"]).toMatchObject({
          requestId: firstErasureRequestId,
          phase: "completed",
        });
        await assertForgetHardRules({
          stateHome,
          targetRecord,
          expectFinished: false,
          expectedStoreEpoch: 1,
          expectedFloorPresent: true,
          expectedPendingPhase: null,
          label: `at SIGKILL ${crashAt}`,
        });
      }

      const finalResume = runFixtureProcess(
        stateHome,
        [...resumeEraseArguments(wiki, firstErasureRequestId), "--json"],
        { extraEnv: combinedFixtureEnv },
      );
      expect(finalResume.exitCode).toBe(0);
      const finalReport = readStateReportJson(stateHome);
      expect(finalReport.unfinished).toEqual([]);
      expect(finalReport.pendingErasures).toEqual([]);
      await assertForgetHardRules({
        stateHome,
        targetRecord,
        sentinelText: "Spec G check 7 item.",
        expectFinished: true,
        expectedStoreEpoch: 1,
        expectedFloorPresent: true,
        expectedPendingPhase: null,
        label: "after SIGKILL final resume",
      });
      expectNoLeak({
        texts: [finalResume.stdout, finalResume.stderr],
        stateHome,
        recordId: targetRecord,
      });
    },
    testTimeoutForCommands(10),
  );

  test(
    "restored pre-erasure DB below floor refuses all 5 store-reading routes and all 3 push modes with zero bytes changed",
    async () => {
      const stateHome = newStateHome();
      const targetRecord = "person_below_floor_routes";
      const { wiki, draftPath, batchPath } =
        createStoreReaderWiki(targetRecord);
      await pushBatchOk(
        stateHome,
        wiki,
        seedRecordBatch(targetRecord, "floor-seed-1"),
      );
      const storePath = storePathIn(stateHome, firstStoreId);
      const backupDir = testFolder("erasure-backup-");
      const backupPath = join(backupDir, "pre-erasure.sqlite");
      copyFileSync(storePath, backupPath);

      const erased = runFixtureProcess(
        stateHome,
        [
          ...eraseArguments(wiki, {
            version: 1,
            requestId: firstErasureRequestId,
            record: targetRecord,
          }),
          "--json",
        ],
        { extraEnv: combinedFixtureEnv },
      );
      expect(erased.exitCode).toBe(0);

      writeFileSync(storePath, readFileSync(backupPath));
      const beforeBytes = readFileSync(storePath);

      for (const route of storeReadingCommands({
        wiki,
        record: targetRecord,
        draftPath,
        batchPath,
      })) {
        assertBelowFloorRoute({
          stateHome,
          argv: route.argv,
          label: route.label,
          storePath,
          beforeBytes,
        });
      }
      const pushModes = [
        {
          label: "push --batch",
          argv: [
            ...pushArguments(
              wiki,
              seedRecordBatch(targetRecord, "floor-batch", 1),
            ),
            "--json",
          ],
        },
        {
          label: "push --erase",
          argv: [
            ...eraseArguments(wiki, {
              version: 1,
              requestId: firstErasureRequestId,
              record: targetRecord,
            }),
            "--json",
          ],
        },
        {
          label: "push --resume-erase",
          argv: [
            ...resumeEraseArguments(wiki, firstErasureRequestId),
            "--json",
          ],
        },
      ];
      for (const mode of pushModes) {
        assertBelowFloorRoute({
          stateHome,
          argv: mode.argv,
          label: mode.label,
          storePath,
          beforeBytes,
          forbiddenRecordId: targetRecord,
        });
      }
      expectNoLeak({
        texts: [erased.stdout, erased.stderr],
        stateHome,
        recordId: targetRecord,
        excludePaths: [storePath],
      });
    },
    testTimeoutForCommands(10),
  );

  test(
    "with nothing pending, unknown --resume-erase ID and reused --erase request ID return DOMAIN_INGESTION_ERASURE_REFUSED",
    async () => {
      const stateHome = newStateHome();
      const targetRecord = "person_refused_ids";
      const { wiki } = createStoreReaderWiki(targetRecord);
      await pushBatchOk(
        stateHome,
        wiki,
        seedRecordBatch(targetRecord, "refused-seed-1"),
      );
      const erased = runFixtureProcess(
        stateHome,
        [
          ...eraseArguments(wiki, {
            version: 1,
            requestId: firstErasureRequestId,
            record: targetRecord,
          }),
          "--json",
        ],
        { extraEnv: combinedFixtureEnv },
      );
      expect(erased.exitCode).toBe(0);

      const unknownRun = runFixtureProcess(
        stateHome,
        [...resumeEraseArguments(wiki, unknownErasureRequestId), "--json"],
        { extraEnv: combinedFixtureEnv },
      );
      expect(unknownRun.exitCode).toBe(3);
      expect(parseProcessEnvelope(unknownRun)["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_ERASURE_REFUSED",
      });

      const reusedRun = runFixtureProcess(
        stateHome,
        [
          ...eraseArguments(wiki, {
            version: 1,
            requestId: firstErasureRequestId,
            record: targetRecord,
          }),
          "--json",
        ],
        { extraEnv: combinedFixtureEnv },
      );
      expect(reusedRun.exitCode).toBe(3);
      expect(parseProcessEnvelope(reusedRun)["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_ERASURE_REFUSED",
      });
      expectNoLeak({
        texts: [
          unknownRun.stdout,
          unknownRun.stderr,
          reusedRun.stdout,
          reusedRun.stderr,
        ],
        stateHome,
        recordId: targetRecord,
      });
    },
    testTimeoutForCommands(6),
  );
});
