import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseErasureRequestId } from "../src/ingestion/erasure/rules.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { parseLocalDay } from "../src/shared/local-day/rules.ts";
import type { LocalDay } from "../src/shared/local-day/rules.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  eraseRecordOk,
  firstErasureRequestId,
  pushBatchOk,
} from "./support/ingestion-erasure.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  pushArguments,
  readPragmaUserVersion,
  runFixtureInProcess,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { root } from "./support/wiki.ts";

const formatSevenFixtureFile = join(
  root,
  "tests/fixtures/ingestion/format-seven-store",
  `${firstStoreId}.sqlite`,
);
const formatEightFixtureFile = join(
  root,
  "tests/fixtures/ingestion/reopen-format-store",
  `${firstStoreId}.sqlite`,
);

function mustLocalDay(value: string): LocalDay {
  const parsed = parseLocalDay(value);
  if (parsed === null) throw new Error(`Invalid local day: ${value}`);
  return parsed;
}

function sqliteErrorCode(run: () => void): string | null {
  try {
    run();
    return null;
  } catch (error) {
    const code: unknown = Reflect.get(Object(error), "code");
    return typeof code === "string" ? code : String(error);
  }
}

function copyFixtureStore(stateHome: string, fixtureFile: string): string {
  mkdirSync(storeFolderIn(stateHome), { recursive: true });
  const storePath = storePathIn(stateHome, firstStoreId);
  copyFileSync(fixtureFile, storePath);
  return storePath;
}

