import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  expectedStoreFormatVersion,
  writeEmptyItemStore,
} from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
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
const secondPartyKey = `pk1_${"d".repeat(64)}`;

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
      expect(first.kind === "envelope" && first.exitCode === 0).toBe(true);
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
      expect(mixedPlain.exitCode).toBe(0);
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

      const onlyRetractions = chatBatch([], {
        retractions: [{ id: "never-held-only", record: "person_ada_example" }],
      });
      const plain = runFixtureProcess(
        stateHome,
        pushArguments(wiki, onlyRetractions),
      );
      expect(plain.exitCode).toBe(0);
      expect(plain.stdout).toContain("1 retracted");
      expect(plain.stdout).toContain(
        "Stored the batch: 0 added, 0 revised, 0 unchanged, 1 retracted.",
      );
      expect(readMetaValue(storePath, "highest_arrival")).toBe("1");
    },
    testTimeoutForCommands(2),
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
    expect(first.kind === "envelope" && first.exitCode === 0).toBe(true);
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
    expect(resend.kind === "envelope" && resend.exitCode === 0).toBe(true);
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
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);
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
});

describe("spec G check 3: no resurrection", () => {
  test("overlapping re-send of original batch leaves retracted item ineligible in readItemStore", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const original = chatBatch([chatItem("m-1")]);

    const first = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, original),
    );
    expect(first.kind === "envelope" && first.exitCode === 0).toBe(true);

    const retract = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [{ id: "m-1", record: "person_ada_example" }],
        }),
      ),
    );
    expect(retract.kind === "envelope" && retract.exitCode === 0).toBe(true);

    const overlapping = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, original),
    );
    expect(overlapping.kind === "envelope" && overlapping.exitCode === 0).toBe(
      true,
    );

    const stored = storedIn(stateHome);
    const item = stored.items.find((entry) => entry.id === "m-1");
    expect(
      item !== undefined ? Reflect.get(item, "eligibility") : undefined,
    ).toBe("retracted");
  });

  test("revised item re-send still leaves retracted item ineligible in readItemStore", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("m-rev", { channel: "direct" })]),
      ),
    );
    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [{ id: "m-rev", record: "person_ada_example" }],
        }),
      ),
    );
    const revised = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("m-rev", { channel: "group" })])),
    );
    expect(revised.kind === "envelope" && revised.exitCode === 0).toBe(true);

    const stored = storedIn(stateHome);
    const item = stored.items.find((entry) => entry.id === "m-rev");
    expect(item?.revisionCount).toBe(2);
    expect(
      item !== undefined ? Reflect.get(item, "eligibility") : undefined,
    ).toBe("retracted");
  });

  test("pre-item retraction leaves later-arriving item ineligible in readItemStore", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          retractions: [{ id: "pre-1", record: "person_ada_example" }],
        }),
      ),
    );
    const delayed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("pre-1")])),
    );
    expect(delayed.kind === "envelope" && delayed.exitCode === 0).toBe(true);

    const stored = storedIn(stateHome);
    const item = stored.items.find((entry) => entry.id === "pre-1");
    expect(
      item !== undefined ? Reflect.get(item, "eligibility") : undefined,
    ).toBe("retracted");
  });

  test("retracting a held item or previously retracted never-held ID with a different record or party is refused with DOMAIN_INGESTION_BATCH_REFUSED (retraction-subject at retractions.N) and writes nothing", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada.md": personNote("person_ada_example", "Ada"),
        "wiki/people/ben.md": personNote("person_ben_example", "Ben"),
      },
    });
    const storePath = storePathIn(stateHome, firstStoreId);

    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("held-ada", { record: "person_ada_example" })], {
          records: ["person_ada_example"],
          parties: [samplePartyKey],
          retractions: [{ id: "never-held-party", party: samplePartyKey }],
        }),
      ),
    );
    const before = storedIn(stateHome);

    const wrongHeld = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [chatItem("should-not-write", { record: "person_ben_example" })],
          {
            records: ["person_ben_example"],
            retractions: [{ id: "held-ada", record: "person_ben_example" }],
          },
        ),
      ),
    );
    expect(wrongHeld.kind).toBe("envelope");
    if (wrongHeld.kind === "envelope") {
      expect(wrongHeld.exitCode).toBe(3);
      expect(wrongHeld.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_BATCH_REFUSED",
      );
      expect(wrongHeld.envelope.result.transactionState).toBe("unchanged");
      expect(wrongHeld.envelope.result.data).toMatchObject({
        findings: [
          {
            position: "retractions.0",
            kind: "retraction-subject",
            id: "held-ada",
          },
        ],
      });
    }

    const wrongNeverHeld = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([], {
          records: ["person_ada_example"],
          parties: [secondPartyKey],
          retractions: [{ id: "never-held-party", party: secondPartyKey }],
        }),
      ),
    );
    expect(wrongNeverHeld.kind).toBe("envelope");
    if (wrongNeverHeld.kind === "envelope") {
      expect(wrongNeverHeld.exitCode).toBe(3);
      expect(wrongNeverHeld.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_BATCH_REFUSED",
      );
      expect(wrongNeverHeld.envelope.result.transactionState).toBe("unchanged");
      expect(wrongNeverHeld.envelope.result.data).toMatchObject({
        findings: [
          {
            position: "retractions.0",
            kind: "retraction-subject",
            id: "never-held-party",
          },
        ],
      });
    }

    const after = storedIn(stateHome);
    expect(after.revisions).toEqual(before.revisions);
    expect(after.receiptCount).toBe(before.receiptCount);
    expect(readMetaValue(storePath, "highest_arrival")).toBe(
      String(before.readThrough),
    );

    const report = await runFixtureInProcess(stateHome, ["state", "report"]);
    expect(report.kind).toBe("envelope");
    if (report.kind === "envelope") {
      expect(report.envelope.result.data).toMatchObject({ unfinished: [] });
    }
  });

  test("fresh item ID is eligible and negative control un-retracted item in the same batch remains eligible", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();

    await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("kept-1"), chatItem("gone-1")])),
    );
    await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("fresh-2")], {
          retractions: [{ id: "gone-1", record: "person_ada_example" }],
        }),
      ),
    );

    const stored = storedIn(stateHome);
    const byId = new Map(
      stored.items.map((item) => [item.id, Reflect.get(item, "eligibility")]),
    );
    expect(byId.get("gone-1")).toBe("retracted");
    expect(byId.get("kept-1")).toBe("eligible");
    expect(byId.get("fresh-2")).toBe("eligible");
  });
});
