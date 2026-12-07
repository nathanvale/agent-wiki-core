import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { stateReportPlainLines } from "../src/ingestion/plain.ts";
import {
  firstErasureRequestId,
  pushBatchOk,
  resumeEraseArguments,
} from "./support/ingestion-erasure.ts";
import {
  combinedFixtureEnv,
  createStoreReaderWiki,
  expectNoLeak,
  readStateReportJson,
  seedRecordBatch,
  stopErasureAtStep,
} from "./support/ingestion-erasure-settle.ts";
import {
  writeEmptyItemStore,
  writeEmptySqliteFile,
  writeNewerFormatStore,
  writeWrongIdentityStore,
} from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  newStateHome,
  parseProcessEnvelope,
  runCrashFixtureProcess,
  runFixtureProcess,
  secondStoreId,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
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
      expectNoLeak({
        texts: [
          scanOnlyPlain.stdout,
          scanOnlyPlain.stderr,
          withCasePlain.stdout,
          withCasePlain.stderr,
          resumed.stdout,
          resumed.stderr,
        ],
        stateHome,
        recordId: targetRecord,
      });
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

      const expectedConditions = [
        { storeId: belowFloorId, condition: "below-floor" },
        { storeId: "corrupt-store", condition: "corrupt" },
        { storeId: "hot-journal-store", condition: "unreadable" },
        { storeId: "newer-format-store", condition: "newer-format" },
        { storeId: "wrong-id-store", condition: "wrong-identity" },
      ];
      const observedConditions = reportJson.storeConditions.map((entry) => ({
        storeId: String(entry["storeId"]),
        condition: String(entry["condition"]),
      }));
      expect(observedConditions).toEqual(expectedConditions);
      for (const entry of reportJson.storeConditions) {
        expect(String(entry["repair"]).trim().length).toBeGreaterThan(0);
        expect(String(entry["message"])).toContain("Repair:");
      }

      expect(existsSync(hotJournalPath)).toBe(true);
      expect(readFileSync(hotJournalPath).equals(journalSentinel)).toBe(true);

      const reportPlain = runFixtureProcess(stateHome, ["state", "report"], {
        extraEnv: combinedFixtureEnv,
      });
      expect(reportPlain.exitCode).toBe(0);
      expect(reportPlain.stdout).toContain("corrupt-store");
      expect(reportPlain.stdout).toContain(belowFloorId);
      expect(reportPlain.stdout).toContain(firstStoreId);
      expectNoLeak({
        texts: [reportPlain.stdout, reportPlain.stderr],
        stateHome,
        recordId: targetRecord,
        excludePaths: [storePathIn(stateHome, firstStoreId)],
      });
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
      expectNoLeak({
        texts: [reportPlain.stdout, reportPlain.stderr],
        stateHome,
        recordId: targetRecord,
        excludePaths: [storePathIn(stateHome, firstStoreId)],
      });
    },
    testTimeoutForCommands(8),
  );

  test(
    "state report refuses when item-store folder is a non-directory, broken symlink, or unreadable directory",
    () => {
      const folderCases: readonly {
        readonly label: string;
        readonly setup: (folder: string) => () => void;
      }[] = [
        {
          label: "regular file at itemStoreFolder",
          setup: (folder) => {
            mkdirSync(dirname(folder), { recursive: true });
            writeFileSync(folder, "not-a-directory");
            return () => {};
          },
        },
        {
          label: "broken symlink at itemStoreFolder",
          setup: (folder) => {
            mkdirSync(dirname(folder), { recursive: true });
            symlinkSync(join(dirname(folder), "missing-target"), folder);
            return () => {};
          },
        },
        ...(process.getuid?.() !== 0
          ? [
              {
                label: "unreadable 000 directory at itemStoreFolder",
                setup: (folder: string) => {
                  mkdirSync(folder, { recursive: true });
                  chmodSync(folder, 0o000);
                  return () => {
                    chmodSync(folder, 0o755);
                  };
                },
              },
            ]
          : []),
      ];

      for (const entry of folderCases) {
        const stateHome = newStateHome();
        const folder = storeFolderIn(stateHome);
        const cleanup = entry.setup(folder);
        try {
          const run = runFixtureProcess(
            stateHome,
            ["state", "report", "--json"],
            { extraEnv: combinedFixtureEnv },
          );
          expect(run.exitCode, entry.label).toBe(3);
          const envelope = parseProcessEnvelope(run);
          expect(envelope["result"], entry.label).toMatchObject({
            causeCode: "DOMAIN_PRECONDITION_UNMET",
          });
          expect(String(envelope["message"]), entry.label).toContain("Repair:");
        } finally {
          cleanup();
        }
      }
    },
    testTimeoutForCommands(6),
  );

  test(
    "state report deduplicates a pending erasure across symlinked state home paths",
    async () => {
      const realStateHome = newStateHome();
      const linkParent = testFolder("state-home-link-");
      const linkedStateHome = join(linkParent, "state-link");
      symlinkSync(realStateHome, linkedStateHome);

      const targetRecord = "person_symlink_dedupe";
      const { wiki } = createStoreReaderWiki(targetRecord);
      await pushBatchOk(
        realStateHome,
        wiki,
        seedRecordBatch(targetRecord, "symlink-seed-1"),
      );
      stopErasureAtStep({
        stateHome: realStateHome,
        requestIdText: firstErasureRequestId,
        record: targetRecord,
        stopAt: "after-remove",
      });

      const killed = runCrashFixtureProcess(
        linkedStateHome,
        [...resumeEraseArguments(wiki, firstErasureRequestId), "--json"],
        "case-open-nothing-saved",
        combinedFixtureEnv,
      );
      expect(killed.killed).toBe(true);

      const reportFromReal = readStateReportJson(realStateHome);
      expect(reportFromReal.unfinished).toHaveLength(1);
      expect(reportFromReal.pendingErasures).toHaveLength(1);
      expect(reportFromReal.pendingErasures[0]?.["storeId"]).toBe(firstStoreId);

      const reportFromLink = readStateReportJson(linkedStateHome);
      expect(reportFromLink.unfinished).toHaveLength(1);
      expect(reportFromLink.pendingErasures).toHaveLength(1);
      expect(reportFromLink.pendingErasures[0]?.["storeId"]).toBe(firstStoreId);
    },
    testTimeoutForCommands(6),
  );

  test(
    "state report surfaces corrupt epoch-floor beside an empty 0-table sqlite store as below-floor",
    () => {
      const stateHome = newStateHome();
      const folder = storeFolderIn(stateHome);
      mkdirSync(folder, { recursive: true });
      const emptyStoreId = "empty-corrupt-floor";
      writeEmptySqliteFile(join(folder, `${emptyStoreId}.sqlite`));
      writeFileSync(join(folder, `${emptyStoreId}.epoch-floor`), "corrupt\n");

      const reportJson = readStateReportJson(stateHome);
      expect(reportJson.storeConditions).toHaveLength(1);
      expect(reportJson.storeConditions[0]).toMatchObject({
        storeId: emptyStoreId,
        condition: "below-floor",
      });
      expect(String(reportJson.storeConditions[0]?.["message"])).toContain(
        "Repair:",
      );
    },
    testTimeoutForCommands(4),
  );

  test("stateReportPlainLines emits separate recovery steps for distinct stores sharing a requestId and deduplicates the same store across unfinished and pendingErasures", () => {
    const cases: readonly {
      readonly storeA: string;
      readonly storeB: string;
      readonly requestId: string;
      readonly unfinishedEntry: Record<string, unknown>;
    }[] = [
      {
        storeA: firstStoreId,
        storeB: secondStoreId,
        requestId: firstErasureRequestId,
        unfinishedEntry: {
          operationId: "op-unfinished-1",
          commandIdentity: "agent-wiki.ingestion-batch.push",
          store: join("item-stores", `${firstStoreId}.sqlite`),
          erasure: { requestId: firstErasureRequestId, phase: "removing" },
        },
      },
      {
        storeA: "wiki_alpha",
        storeB: "wiki_beta",
        requestId: "req-shared-alpha-beta",
        unfinishedEntry: {
          operationId: "op-unfinished-2",
          commandIdentity: "agent-wiki.ingestion-batch.push",
          store: null,
          scope: { storeId: "wiki_alpha" },
          erasure: { requestId: "req-shared-alpha-beta", phase: "removing" },
        },
      },
      {
        storeA: "store-1",
        storeB: "store-2",
        requestId: "req-shared-1-2",
        unfinishedEntry: {
          operationId: "op-unfinished-3",
          commandIdentity: "agent-wiki.ingestion-batch.push",
          store: "store-1",
          erasure: { requestId: "req-shared-1-2", phase: "sealing" },
        },
      },
    ];

    for (const sample of cases) {
      const lines = stateReportPlainLines({
        result: {
          data: {
            unfinished: [sample.unfinishedEntry],
            pendingErasures: [
              {
                storeId: sample.storeA,
                requestId: sample.requestId,
                phase: "removing",
              },
              {
                storeId: sample.storeB,
                requestId: sample.requestId,
                phase: "removing",
              },
            ],
            storeConditions: [],
          },
        },
      });
      const resumeLines = lines.filter((line) =>
        line.startsWith(
          `Next step: run ingestion-batch push --resume-erase ${sample.requestId}`,
        ),
      );
      expect(resumeLines).toEqual([
        `Next step: run ingestion-batch push --resume-erase ${sample.requestId} with --wiki for the wiki that owns store ${sample.storeA}.`,
        `Next step: run ingestion-batch push --resume-erase ${sample.requestId} with --wiki for the wiki that owns store ${sample.storeB}.`,
      ]);
    }
  });

  test(
    "state report surfaces corrupt or positive epoch-floor beside a zero-byte sqlite store as below-floor while keeping floorless zero-byte stores empty",
    () => {
      const stateHome = newStateHome();
      const folder = storeFolderIn(stateHome);
      mkdirSync(folder, { recursive: true });
      const corruptFloorStoreId = "zero-byte-corrupt-floor";
      const positiveFloorStoreId = "zero-byte-positive-floor";
      const noFloorStoreId = "zero-byte-no-floor";

      writeFileSync(
        join(folder, `${corruptFloorStoreId}.sqlite`),
        Buffer.alloc(0),
      );
      writeFileSync(
        join(folder, `${corruptFloorStoreId}.epoch-floor`),
        "corrupt\n",
      );
      writeFileSync(
        join(folder, `${positiveFloorStoreId}.sqlite`),
        Buffer.alloc(0),
      );
      writeFileSync(join(folder, `${positiveFloorStoreId}.epoch-floor`), "1\n");
      writeFileSync(join(folder, `${noFloorStoreId}.sqlite`), Buffer.alloc(0));

      const reportJson = readStateReportJson(stateHome);
      const observedConditions = reportJson.storeConditions.map((entry) => ({
        storeId: String(entry["storeId"]),
        condition: String(entry["condition"]),
      }));
      expect(observedConditions).toEqual([
        { storeId: corruptFloorStoreId, condition: "below-floor" },
        { storeId: positiveFloorStoreId, condition: "below-floor" },
      ]);
      for (const entry of reportJson.storeConditions) {
        expect(String(entry["message"])).toContain("Repair:");
      }
    },
    testTimeoutForCommands(4),
  );
});
