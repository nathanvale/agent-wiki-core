import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  expectedStoreFormatVersion,
  writeEmptyItemStore,
} from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  pushArguments,
  readPragmaUserVersion,
  runFixtureInProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const samplePartyKey = `pk1_${"c".repeat(64)}`;

function readMetaValue(storePath: string, key: string): string | null {
  const db = new Database(storePath, { readonly: true });
  try {
    return (
      db
        .query<{ value: string }, [string]>(
          "SELECT value FROM meta WHERE key = ?",
        )
        .get(key)?.value ?? null
    );
  } finally {
    db.close();
  }
}

function readTableNames(storePath: string): readonly string[] {
  const db = new Database(storePath, { readonly: true });
  try {
    return db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
  } finally {
    db.close();
  }
}

function readSqlRetractions(storePath: string) {
  const db = new Database(storePath, { readonly: true });
  try {
    return db
      .query<
        {
          source: string;
          id: string;
          record: string | null;
          party: string | null;
          arrival: number;
          operation_id: string;
        },
        []
      >(
        "SELECT source, id, record, party, arrival, operation_id FROM retractions ORDER BY arrival",
      )
      .all();
  } finally {
    db.close();
  }
}

function readSqlReceipts(storePath: string) {
  const db = new Database(storePath, { readonly: true });
  try {
    return db
      .query<
        {
          sequence: number;
          added: number | null;
          revised: number | null;
          unchanged: number | null;
          retracted: number | null;
          retractions_unchanged: number | null;
          highest_arrival: number;
          store_epoch: number;
        },
        []
      >(
        "SELECT sequence, added, revised, unchanged, retracted, retractions_unchanged, highest_arrival, store_epoch FROM receipts ORDER BY sequence",
      )
      .all();
  } finally {
    db.close();
  }
}

