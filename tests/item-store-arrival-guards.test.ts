import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { readItemStoreSummary } from "../src/shared/item-store/summary.ts";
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
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";

function setMetaValue(storePath: string, key: string, value: string): void {
  const db = new Database(storePath, { create: false, readwrite: true });
  try {
    db.query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
      key,
      value,
    );
  } finally {
    db.close();
  }
}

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

function readRevisionArrivals(storePath: string): readonly number[] {
  const db = new Database(storePath, { readonly: true });
  try {
    return db
      .query<{ arrival: number }, []>(
        "SELECT arrival FROM revisions ORDER BY arrival",
      )
      .all()
      .map((row) => row.arrival);
  } finally {
    db.close();
  }
}

function seedFormatFiveRevision(
  db: Database,
  arrival: number,
  id: string,
): void {
  db.query(
    "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) VALUES (?, 'chat', ?, ?, 'interaction', 'person_ada_example', NULL, ?, '2026-11-02T09:00:00+11:00', 1793570400000, 'direct', NULL, NULL, NULL, '2026-11-02T10:00:00Z', 'op-legacy')",
  ).run(arrival, id, `fp-${id}`, `chat:${id}`);
}

describe("item-store highest_arrival floor, overflow, and format 6 meta replacement", () => {
  test("refuses readItemStore, readItemStoreSummary, and push as corrupt when meta.highest_arrival is lower than a stored revision arrival", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = storePathIn(stateHome, firstStoreId);
    const selection = storeSelectionIn(stateHome, firstStoreId);

    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("rev-1"), chatItem("rev-2")])),
    );
    expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(readMetaValue(storePath, "highest_arrival")).toBe("2");

    setMetaValue(storePath, "highest_arrival", "1");

    const read = readItemStore(selection);
    expect(read.kind).toBe("refused");
    if (read.kind === "refused") {
      expect(read.reason).toBe("corrupt");
      expect(read.message).toContain("highest_arrival");
    }

    const summary = readItemStoreSummary(selection);
    expect(summary.kind).toBe("refused");
    if (summary.kind === "refused") {
      expect(summary.reason).toBe("corrupt");
      expect(summary.message).toContain("highest_arrival");
    }

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("rev-3")])),
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind === "envelope") {
      expect(pushed.exitCode, pushed.envelope.message).toBe(3);
      expect(pushed.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(pushed.envelope.result.transactionState).toBe("unchanged");
      expect(pushed.envelope.message).toContain("highest_arrival");
      expect(pushed.envelope.message).toContain("Repair:");
    }

    expect(readMetaValue(storePath, "highest_arrival")).toBe("1");
    expect(readRevisionArrivals(storePath)).toEqual([1, 2]);
  });

  test("refuses readItemStore, readItemStoreSummary, and push as corrupt when meta.highest_arrival is lower than a stored retraction arrival", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = storePathIn(stateHome, firstStoreId);
    const selection = storeSelectionIn(stateHome, firstStoreId);

    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("rev-only-1")], {
          retractions: [
            { id: "never-held-ret-2", record: "person_ada_example" },
          ],
        }),
      ),
    );
    expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(readMetaValue(storePath, "highest_arrival")).toBe("2");

    setMetaValue(storePath, "highest_arrival", "1");

    const read = readItemStore(selection);
    expect(read.kind).toBe("refused");
    if (read.kind === "refused") {
      expect(read.reason).toBe("corrupt");
      expect(read.message).toContain("highest_arrival");
    }

    const summary = readItemStoreSummary(selection);
    expect(summary.kind).toBe("refused");
    if (summary.kind === "refused") {
      expect(summary.reason).toBe("corrupt");
      expect(summary.message).toContain("highest_arrival");
    }

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [
            { id: "never-held-ret-3", record: "person_ada_example" },
          ],
        }),
      ),
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind === "envelope") {
      expect(pushed.exitCode, pushed.envelope.message).toBe(3);
      expect(pushed.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(pushed.envelope.result.transactionState).toBe("unchanged");
      expect(pushed.envelope.message).toContain("highest_arrival");
      expect(pushed.envelope.message).toContain("Repair:");
    }

    expect(readMetaValue(storePath, "highest_arrival")).toBe("1");
  });

  test("generated floor class: refuses every meta.highest_arrival below max(revisions, retractions) and accepts values at or above the floor", async () => {
    const cases: readonly {
      readonly revisionCount: number;
      readonly retractionCount: number;
      readonly corruptHighestArrival: number;
      readonly validHigherArrival: number;
    }[] = [
      {
        revisionCount: 1,
        retractionCount: 0,
        corruptHighestArrival: 0,
        validHigherArrival: 1,
      },
      {
        revisionCount: 0,
        retractionCount: 2,
        corruptHighestArrival: 1,
        validHigherArrival: 5,
      },
      {
        revisionCount: 2,
        retractionCount: 2,
        corruptHighestArrival: 3,
        validHigherArrival: 12,
      },
      {
        revisionCount: 3,
        retractionCount: 1,
        corruptHighestArrival: 0,
        validHigherArrival: 4,
      },
    ];

    for (const [index, entry] of cases.entries()) {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const storePath = storePathIn(stateHome, firstStoreId);
      const selection = storeSelectionIn(stateHome, firstStoreId);

      const items = Array.from({ length: entry.revisionCount }, (_, i) =>
        chatItem(`gen-item-${String(index)}-${String(i)}`),
      );
      const retractions = Array.from(
        { length: entry.retractionCount },
        (_, i) => ({
          id: `gen-ret-${String(index)}-${String(i)}`,
          record: "person_ada_example",
        }),
      );

      const seeded = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, chatBatch(items, { retractions })),
      );
      expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });

      setMetaValue(
        storePath,
        "highest_arrival",
        String(entry.corruptHighestArrival),
      );
      const refusedRead = readItemStore(selection);
      expect(refusedRead.kind).toBe("refused");
      if (refusedRead.kind === "refused") {
        expect(refusedRead.reason).toBe("corrupt");
      }

      setMetaValue(
        storePath,
        "highest_arrival",
        String(entry.validHigherArrival),
      );
      const okRead = readItemStore(selection);
      expect(okRead.kind).toBe("ok");
      if (okRead.kind === "ok") {
        expect(okRead.value.readThrough).toBe(entry.validHigherArrival);
      }
    }
  });

  test("refuses push before mutating meta when meta.highest_arrival is already Number.MAX_SAFE_INTEGER and keeps store readable", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = storePathIn(stateHome, firstStoreId);
    const selection = storeSelectionIn(stateHome, firstStoreId);
    const maxSafe = String(Number.MAX_SAFE_INTEGER);

    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("seed-1")])),
    );
    expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });

    setMetaValue(storePath, "highest_arrival", maxSafe);

    const itemPush = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("overflow-item")])),
    );
    expect(itemPush.kind).toBe("envelope");
    if (itemPush.kind === "envelope") {
      expect(itemPush.exitCode, itemPush.envelope.message).toBe(3);
      expect(itemPush.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(itemPush.envelope.result.transactionState).toBe("unchanged");
      expect(itemPush.envelope.message).toContain("highest_arrival");
      expect(itemPush.envelope.message).toContain("safe integer");
      expect(itemPush.envelope.message).toContain("Repair:");
    }
    expect(readMetaValue(storePath, "highest_arrival")).toBe(maxSafe);

    const retractionPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [{ id: "overflow-ret", record: "person_ada_example" }],
        }),
      ),
    );
    expect(retractionPush.kind).toBe("envelope");
    if (retractionPush.kind === "envelope") {
      expect(retractionPush.exitCode, retractionPush.envelope.message).toBe(3);
      expect(retractionPush.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(retractionPush.envelope.result.transactionState).toBe("unchanged");
      expect(retractionPush.envelope.message).toContain("highest_arrival");
    }
    expect(readMetaValue(storePath, "highest_arrival")).toBe(maxSafe);

    const readAfter = readItemStore(selection);
    expect(readAfter.kind).toBe("ok");
    if (readAfter.kind === "ok") {
      expect(readAfter.value.readThrough).toBe(Number.MAX_SAFE_INTEGER);
    }

    const summaryAfter = readItemStoreSummary(selection);
    expect(summaryAfter.kind).toBe("summary");
    if (summaryAfter.kind === "summary") {
      expect(summaryAfter.summary.readThrough).toBe(Number.MAX_SAFE_INTEGER);
    }
  });

  test("positive control: allows advancing meta.highest_arrival from Number.MAX_SAFE_INTEGER - 1 to Number.MAX_SAFE_INTEGER", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = storePathIn(stateHome, firstStoreId);

    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("near-max-seed")])),
    );
    expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });

    setMetaValue(
      storePath,
      "highest_arrival",
      String(Number.MAX_SAFE_INTEGER - 1),
    );

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("hits-max-safe")])),
    );
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (pushed.kind === "envelope") {
      expect(pushed.envelope.result.data).toMatchObject({
        added: 1,
        readThrough: Number.MAX_SAFE_INTEGER,
      });
    }
    expect(readMetaValue(storePath, "highest_arrival")).toBe(
      String(Number.MAX_SAFE_INTEGER),
    );
  });

  test("format 5 to format 6 upgrade replaces stray meta.store_epoch and meta.highest_arrival rows without colliding", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = storePathIn(stateHome, firstStoreId);

    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    writeEmptyItemStore(storePath, firstStoreId, 5);
    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      seedFormatFiveRevision(db, 1, "legacy-1");
      seedFormatFiveRevision(db, 2, "legacy-2");
      seedFormatFiveRevision(db, 3, "legacy-3");
      db.query(
        "INSERT INTO receipts (operation_id, sequence, batch_fingerprint, added, revised, unchanged, highest_arrival, arrived_at) VALUES ('op-legacy', 1, 'batch-fp-legacy', 3, 0, 0, 3, '2026-11-02T10:00:00Z')",
      ).run();
      db.query(
        "INSERT INTO meta (key, value) VALUES ('store_epoch', '99')",
      ).run();
      db.query(
        "INSERT INTO meta (key, value) VALUES ('highest_arrival', '1')",
      ).run();
    } finally {
      db.close();
    }

    expect(readPragmaUserVersion(storePath)).toBe(5);
    expect(readMetaValue(storePath, "store_epoch")).toBe("99");
    expect(readMetaValue(storePath, "highest_arrival")).toBe("1");

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("after-upgrade-4")])),
    );
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    if (pushed.kind === "envelope") {
      expect(pushed.envelope.result.data).toMatchObject({
        added: 1,
        revised: 0,
        unchanged: 0,
        retracted: 0,
        retractionsUnchanged: 0,
        storeEpoch: 0,
        readThrough: 4,
      });
    }

    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
    expect(readMetaValue(storePath, "store_epoch")).toBe("0");
    expect(readMetaValue(storePath, "highest_arrival")).toBe("4");
    expect(readRevisionArrivals(storePath)).toEqual([1, 2, 3, 4]);
  });
});
