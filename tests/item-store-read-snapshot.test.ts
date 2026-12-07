import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { initialStoreEpoch } from "../src/ingestion/batch/retractions/rules.ts";
import {
  openItemStoreForPush,
  readingStore,
  writingStore,
} from "../src/shared/item-store/database.ts";
import {
  firstStoreId,
  newStateHome,
  secondStoreId,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";

function assertExclusiveLockAvailable(storePath: string): void {
  const probe = new Database(storePath, { create: false, readwrite: true });
  try {
    probe.run("PRAGMA busy_timeout = 50");
    probe.run("BEGIN EXCLUSIVE");
    probe.run("ROLLBACK");
  } finally {
    probe.close();
  }
}

function tryConcurrentMetaWrite(storePath: string): "committed" | "busy" {
  const writer = new Database(storePath, { create: false, readwrite: true });
  try {
    writer.run("PRAGMA busy_timeout = 50");
    writer.run("BEGIN IMMEDIATE");
    writer
      .query("INSERT INTO meta (key, value) VALUES (?, ?)")
      .run("concurrent_probe", "written");
    writer.run("COMMIT");
    return "committed";
  } catch (error) {
    if (writer.inTransaction) writer.run("ROLLBACK");
    const code: unknown = Reflect.get(Object(error), "code");
    if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED") return "busy";
    throw error;
  } finally {
    writer.close();
  }
}

describe("readingStore SQLite read snapshot transaction", () => {
  test("readingStore holds one active SQLite read transaction across verification and read and releases it on return and throw", () => {
    const stateHome = newStateHome();
    const selection = storeSelectionIn(stateHome, firstStoreId);
    const initialized = writingStore(selection, () => "initialized");
    expect(initialized).toEqual({ kind: "ok", value: "initialized" });

    const storePath = storePathIn(stateHome, firstStoreId);

    const readOutcome = readingStore(selection, (store) => {
      const concurrentWriteOutcome = tryConcurrentMetaWrite(storePath);
      const row = store
        .query<{ value: string }, [string]>(
          "SELECT value FROM meta WHERE key = ?",
        )
        .get("concurrent_probe");
      return {
        inTransaction: store.inTransaction,
        concurrentWriteOutcome,
        probeValue: row?.value ?? null,
      };
    });

    expect(readOutcome).toEqual({
      kind: "ok",
      value: {
        inTransaction: true,
        concurrentWriteOutcome: "busy",
        probeValue: null,
      },
    });
    assertExclusiveLockAvailable(storePath);

    const thrownOutcome = readingStore(selection, () => {
      throw new Error("injected readingStore failure");
    });
    expect(thrownOutcome.kind).toBe("refused");
    if (thrownOutcome.kind === "refused") {
      expect(thrownOutcome.reason).toBe("store-error");
    }
    assertExclusiveLockAvailable(storePath);
  });

  test("readingStore observes an empty snapshot while a first push holds BEGIN IMMEDIATE and releases its read lock so the push commits", () => {
    const stateHome = newStateHome();
    const selection = storeSelectionIn(stateHome, secondStoreId);
    mkdirSync(storeFolderIn(stateHome), { recursive: true });

    const firstPushWriter = new Database(selection.path, {
      create: true,
      readwrite: true,
    });
    try {
      firstPushWriter.run("PRAGMA busy_timeout = 2000");
      firstPushWriter.run("PRAGMA journal_mode = DELETE");
      firstPushWriter.run("BEGIN IMMEDIATE");
      firstPushWriter.run(
        "CREATE TABLE scratch_probe (id INTEGER PRIMARY KEY)",
      );

      const concurrentRead = readingStore(selection, () => "unexpected");
      expect(concurrentRead).toEqual({
        kind: "missing",
        storeEpoch: initialStoreEpoch,
      });

      firstPushWriter.run("ROLLBACK");
    } finally {
      firstPushWriter.close();
    }

    const opened = openItemStoreForPush(selection);
    expect(opened.kind).toBe("ok");
    if (opened.kind === "ok") {
      const committed = opened.store.commit(() => "ready");
      expect(committed).toEqual({ kind: "ok", value: "ready" });
    }

    const afterCommitRead = readingStore(
      selection,
      (store) => store.inTransaction,
    );
    expect(afterCommitRead).toEqual({ kind: "ok", value: true });
    assertExclusiveLockAvailable(selection.path);
  });
});
