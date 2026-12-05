import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureProcess,
  secondStoreId,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import {
  assertRefilingOnlyRepair,
  assertStoreBytesUnchanged,
  expectedOrphanFindingsFor,
  findingsFromInProcessCheck,
  findingsFromProcessCheck,
  generateThreeMonthBatches,
  notesForBulkRecords,
  primaryBulkRecords,
  pushGeneratedBatches,
  readStoreBytes,
} from "./support/orphan-batches.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

describe("spec F check 5: two-wiki store isolation and seeded subset property proof", () => {
  test(
    "one mounted tool checks two wikis with distinct store IDs and overlapping record and item IDs without cross-talk or byte changes",
    async () => {
      const stateHome = newStateHome();
      const firstWiki = ingestionWiki({
        storeId: firstStoreId,
        notes: notesForBulkRecords(primaryBulkRecords),
      });
      const secondWiki = ingestionWiki({
        storeId: secondStoreId,
        notes: notesForBulkRecords(primaryBulkRecords),
      });

      const mounted = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
      });

      const firstGenerated = generateThreeMonthBatches({
        seed: 101,
        records: primaryBulkRecords,
        batchCount: 6,
        daySpan: 92,
        itemIdPrefix: "shared-msg",
      });
      const secondGenerated = generateThreeMonthBatches({
        seed: 207,
        records: primaryBulkRecords,
        batchCount: 5,
        daySpan: 92,
        itemIdPrefix: "shared-msg",
      });

      expect(firstGenerated.totalItems).not.toBe(secondGenerated.totalItems);

      await pushGeneratedBatches(mounted, firstWiki, firstGenerated.batches);
      await pushGeneratedBatches(mounted, secondWiki, secondGenerated.batches);

      const firstStorePath = storePathIn(stateHome, firstStoreId);
      const secondStorePath = storePathIn(stateHome, secondStoreId);
      const firstStoreBytes = readStoreBytes(firstStorePath);
      const secondStoreBytes = readStoreBytes(secondStorePath);

      const firstDeleted = [primaryBulkRecords[0], primaryBulkRecords[2]];
      const secondDeleted = [primaryBulkRecords[1]];

      for (const entry of firstDeleted) {
        if (entry !== undefined) rmSync(join(firstWiki, entry.relativePath));
      }
      for (const entry of secondDeleted) {
        if (entry !== undefined) rmSync(join(secondWiki, entry.relativePath));
      }

      const expectedFirstOrphans = expectedOrphanFindingsFor(
        firstDeleted.flatMap((entry) =>
          entry === undefined ? [] : [entry.recordId],
        ),
        firstGenerated.countsByRecord,
      );
      const expectedSecondOrphans = expectedOrphanFindingsFor(
        secondDeleted.flatMap((entry) =>
          entry === undefined ? [] : [entry.recordId],
        ),
        secondGenerated.countsByRecord,
      );

      const firstCheckInProcess = findingsFromInProcessCheck(
        await mounted.inProcess(["family", "check", "--wiki", firstWiki]),
      ).filter((finding) => finding.check === "item-store");
      const secondCheckInProcess = findingsFromInProcessCheck(
        await mounted.inProcess(["family", "check", "--wiki", secondWiki]),
      ).filter((finding) => finding.check === "item-store");

      expect(firstCheckInProcess).toEqual(expectedFirstOrphans);
      expect(secondCheckInProcess).toEqual(expectedSecondOrphans);
      for (const finding of [...firstCheckInProcess, ...secondCheckInProcess]) {
        assertRefilingOnlyRepair(finding);
      }
      assertStoreBytesUnchanged(firstStorePath, firstStoreBytes);
      assertStoreBytesUnchanged(secondStorePath, secondStoreBytes);

      const firstCheckProcess = findingsFromProcessCheck(
        runFixtureProcess(stateHome, [
          "family",
          "check",
          "--wiki",
          firstWiki,
          "--json",
        ]),
      ).filter((finding) => finding.check === "item-store");
      const secondCheckProcess = findingsFromProcessCheck(
        runFixtureProcess(stateHome, [
          "family",
          "check",
          "--wiki",
          secondWiki,
          "--json",
        ]),
      ).filter((finding) => finding.check === "item-store");

      expect(firstCheckProcess).toEqual(expectedFirstOrphans);
      expect(secondCheckProcess).toEqual(expectedSecondOrphans);
      assertStoreBytesUnchanged(firstStorePath, firstStoreBytes);
      assertStoreBytesUnchanged(secondStorePath, secondStoreBytes);
    },
    testTimeoutForCommands(2),
  );

  test(
    "across generated seeds and deleted/refiled subsets, orphan findings match exact generated counts and never alter store bytes",
    async () => {
      const cases = [
        { seed: 3001, tag: "alpha", deletedIndexes: [0], refiledIndexes: [0] },
        {
          seed: 3002,
          tag: "beta",
          deletedIndexes: [0, 1],
          refiledIndexes: [1],
        },
        {
          seed: 3003,
          tag: "gamma",
          deletedIndexes: [1, 2],
          refiledIndexes: [2],
        },
        {
          seed: 3004,
          tag: "delta",
          deletedIndexes: [0, 1, 2],
          refiledIndexes: [0, 2],
        },
      ] as const;

      for (const trial of cases) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki({
          storeId: firstStoreId,
          notes: notesForBulkRecords(primaryBulkRecords),
        });
        const mounted = fixtureWiki({
          environment: { XDG_STATE_HOME: stateHome },
          ingestion: true,
        });
        const generated = generateThreeMonthBatches({
          seed: trial.seed,
          records: primaryBulkRecords,
          batchCount: 4,
          daySpan: 90,
          itemIdPrefix: `trial-${trial.tag}`,
        });

        await pushGeneratedBatches(mounted, wiki, generated.batches);

        const storePath = storePathIn(stateHome, firstStoreId);
        const beforeBytes = readStoreBytes(storePath);

        const deletedIds: string[] = [];
        for (const index of trial.deletedIndexes) {
          const entry = primaryBulkRecords[index];
          if (entry === undefined) continue;
          rmSync(join(wiki, entry.relativePath));
          deletedIds.push(entry.recordId);
        }

        const afterDelete = findingsFromInProcessCheck(
          await mounted.inProcess(["family", "check", "--wiki", wiki]),
        ).filter((finding) => finding.check === "item-store");
        expect(afterDelete).toEqual(
          expectedOrphanFindingsFor(deletedIds, generated.countsByRecord),
        );
        for (const finding of afterDelete) {
          assertRefilingOnlyRepair(finding);
        }
        assertStoreBytesUnchanged(storePath, beforeBytes);

        const refiledIdSet = new Set<string>();
        for (const index of trial.refiledIndexes) {
          const entry = primaryBulkRecords[index];
          if (entry === undefined) continue;
          writeFileSync(
            join(wiki, entry.relativePath),
            personNote(entry.recordId, entry.title),
          );
          refiledIdSet.add(entry.recordId);
        }

        const remainingDeletedIds = deletedIds.filter(
          (recordId) => !refiledIdSet.has(recordId),
        );
        const afterRefile = findingsFromInProcessCheck(
          await mounted.inProcess(["family", "check", "--wiki", wiki]),
        ).filter((finding) => finding.check === "item-store");
        expect(afterRefile).toEqual(
          expectedOrphanFindingsFor(
            remainingDeletedIds,
            generated.countsByRecord,
          ),
        );
        assertStoreBytesUnchanged(storePath, beforeBytes);
      }
    },
    testTimeoutForCommands(2),
  );
});
