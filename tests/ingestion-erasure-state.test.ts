import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  firstErasureRequestId,
  pushBatchOk,
  resumeEraseArguments,
} from "./support/ingestion-erasure.ts";
import {
  combinedFixtureEnv,
  createStoreReaderWiki,
  readStateReportJson,
  seedRecordBatch,
  stopErasureAtStep,
} from "./support/ingestion-erasure-settle.ts";
import {
  writeEmptyItemStore,
  writeNewerFormatStore,
  writeWrongIdentityStore,
} from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  newStateHome,
  runCrashFixtureProcess,
  runFixtureProcess,
  secondStoreId,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

describe("spec G check 7: crash replay and state report", () => {
  test(
    "state report lists pending erasures with --resume-erase both with an open kernel case and via folder scan when unfinished is empty",
    async () => {
      const stateHome = newStateHome();
      const targetRecord = "person_state_report_scan";
      const { wiki } = createStoreReaderWiki(targetRecord);
      await pushBatchOk(
        stateHome,
        wiki,
        seedRecordBatch(targetRecord, "report-seed-1"),
      );
      stopErasureAtStep({
        stateHome,
        requestIdText: firstErasureRequestId,
        record: targetRecord,
        stopAt: "after-remove",
      });

      const scanOnlyJson = readStateReportJson(stateHome);
      expect(scanOnlyJson.unfinished).toEqual([]);
      expect(scanOnlyJson.pendingErasures).toHaveLength(1);
      expect(scanOnlyJson.pendingErasures[0]).toMatchObject({
        storeId: firstStoreId,
        requestId: firstErasureRequestId,
      });

      const scanOnlyPlain = runFixtureProcess(stateHome, ["state", "report"], {
        extraEnv: combinedFixtureEnv,
      });
      expect(scanOnlyPlain.exitCode).toBe(0);
      expect(scanOnlyPlain.stdout).toContain(firstStoreId);
      expect(scanOnlyPlain.stdout).toContain(
        `ingestion-batch push --resume-erase ${firstErasureRequestId}`,
      );
      expect(scanOnlyPlain.stdout).not.toContain(targetRecord);

      const killed = runCrashFixtureProcess(
        stateHome,
        [...resumeEraseArguments(wiki, firstErasureRequestId), "--json"],
        "case-open-nothing-saved",
        combinedFixtureEnv,
      );
      expect(killed.killed).toBe(true);

      const withCasePlain = runFixtureProcess(stateHome, ["state", "report"], {
        extraEnv: combinedFixtureEnv,
      });
      expect(withCasePlain.exitCode).toBe(0);
      expect(withCasePlain.stdout).toContain(
        `ingestion-batch push --resume-erase ${firstErasureRequestId}`,
      );

      const resumed = runFixtureProcess(
        stateHome,
        [...resumeEraseArguments(wiki, firstErasureRequestId), "--json"],
        { extraEnv: combinedFixtureEnv },
      );
      expect(resumed.exitCode).toBe(0);

      const cleanJson = readStateReportJson(stateHome);
      expect(cleanJson.unfinished).toEqual([]);
      expect(cleanJson.pendingErasures).toEqual([]);
    },
    testTimeoutForCommands(8),
  );

  test(
    "state report opens stores strictly readonly (leaving hot -journal untouched), skips 0-byte files, and reports corrupt, below-floor, wrong-identity, and newer-format stores beside pending erasure",
    async () => {
      const stateHome = newStateHome();
      const targetRecord = "person_state_report_readonly";
      const { wiki } = createStoreReaderWiki(targetRecord);
      await pushBatchOk(
        stateHome,
        wiki,
        seedRecordBatch(targetRecord, "readonly-seed-1"),
      );
      stopErasureAtStep({
        stateHome,
        requestIdText: firstErasureRequestId,
        record: targetRecord,
        stopAt: "after-remove",
      });

      const folder = storeFolderIn(stateHome);
      writeFileSync(join(folder, "zero-byte-store.sqlite"), Buffer.alloc(0));
      writeFileSync(
        join(folder, "corrupt-store.sqlite"),
        "not-a-sqlite-database",
      );
      const belowFloorId = secondStoreId;
      const belowFloorPath = storePathIn(stateHome, belowFloorId);
      writeEmptyItemStore(belowFloorPath, belowFloorId);
      writeFileSync(join(folder, `${belowFloorId}.epoch-floor`), "2\n");
      writeWrongIdentityStore(
        join(folder, "wrong-id-store.sqlite"),
        "99999999-9999-4999-8999-999999999999",
      );
      writeNewerFormatStore(join(folder, "newer-format-store.sqlite"));

      const hotJournalStorePath = join(folder, "hot-journal-store.sqlite");
      writeEmptyItemStore(hotJournalStorePath, "hot-journal-store");
      const hotJournalPath = `${hotJournalStorePath}-journal`;
      const journalSentinel = Buffer.from("hot-rollback-journal-sentinel");
      writeFileSync(hotJournalPath, journalSentinel);

      const reportJson = readStateReportJson(stateHome);
      expect(reportJson.pendingErasures).toHaveLength(1);
      expect(reportJson.pendingErasures[0]?.["storeId"]).toBe(firstStoreId);

      const conditionIds = reportJson.storeConditions.map((entry) =>
        String(entry["storeId"]),
      );
      expect(conditionIds).toContain("corrupt-store");
      expect(conditionIds).toContain(belowFloorId);
      expect(conditionIds).toContain("wrong-id-store");
      expect(conditionIds).toContain("newer-format-store");
      expect(conditionIds).not.toContain("zero-byte-store");

      expect(existsSync(hotJournalPath)).toBe(true);
      expect(readFileSync(hotJournalPath).equals(journalSentinel)).toBe(true);

      const reportPlain = runFixtureProcess(stateHome, ["state", "report"], {
        extraEnv: combinedFixtureEnv,
      });
      expect(reportPlain.exitCode).toBe(0);
      expect(reportPlain.stdout).toContain("corrupt-store");
      expect(reportPlain.stdout).toContain(belowFloorId);
      expect(reportPlain.stdout).toContain(firstStoreId);
    },
    testTimeoutForCommands(8),
  );

  test(
    "state report preserves an unfinished Spec O chapter apply wiki-root case untouched beside a folder-scanned pending erasure",
    async () => {
      const stateHome = newStateHome();
      const targetRecord = "person_spec_o_coexist";
      const { wiki } = createStoreReaderWiki(targetRecord);
      await pushBatchOk(
        stateHome,
        wiki,
        seedRecordBatch(targetRecord, "coexist-seed-1"),
      );

      const killedApply = runCrashFixtureProcess(
        stateHome,
        [
          "chapter",
          "apply",
          "--wiki",
          wiki,
          "--record",
          targetRecord,
          "--repair",
          "--json",
        ],
        "case-open-nothing-saved",
        combinedFixtureEnv,
      );
      expect(killedApply.killed).toBe(true);

      stopErasureAtStep({
        stateHome,
        requestIdText: firstErasureRequestId,
        record: targetRecord,
        stopAt: "after-remove",
      });

      const reportJson = readStateReportJson(stateHome);
      expect(reportJson.unfinished).toHaveLength(1);
      expect(String(reportJson.unfinished[0]?.["commandIdentity"])).toEndWith(
        ".chapter.apply",
      );
      expect(reportJson.unfinished[0]?.["store"]).toBeNull();
      expect(reportJson.unfinished[0]?.["resource"]).toMatchObject({
        kind: "wiki",
        path: wiki,
      });
      expect(reportJson.pendingErasures).toHaveLength(1);

      const reportPlain = runFixtureProcess(stateHome, ["state", "report"], {
        extraEnv: combinedFixtureEnv,
      });
      expect(reportPlain.exitCode).toBe(0);
      expect(reportPlain.stdout).toContain("chapter apply");
      expect(reportPlain.stdout).toContain(
        `ingestion-batch push --resume-erase ${firstErasureRequestId}`,
      );
    },
    testTimeoutForCommands(8),
  );
});
