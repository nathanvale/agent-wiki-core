import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { compareCodeUnits } from "./support/files.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureProcess,
  storedIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  assertRefilingOnlyRepair,
  assertStoreBytesUnchanged,
  expectedFixtureRuleFinding,
  expectedOrphanFindingsFor,
  findingsFromInProcessCheck,
  findingsFromProcessCheck,
  generateThreeMonthBatches,
  notesForBulkRecords,
  primaryBulkRecords,
  pushGeneratedBatches,
  readStoreBytes,
} from "./support/orphan-batches.ts";
import { expectNoLeak } from "./support/output-checks.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

describe("spec F check 5: three-month bulk push, deletion and refiling proof", () => {
  test(
    "reports three orphans beside fixture findings with refiling-only repairs, clears one on refile with items readable, and never changes store bytes",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        storeId: firstStoreId,
        notes: notesForBulkRecords(primaryBulkRecords, {
          includeRuleMarkerNote: true,
        }),
      });
      const mounted = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
      });

      const generated = generateThreeMonthBatches({
        seed: 20261205,
        records: primaryBulkRecords,
        batchCount: 6,
        daySpan: 92,
      });
      expect(generated.batches.length).toBe(6);
      expect(generated.totalItems).toBeGreaterThanOrEqual(92);
      for (const entry of primaryBulkRecords) {
        expect(
          generated.countsByRecord.get(entry.recordId) ?? 0,
        ).toBeGreaterThan(10);
      }

      await pushGeneratedBatches(mounted, wiki, generated.batches);

      const storePath = storePathIn(stateHome, firstStoreId);
      const bytesAfterPushes = readStoreBytes(storePath);

      const initialFindings = findingsFromInProcessCheck(
        await mounted.inProcess(["family", "check", "--wiki", wiki]),
      );
      expect(
        initialFindings.filter((finding) => finding.check === "item-store"),
      ).toEqual([]);
      expect(
        initialFindings.filter((finding) => finding.check === "wiki-rule"),
      ).toEqual([expectedFixtureRuleFinding]);
      assertStoreBytesUnchanged(storePath, bytesAfterPushes);

      for (const entry of primaryBulkRecords) {
        rmSync(join(wiki, entry.relativePath));
      }

      const allRecordIds = primaryBulkRecords.map((entry) => entry.recordId);
      const expectedAllThreeOrphans = expectedOrphanFindingsFor(
        allRecordIds,
        generated.countsByRecord,
      );

      const deletedInProcess = findingsFromInProcessCheck(
        await mounted.inProcess(["family", "check", "--wiki", wiki]),
      );
      const deletedOrphansInProcess = deletedInProcess.filter(
        (finding) => finding.check === "item-store",
      );
      expect(deletedOrphansInProcess).toEqual(expectedAllThreeOrphans);
      for (const finding of deletedOrphansInProcess) {
        assertRefilingOnlyRepair(finding);
      }
      expect(
        deletedInProcess.filter((finding) => finding.check === "wiki-rule"),
      ).toEqual([expectedFixtureRuleFinding]);
      assertStoreBytesUnchanged(storePath, bytesAfterPushes);

      const deletedRealProcess = runFixtureProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        wiki,
        "--json",
      ]);
      const deletedFindingsProcess =
        findingsFromProcessCheck(deletedRealProcess);
      const deletedOrphansProcess = deletedFindingsProcess.filter(
        (finding) => finding.check === "item-store",
      );
      expect(deletedOrphansProcess).toEqual(expectedAllThreeOrphans);
      for (const finding of deletedOrphansProcess) {
        assertRefilingOnlyRepair(finding);
      }
      expect(
        deletedFindingsProcess.filter(
          (finding) => finding.check === "wiki-rule",
        ),
      ).toEqual([expectedFixtureRuleFinding]);
      expect(generated.sampleTexts.length).toBeGreaterThan(0);
      expect(generated.sampleLocators.length).toBeGreaterThan(0);
      expectNoLeak(deletedRealProcess.stdout, [
        ...generated.sampleTexts.map((value, index) => ({
          label: `sampleText[${String(index)}]`,
          value,
        })),
        ...generated.sampleLocators.map((value, index) => ({
          label: `sampleLocator[${String(index)}]`,
          value,
        })),
      ]);
      assertStoreBytesUnchanged(storePath, bytesAfterPushes);

      const refiledRecord = primaryBulkRecords[1];
      writeFileSync(
        join(wiki, refiledRecord.relativePath),
        personNote(refiledRecord.recordId, refiledRecord.title),
      );

      const remainingRecordIds = allRecordIds.filter(
        (recordId) => recordId !== refiledRecord.recordId,
      );
      const expectedRemainingOrphans = expectedOrphanFindingsFor(
        remainingRecordIds,
        generated.countsByRecord,
      );

      const afterRefileInProcess = findingsFromInProcessCheck(
        await mounted.inProcess(["family", "check", "--wiki", wiki]),
      );
      const refiledOrphansInProcess = afterRefileInProcess.filter(
        (finding) => finding.check === "item-store",
      );
      expect(refiledOrphansInProcess).toEqual(expectedRemainingOrphans);
      for (const finding of refiledOrphansInProcess) {
        assertRefilingOnlyRepair(finding);
      }
      expect(
        afterRefileInProcess.filter((finding) => finding.check === "wiki-rule"),
      ).toEqual([expectedFixtureRuleFinding]);
      assertStoreBytesUnchanged(storePath, bytesAfterPushes);

      const afterRefileProcess = runFixtureProcess(stateHome, [
        "family",
        "check",
        "--wiki",
        wiki,
        "--json",
      ]);
      const refiledOrphansProcess = findingsFromProcessCheck(
        afterRefileProcess,
      ).filter((finding) => finding.check === "item-store");
      expect(refiledOrphansProcess).toEqual(expectedRemainingOrphans);
      assertStoreBytesUnchanged(storePath, bytesAfterPushes);

      const storeContents = storedIn(stateHome, firstStoreId);
      const refiledStoredIds = storeContents.items
        .filter(
          (item) =>
            item.subject.kind === "record" &&
            item.subject.record === refiledRecord.recordId,
        )
        .map((item) => item.id)
        .sort(compareCodeUnits);
      const expectedRefiledIds = [
        ...(generated.itemIdsByRecord.get(refiledRecord.recordId) ?? []),
      ].sort(compareCodeUnits);
      expect(refiledStoredIds).toEqual(expectedRefiledIds);
      expect(storeContents.items.length).toBe(generated.totalItems);
      assertStoreBytesUnchanged(storePath, bytesAfterPushes);
    },
    testTimeoutForCommands(2),
  );
});