describe("S2: Store Format Version 9 upgrades, rollback, and CHECK constraints", () => {
  test("committed format-seven-store reads read-only unchanged and re-pushing existing item upgrades to 9 with unchanged=1 revised=0", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFixtureStore(stateHome, formatSevenFixtureFile);
    const bytesBefore = readFileSync(storePath);

    const before = readItemStore(storeSelectionIn(stateHome, firstStoreId), {
      readOnly: true,
    });
    expect(before.kind).toBe("ok");
    if (before.kind !== "ok") return;
    expect(before.value.formatVersion).toBe(7);
    expect(readFileSync(storePath)).toEqual(bytesBefore);

    const repushed = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [chatItem("format-6-msg-1", { occurred: "2026-11-02T09:00:00Z" })],
          {
            window: {
              from: "2026-11-01T00:00:00Z",
              through: "2026-11-08T00:00:00Z",
            },
          },
        ),
      ),
    );
    expect(repushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (repushed.kind !== "envelope") return;
    const data = readObject(repushed.envelope.result.data, "data", (r) => r);
    expect({
      unchanged: data["unchanged"],
      added: data["added"],
      revised: data["revised"],
    }).toEqual({ unchanged: 1, added: 0, revised: 0 });
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
  });

  test("committed format-eight-store reads read-only unchanged, upgrades to 9 on push keeping v5/v7 rows, and supports format-8 prepare -> format-9 resume erasure", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFixtureStore(stateHome, formatEightFixtureFile);
    const bytesBefore = readFileSync(storePath);

    const before = readItemStore(storeSelectionIn(stateHome, firstStoreId), {
      readOnly: true,
    });
    expect(before.kind).toBe("ok");
    if (before.kind !== "ok") return;
    expect(before.value.formatVersion).toBe(8);
    expect(before.value.items.length).toBe(3);
    expect(readFileSync(storePath)).toEqual(bytesBefore);

    await pushBatchOk(stateHome, wiki, chatBatch([chatItem("format-9-new-1")]));
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
    const after = storedIn(stateHome);
    expect(after.items.length).toBe(4);
    const consented = after.items.find((i) => i.id === "format-8-consented-1");
    expect(consented?.consent).toEqual({
      kind: "recorded",
      value: {
        from: "all-participants",
        recorded: mustLocalDay("2026-11-03"),
        reference: "consent-ref-f8",
      },
    });

    const eraseStateHome = newStateHome();
    const erasePath = copyFixtureStore(eraseStateHome, formatEightFixtureFile);
    const selection = storeSelectionIn(eraseStateHome, firstStoreId);
    const db = new Database(erasePath, { create: false, readwrite: true });
    try {
      db.run("BEGIN IMMEDIATE");
      db.query("UPDATE meta SET value = '1' WHERE key = 'store_epoch'").run();
      db.query(
        "INSERT INTO erasure_runs (request_id, first_operation_id, operation_ids, store_format_version, store_epoch, phase) VALUES (?, 'op-f8-prep', '[\"op-f8-prep\"]', 8, 1, 'prepared')",
      ).run(firstErasureRequestId);
      db.query(
        'INSERT INTO erasure_plan (request_id, record, party_keys, item_keys) VALUES (?, \'person_ada_example\', \'{"erasedItemParties":[]}\', \'{"items":[["chat","format-8-msg-1"],["chat","format-8-consented-1"]],"retractions":[["chat","format-8-retracted-1"]]}\')',
      ).run(firstErasureRequestId);
      db.run("COMMIT");
    } finally {
      db.close();
    }
    expect(readPragmaUserVersion(erasePath)).toBe(8);

    const parsedRequestId = parseErasureRequestId(firstErasureRequestId);
    if (parsedRequestId === null) {
      throw new Error("Expected valid ErasureRequestId.");
    }
    const resumed = runItemStoreErasure({
      selection,
      operationId: "op-f9-resume",
      mode: { kind: "resume-erase", requestId: parsedRequestId },
    });
    expect(resumed).toMatchObject({ kind: "ok", storeEpoch: 1 });
    expect(readPragmaUserVersion(erasePath)).toBe(expectedStoreFormatVersion);
    const postErase = storedIn(eraseStateHome);
    expect(postErase.items.map((item) => item.id)).toEqual([
      "format-8-party-1",
    ]);
  });

  test("erasure prepare and completion on format-seven-store upgrades to Format 9 and removes targeted record rows", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFixtureStore(stateHome, formatSevenFixtureFile);
    expect(readPragmaUserVersion(storePath)).toBe(7);

    await eraseRecordOk(
      stateHome,
      wiki,
      firstErasureRequestId,
      "person_ada_example",
    );

    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
    const after = storedIn(stateHome);
    expect(after.formatVersion).toBe(expectedStoreFormatVersion);
    expect(Number(after.storeEpoch)).toBe(1);
    expect(after.revisions).toEqual([]);
    expect(after.retractions).toEqual([]);
    expect(after.items).toEqual([]);
  });

  test("erasure prepare and completion on format-eight-store upgrades to Format 9 and removes targeted record rows while keeping unrelated party row", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFixtureStore(stateHome, formatEightFixtureFile);
    expect(readPragmaUserVersion(storePath)).toBe(8);

    await eraseRecordOk(
      stateHome,
      wiki,
      firstErasureRequestId,
      "person_ada_example",
    );

    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
    const after = storedIn(stateHome);
    expect(after.formatVersion).toBe(expectedStoreFormatVersion);
    expect(Number(after.storeEpoch)).toBe(1);
    expect(after.retractions).toEqual([]);
    expect(after.items.map((item) => item.id)).toEqual(["format-8-party-1"]);
  });

  test("mid-step-9 failure rolls back atomically leaving Format 8 intact and zero revisions_v9 table via direct bun:sqlite read", async () => {
    const rollbackHome = newStateHome();
    const wiki = ingestionWiki();
    const rollbackPath = copyFixtureStore(rollbackHome, formatEightFixtureFile);
    const dbCheck = new Database(rollbackPath, {
      create: false,
      readwrite: true,
    });
    try {
      dbCheck.run("PRAGMA ignore_check_constraints = ON");
      dbCheck.run(
        "UPDATE revisions SET consent_from = 'broken-for-v9' WHERE id = 'format-8-msg-1'",
      );
      dbCheck.run("PRAGMA ignore_check_constraints = OFF");
    } finally {
      dbCheck.close();
    }
    const failedMidStep = await runFixtureInProcess(
      rollbackHome,
      pushArguments(wiki, chatBatch([chatItem("rollback-mid-step")])),
    );
    expect(failedMidStep).toMatchObject({ kind: "envelope", exitCode: 3 });
    if (failedMidStep.kind === "envelope") {
      expect(failedMidStep.envelope.message).toContain(
        "SQLITE_CONSTRAINT_CHECK",
      );
    }

    const verifyDb = new Database(rollbackPath, { readonly: true });
    try {
      const version = verifyDb
        .query<{ user_version: number }, []>("PRAGMA user_version")
        .get();
      const v9Table = verifyDb
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'revisions_v9'",
        )
        .get();
      const rowCount = verifyDb
        .query<{ c: number }, []>("SELECT COUNT(*) AS c FROM revisions")
        .get();
      expect(version?.user_version).toBe(8);
      expect(v9Table).toBeNull();
      expect(rowCount?.c).toBe(3);
    } finally {
      verifyDb.close();
    }
  });

  test("Format 9 SQLite CHECK constraints reject invalid event-time, created_at, due, and completion combinations", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    await pushBatchOk(stateHome, wiki, chatBatch([chatItem("seed-check-9")]));
    const storePath = storePathIn(stateHome, firstStoreId);

    const invalidSql: readonly [string, string][] = [
      [
        "undated party row",
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, arrived_at, operation_id) VALUES (10, 'chat', 'bad-1', 'fp', 'interaction', NULL, 'pk1_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'chat:bad-1', NULL, NULL, '2026-11-08T10:00:00Z', 'op')",
      ],
      [
        "occurred without occurred_ms",
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, arrived_at, operation_id) VALUES (11, 'chat', 'bad-2', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad-2', '2026-11-02T09:00:00Z', NULL, '2026-11-08T10:00:00Z', 'op')",
      ],
      [
        "created_at without created_at_ms",
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, created_at, created_at_ms, arrived_at, operation_id) VALUES (12, 'chat', 'bad-3', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad-3', NULL, NULL, '2026-11-02T09:00:00Z', NULL, '2026-11-08T10:00:00Z', 'op')",
      ],
      [
        "both due_day and due_at",
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, due_day, due_at, due_at_ms, arrived_at, operation_id) VALUES (13, 'chat', 'bad-4', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad-4', NULL, NULL, '2026-11-02', '2026-11-02T09:00:00Z', 1793610000000, '2026-11-08T10:00:00Z', 'op')",
      ],
      [
        "due_at without due_at_ms",
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, due_at, due_at_ms, arrived_at, operation_id) VALUES (14, 'chat', 'bad-5', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad-5', NULL, NULL, '2026-11-02T09:00:00Z', NULL, '2026-11-08T10:00:00Z', 'op')",
      ],
      [
        "invalid completion_kind",
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, completion_kind, arrived_at, operation_id) VALUES (15, 'chat', 'bad-6', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad-6', NULL, NULL, 'done', '2026-11-08T10:00:00Z', 'op')",
      ],
      [
        "completion_at on open item",
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, completion_kind, completion_at, completion_at_ms, arrived_at, operation_id) VALUES (16, 'chat', 'bad-7', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad-7', NULL, NULL, 'open', '2026-11-02T09:00:00Z', 1793610000000, '2026-11-08T10:00:00Z', 'op')",
      ],
      [
        "completion_at without completion_at_ms",
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, completion_kind, completion_at, completion_at_ms, arrived_at, operation_id) VALUES (17, 'chat', 'bad-8', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad-8', NULL, NULL, 'completed', '2026-11-02T09:00:00Z', NULL, '2026-11-08T10:00:00Z', 'op')",
      ],
    ];

    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      for (const [, sql] of invalidSql) {
        expect(() => {
          db.run(sql);
        }).toThrow(/CHECK constraint failed/i);
      }
    } finally {
      db.close();
    }
  });

  test("Format 9 CHECK constraint rejects completion_at when completion_kind is NULL while allowing completed with NULL completion_at", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    await pushBatchOk(stateHome, wiki, chatBatch([chatItem("seed-comp-9")]));
    const storePath = storePathIn(stateHome, firstStoreId);

    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      const rejectedCode = sqliteErrorCode(() => {
        db.run(
          "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, completion_kind, completion_at, completion_at_ms, arrived_at, operation_id) VALUES (20, 'chat', 'bad-null-comp', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:bad-null-comp', NULL, NULL, NULL, '2026-11-04T10:00:00Z', 1793786400000, '2026-11-08T10:00:00Z', 'op')",
        );
      });
      expect(rejectedCode).toBe("SQLITE_CONSTRAINT_CHECK");

      const allowedCode = sqliteErrorCode(() => {
        db.run(
          "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, completion_kind, completion_at, completion_at_ms, arrived_at, operation_id) VALUES (21, 'chat', 'ok-completed-null-at', 'fp', 'interaction', 'person_ada_example', NULL, 'chat:ok-completed-null-at', NULL, NULL, 'completed', NULL, NULL, '2026-11-08T10:00:00Z', 'op')",
        );
      });
      expect(allowedCode).toBeNull();
    } finally {
      db.close();
    }
  });
});
