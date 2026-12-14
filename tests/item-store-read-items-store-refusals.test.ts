import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readStoredItems } from "agent-wiki-core/ingestion";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  firstErasureRequestId,
  pushBatchOk,
} from "./support/ingestion-erasure.ts";
import {
  setStoreEpochForTest,
  writeEmptyItemStore,
  writeNewerFormatStore,
  writeWrongIdentityStore,
} from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  pushArguments,
  runCrashFixtureProcess,
  secondStoreId,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";

describe("S5: readStoredItems store-condition refusals", () => {
  test("refuses interrupted-write from a real killed push without removing the rollback journal", () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const crashed = runCrashFixtureProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("killed-read-target")])),
      "pages-written-before-commit",
    );
    expect(crashed.killed).toBe(true);
    const journalPath = `${storePathIn(stateHome)}-journal`;
    expect(existsSync(journalPath)).toBe(true);

    const outcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: stateHome },
    });
    expect(outcome.kind).toBe("refused");
    if (outcome.kind !== "refused") return;
    expect(outcome.reason).toBe("interrupted-write");
    expect(outcome.message).toContain("Repair:");
    expect(existsSync(journalPath)).toBe(true);
  });

  test("refuses erasure-pending (without leaking pendingRequestId), below-floor, newer-format, identity, not-writable, and corrupt store conditions", async () => {
    const erasureHome = newStateHome();
    const wiki = ingestionWiki();
    mkdirSync(storeFolderIn(erasureHome), { recursive: true });
    const erasurePath = storePathIn(erasureHome, firstStoreId);
    writeEmptyItemStore(erasurePath, firstStoreId, 9);
    const erasureDb = new Database(erasurePath, {
      create: false,
      readwrite: true,
    });
    try {
      erasureDb
        .query(
          "INSERT INTO erasure_runs (request_id, first_operation_id, operation_ids, store_format_version, store_epoch, phase) VALUES (?, 'op-1', '[\"op-1\"]', 9, 0, 'prepared')",
        )
        .run(firstErasureRequestId);
    } finally {
      erasureDb.close();
    }
    const erasureOutcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: erasureHome },
    });
    expect(erasureOutcome.kind).toBe("refused");
    if (erasureOutcome.kind === "refused") {
      expect(erasureOutcome.reason).toBe("erasure-pending");
      expect(erasureOutcome.message).toContain("Repair:");
      expect(Object.keys(erasureOutcome).toSorted()).toEqual([
        "kind",
        "message",
        "reason",
      ]);
    }

    const belowFloorHome = newStateHome();
    mkdirSync(storeFolderIn(belowFloorHome), { recursive: true });
    const belowFloorPath = storePathIn(belowFloorHome, firstStoreId);
    writeEmptyItemStore(belowFloorPath, firstStoreId, 9);
    setStoreEpochForTest(belowFloorPath, 2);
    const floorDb = new Database(belowFloorPath, {
      create: false,
      readwrite: true,
    });
    try {
      floorDb
        .query("UPDATE meta SET value = '1' WHERE key = 'store_epoch'")
        .run();
    } finally {
      floorDb.close();
    }
    const belowFloorOutcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: belowFloorHome },
    });
    expect(belowFloorOutcome).toMatchObject({
      kind: "refused",
      reason: "below-floor",
    });
    if (belowFloorOutcome.kind === "refused") {
      expect(belowFloorOutcome.message).toContain("Repair:");
    }

    const newerHome = newStateHome();
    mkdirSync(storeFolderIn(newerHome), { recursive: true });
    writeNewerFormatStore(storePathIn(newerHome, firstStoreId));
    const newerOutcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: newerHome },
    });
    expect(newerOutcome).toMatchObject({
      kind: "refused",
      reason: "newer-format",
    });
    if (newerOutcome.kind === "refused") {
      expect(newerOutcome.message).toContain("Repair:");
    }

    const identityHome = newStateHome();
    mkdirSync(storeFolderIn(identityHome), { recursive: true });
    writeWrongIdentityStore(
      storePathIn(identityHome, firstStoreId),
      secondStoreId,
    );
    const identityOutcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: identityHome },
    });
    expect(identityOutcome).toMatchObject({
      kind: "refused",
      reason: "identity",
    });
    if (identityOutcome.kind === "refused") {
      expect(identityOutcome.message).toContain("Repair:");
    }

    const notWritableHome = newStateHome();
    mkdirSync(join(notWritableHome, "fixture-wiki"), { recursive: true });
    writeFileSync(storeFolderIn(notWritableHome), "not-a-directory");
    const notWritableOutcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: notWritableHome },
    });
    expect(notWritableOutcome).toMatchObject({
      kind: "refused",
      reason: "not-writable",
    });
    if (notWritableOutcome.kind === "refused") {
      expect(notWritableOutcome.message).toContain("Repair:");
    }

    const corruptBytesHome = newStateHome();
    mkdirSync(storeFolderIn(corruptBytesHome), { recursive: true });
    writeFileSync(storePathIn(corruptBytesHome, firstStoreId), "not-sqlite");
    const corruptBytesOutcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: corruptBytesHome },
    });
    expect(corruptBytesOutcome).toMatchObject({
      kind: "refused",
      reason: "corrupt",
    });
    if (corruptBytesOutcome.kind === "refused") {
      expect(corruptBytesOutcome.message).toContain("Repair:");
    }

    const corruptRowHome = newStateHome();
    await pushBatchOk(
      corruptRowHome,
      wiki,
      chatBatch([chatItem("corrupt-row-1")]),
    );
    const corruptRowDb = new Database(
      storePathIn(corruptRowHome, firstStoreId),
      { create: false, readwrite: true },
    );
    try {
      corruptRowDb.run("PRAGMA ignore_check_constraints = ON");
      corruptRowDb.run(
        "UPDATE revisions SET occurred = '2026-11-02T09:00:00Z', occurred_ms = NULL WHERE id = 'corrupt-row-1'",
      );
      corruptRowDb.run("PRAGMA ignore_check_constraints = OFF");
    } finally {
      corruptRowDb.close();
    }
    const corruptRowOutcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: corruptRowHome },
    });
    expect(corruptRowOutcome.kind).toBe("refused");
    if (corruptRowOutcome.kind === "refused") {
      expect(corruptRowOutcome.reason).toBe("corrupt");
      expect(corruptRowOutcome.message).toContain("Repair:");
    }
  });
});
