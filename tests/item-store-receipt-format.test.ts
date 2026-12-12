import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createObsidianNoteSurface } from "../src/note-surface/obsidian.ts";
import { missingStoreLayoutProblem } from "../src/shared/item-store/layout.ts";
import {
  commandKey,
  inProcessDriver,
  settleWiki,
} from "./support/block-marker-settle.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  pushArguments,
  readPragmaUserVersion,
  readSqlReceipts,
  runFixtureInProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readSummaryData } from "./support/item-store-summary.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const formatOneFixturePath = join(
  root,
  "tests/fixtures/ingestion/format-1-store",
  `${firstStoreId}.sqlite`,
);
const formatTwoFixturePath = join(
  root,
  "tests/fixtures/ingestion/format-2-store",
  `${firstStoreId}.sqlite`,
);
const formatThreeFixturePath = join(
  root,
  "tests/fixtures/ingestion/format-3-store",
  `${firstStoreId}.sqlite`,
);

function readSqlRevisionArrivalByOperation(
  storePath: string,
): ReadonlyMap<string, string> {
  const database = new Database(storePath, { readonly: true });
  try {
    const rows = database
      .query<{ operation_id: string; arrived_at: string }, []>(
        "SELECT operation_id, arrived_at FROM revisions ORDER BY arrival",
      )
      .all();
    const map = new Map<string, string>();
    for (const row of rows) {
      map.set(row.operation_id, row.arrived_at);
    }
    return map;
  } finally {
    database.close();
  }
}

function copyFixtureStore(fixturePath: string, stateHome: string): string {
  const folder = storeFolderIn(stateHome);
  mkdirSync(folder, { recursive: true });
  const target = storePathIn(stateHome, firstStoreId);
  copyFileSync(fixturePath, target);
  return target;
}

function dropReceiptArrivedAtColumn(storePath: string): void {
  const database = new Database(storePath, { create: false, readwrite: true });
  try {
    database.run("DROP TABLE receipts");
    database.run(
      "CREATE TABLE receipts (operation_id TEXT PRIMARY KEY, sequence INTEGER NOT NULL UNIQUE, batch_fingerprint TEXT NOT NULL, added INTEGER NOT NULL, revised INTEGER NOT NULL, unchanged INTEGER NOT NULL, highest_arrival INTEGER NOT NULL)",
    );
  } finally {
    database.close();
  }
}

describe("spec F check 10: format 1, 2 and 3 fixtures upgrade to format 4 with SQL receipt backfill check", () => {
  test("format 1, format 2 and format 3 fixtures upgrade to format 4 and backfill every receipt row in SQL", async () => {
    const fixtures = [
      {
        label: "format 1",
        path: formatOneFixturePath,
        startingVersion: 1,
        expectedPreUpgradeReceipts: 1,
      },
      {
        label: "format 2",
        path: formatTwoFixturePath,
        startingVersion: 2,
        expectedPreUpgradeReceipts: 1,
      },
      {
        label: "format 3",
        path: formatThreeFixturePath,
        startingVersion: 3,
        expectedPreUpgradeReceipts: 2,
      },
    ] as const;

    const nextPushInstant = "2026-12-06T12:00:00.000Z";

    for (const fixture of fixtures) {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const storePath = copyFixtureStore(fixture.path, stateHome);
      expect(readPragmaUserVersion(storePath), fixture.label).toBe(
        fixture.startingVersion,
      );
      const revisionArrivals = readSqlRevisionArrivalByOperation(storePath);

      const pushed = await runFixtureInProcess(
        stateHome,
        pushArguments(
          wiki,
          chatBatch([
            chatItem(`after-upgrade-${String(fixture.startingVersion)}`),
          ]),
        ),
        { ingestionClock: () => new Date(nextPushInstant) },
      );
      expect(pushed, fixture.label).toMatchObject({
        kind: "envelope",
        exitCode: 0,
      });
      expect(readPragmaUserVersion(storePath), fixture.label).toBe(
        expectedStoreFormatVersion,
      );

      const receipts = readSqlReceipts(storePath);
      expect(receipts, fixture.label).toHaveLength(
        fixture.expectedPreUpgradeReceipts + 1,
      );

      for (const receipt of receipts.slice(
        0,
        fixture.expectedPreUpgradeReceipts,
      )) {
        const expectedBackfill =
          revisionArrivals.get(receipt.operation_id) ?? null;
        expect(
          receipt.arrived_at,
          `${fixture.label} seq ${String(receipt.sequence)}`,
        ).toBe(expectedBackfill);
      }

      const newestReceipt = receipts.at(-1);
      expect(newestReceipt?.arrived_at, fixture.label).toBe(nextPushInstant);
    }
  });

  test(
    "upgraded format 3 fixture backfills receipt 1 from revisions, leaves receipt 2 NULL, and item-store summary prints not recorded",
    async () => {
      const settle = settleWiki();
      const { stateHome, wiki } = settle;
      const storePath = copyFixtureStore(formatThreeFixturePath, stateHome);
      const revisionArrivals = readSqlRevisionArrivalByOperation(storePath);

      const upgradingPut = await inProcessDriver(createObsidianNoteSurface).put(
        settle,
        commandKey,
      );
      expect(upgradingPut.exitCode, String(upgradingPut.message)).toBe(0);
      expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);

      const receipts = readSqlReceipts(storePath);
      expect(receipts).toHaveLength(2);
      const firstReceipt = receipts[0];
      const secondReceipt = receipts[1];
      expect(firstReceipt).toBeDefined();
      expect(secondReceipt).toBeDefined();
      if (firstReceipt === undefined || secondReceipt === undefined) return;

      const expectedFirstArrival = revisionArrivals.get(
        firstReceipt.operation_id,
      );
      expect(expectedFirstArrival).toBeDefined();
      expect(firstReceipt.arrived_at).toBe(expectedFirstArrival ?? null);
      expect(secondReceipt.added).toBe(0);
      expect(secondReceipt.revised).toBe(0);
      expect(secondReceipt.unchanged).toBe(2);
      expect(secondReceipt.arrived_at).toBeNull();

      const summary = await runFixtureInProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(summary.kind).toBe("envelope");
      if (summary.kind !== "envelope") return;
      const summaryData = readSummaryData(summary.envelope.result.data);
      expect(summaryData.formatVersion).toBe(expectedStoreFormatVersion);
      expect(summaryData.latestPush).toEqual({
        kind: "recorded",
        arrivedAt: null,
        added: 0,
        revised: 0,
        unchanged: 2,
      });

      const plainRun = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stdout).toContain(
        "Latest push: not recorded (0 added, 0 revised, 2 unchanged)",
      );
    },
    testTimeoutForCommands(2),
  );

  test("format 4 store missing receipts.arrived_at is refused by layout check", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("fmt4-layout-seed")])),
      { ingestionClock: () => new Date("2026-12-06T09:00:00Z") },
    );
    expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });
    const storePath = storePathIn(stateHome);
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);

    dropReceiptArrivedAtColumn(storePath);

    const database = new Database(storePath, { readonly: true });
    try {
      expect(missingStoreLayoutProblem(database, 4)).toContain(
        'missing required column "arrived_at"',
      );
    } finally {
      database.close();
    }

    const refused = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("fmt4-layout-refused")])),
      { ingestionClock: () => new Date("2026-12-06T09:05:00Z") },
    );
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    expect(refused.exitCode, refused.envelope.message).toBe(3);
    expect(refused.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(refused.envelope.message).toContain(
      'missing required column "arrived_at"',
    );
    expect(refused.envelope.message).toContain("Repair:");
  });
});