describe("spec G check 2: retraction storage", () => {
  test(
    "commits items, retractions (held and never-held), coverage, and one receipt atomically with monotonic readThrough, storeEpoch, and plain output",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const storePath = storePathIn(stateHome, firstStoreId);

      const first = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, chatBatch([chatItem("held-1")])),
      );
      expect(first).toMatchObject({ kind: "envelope", exitCode: 0 });
      if (first.kind === "envelope") {
        expect(first.envelope.result.data).toMatchObject({
          added: 1,
          revised: 0,
          unchanged: 0,
          retracted: 0,
          retractionsUnchanged: 0,
          storeEpoch: 0,
          readThrough: 1,
        });
      }

      const mixedBatch = chatBatch([chatItem("added-2")], {
        records: ["person_ada_example"],
        parties: [samplePartyKey],
        retractions: [
          { id: "held-1", record: "person_ada_example" },
          { id: "never-held-1", party: samplePartyKey },
        ],
      });
      const mixedPlain = runFixtureProcess(
        stateHome,
        pushArguments(wiki, mixedBatch),
      );
      expect(mixedPlain.exitCode, mixedPlain.stderr).toBe(0);
      expect(mixedPlain.stdout).toContain("2 retracted");
      expect(mixedPlain.stdout).toContain(
        "Stored the batch: 1 added, 0 revised, 0 unchanged, 2 retracted.",
      );

      expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
      expect(readMetaValue(storePath, "store_epoch")).toBe("0");
      expect(readMetaValue(storePath, "highest_arrival")).toBe("4");
      const tableNames = readTableNames(storePath);
      for (const expectedTable of [
        "erasure_plan",
        "erasure_runs",
        "receipts",
        "retractions",
      ]) {
        expect(tableNames).toContain(expectedTable);
      }

      const sqlRetractions = readSqlRetractions(storePath);
      expect(sqlRetractions).toHaveLength(2);
      expect(sqlRetractions.map((row) => [row.id, row.arrival])).toEqual([
        ["held-1", 3],
        ["never-held-1", 4],
      ]);

      const sqlReceipts = readSqlReceipts(storePath);
      expect(sqlReceipts).toHaveLength(2);
      expect(sqlReceipts[1]).toMatchObject({
        sequence: 2,
        added: 1,
        revised: 0,
        unchanged: 0,
        retracted: 2,
        retractions_unchanged: 0,
        highest_arrival: 4,
        store_epoch: 0,
      });

      const stored = storedIn(stateHome);
      expect(stored.readThrough).toBe(4);
      expect(stored.receiptCount).toBe(2);
    },
    testTimeoutForCommands(2),
  );

  test(
    "retractions-only push prints <N> retracted in plain output and advances readThrough once per first retraction",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const storePath = storePathIn(stateHome, firstStoreId);

      const seedCoverage = runFixtureProcess(
        stateHome,
        pushArguments(wiki, chatBatch([])),
      );
      expect(seedCoverage.exitCode, seedCoverage.stderr).toBe(0);

      const onlyRetractions = chatBatch([], {
        retractions: [{ id: "never-held-only", record: "person_ada_example" }],
      });
      const plain = runFixtureProcess(
        stateHome,
        pushArguments(wiki, onlyRetractions),
      );
      expect(plain.exitCode, plain.stderr).toBe(0);
      expect(plain.stdout).toContain("1 retracted");
      expect(plain.stdout).toContain(
        "Stored the batch: 0 added, 0 revised, 0 unchanged, 1 retracted.",
      );
      expect(readMetaValue(storePath, "highest_arrival")).toBe("1");
    },
    testTimeoutForCommands(3),
  );

  test("identical re-send adds only a receipt (ReSendAddsNoRevision), reports retracted: 0 and retractionsUnchanged: N, and does not increment meta.highest_arrival", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = storePathIn(stateHome, firstStoreId);

    const batch = chatBatch([chatItem("m-1")], {
      retractions: [
        { id: "r-1", record: "person_ada_example" },
        { id: "r-2", record: "person_ada_example" },
      ],
    });
    const first = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batch),
    );
    expect(first).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (first.kind === "envelope") {
      expect(first.envelope.result.data).toMatchObject({
        added: 1,
        revised: 0,
        unchanged: 0,
        retracted: 2,
        retractionsUnchanged: 0,
        storeEpoch: 0,
        readThrough: 3,
      });
    }

    const resend = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batch),
    );
    expect(resend).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (resend.kind === "envelope") {
      expect(resend.envelope.result.data).toMatchObject({
        added: 0,
        revised: 0,
        unchanged: 1,
        retracted: 0,
        retractionsUnchanged: 2,
        storeEpoch: 0,
        readThrough: 3,
      });
      expect(resend.envelope.message).toContain("Nothing new:");
    }

    expect(readMetaValue(storePath, "highest_arrival")).toBe("3");
    expect(readSqlRetractions(storePath)).toHaveLength(2);
    expect(readSqlReceipts(storePath)).toHaveLength(2);
    expect(readSqlReceipts(storePath)[1]).toMatchObject({
      retracted: 0,
      retractions_unchanged: 2,
      highest_arrival: 3,
    });
  });

  test("negative control: format 5 store upgrades cleanly to format 6 on first push preserving existing items, receipts, and highest_arrival", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = storePathIn(stateHome, firstStoreId);

    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    writeEmptyItemStore(storePath, firstStoreId, 5);
    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      db.query(
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) VALUES (7, 'chat', 'legacy-1', 'fp-legacy', 'interaction', 'person_ada_example', NULL, 'chat:legacy-1', '2026-11-02T09:00:00+11:00', 1793570400000, 'direct', NULL, NULL, NULL, '2026-11-02T10:00:00Z', 'op-legacy')",
      ).run();
      db.query(
        "INSERT INTO receipts (operation_id, sequence, batch_fingerprint, added, revised, unchanged, highest_arrival, arrived_at) VALUES ('op-legacy', 1, 'batch-fp-legacy', 1, 0, 0, 7, '2026-11-02T10:00:00Z')",
      ).run();
    } finally {
      db.close();
    }

    expect(readPragmaUserVersion(storePath)).toBe(5);
    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [{ id: "legacy-1", record: "person_ada_example" }],
        }),
      ),
    );
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (pushed.kind === "envelope") {
      expect(pushed.envelope.result.data).toMatchObject({
        retracted: 1,
        retractionsUnchanged: 0,
        storeEpoch: 0,
        readThrough: 8,
      });
    }

    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
    expect(readMetaValue(storePath, "store_epoch")).toBe("0");
    expect(readMetaValue(storePath, "highest_arrival")).toBe("8");
    const receipts = readSqlReceipts(storePath);
    expect(receipts).toHaveLength(2);
    expect(receipts[0]).toMatchObject({
      sequence: 1,
      added: 1,
      retracted: 0,
      retractions_unchanged: 0,
      highest_arrival: 7,
      store_epoch: 0,
    });
    const stored = storedIn(stateHome);
    expect(stored.items.map((item) => item.id)).toEqual(["legacy-1"]);
  });

  test("initializes a pre-existing zero-byte store file to format 6 when pushing a batch with retractions", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = storePathIn(stateHome, firstStoreId);

    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    writeFileSync(storePath, "");

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [
            { id: "never-held-zero-byte", record: "person_ada_example" },
          ],
        }),
      ),
    );
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (pushed.kind === "envelope") {
      expect(pushed.envelope.result.data).toMatchObject({
        added: 0,
        revised: 0,
        unchanged: 0,
        retracted: 1,
        retractionsUnchanged: 0,
        storeEpoch: 0,
        readThrough: 1,
      });
    }

    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
    expect(readMetaValue(storePath, "store_epoch")).toBe("0");
    expect(readMetaValue(storePath, "highest_arrival")).toBe("1");
    expect(readSqlRetractions(storePath)).toMatchObject([
      {
        source: "chat",
        id: "never-held-zero-byte",
        record: "person_ada_example",
        party: null,
        arrival: 1,
      },
    ]);
  });
});
