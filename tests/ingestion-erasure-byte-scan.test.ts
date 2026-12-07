import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  commitBlockEntries,
  recordPendingPublication,
} from "../src/shared/item-store/blocks.ts";
import { readPushReceipt } from "../src/shared/item-store/receipts.ts";
import { readItemStoreSummary } from "../src/shared/item-store/summary.ts";
import {
  collectFilesUnder,
  countNeedleOccurrencesInFiles,
  eraseArguments,
  expectZeroRecordLeak,
  firstErasureRequestId,
  makePartyKey,
  secondErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  readSqlReceipts,
  runFixtureInProcess,
  storePathIn,
  storeSelectionIn,
  storedIn,
} from "./support/ingestion-wiki.ts";

describe("spec G check 5: erasure byte scan", () => {
  test("positive control then byte-clean erasure removes all 7 tables, clears receipts, and leaves zero sentinel bytes in DB, journal, and state home", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_sentinel_target";
    const keeperRecord = "person_keeper_example";
    const unsharedParty = makePartyKey("unshared-target-handle");
    const sentinelText = "SENTINEL_OWN_WORDS_9F8E7D6C";
    const sentinelLocator = "reflection:sentinel-locator-alpha-91";
    const sentinelPartyLocator = "chat:sentinel-party-locator-beta-92";
    const sentinelBlockText = "SENTINEL_APPROVED_CHAPTER_TEXT_5A4B3C";
    const sentinelBlockFields = "SENTINEL_PROVENANCE_FIELDS_2D1E0F";
    const sentinelPendingIntent = "SENTINEL_PENDING_PUB_INTENT_8C7B6A";

    const wiki = ingestionWiki({
      notes: {
        "wiki/people/sentinel-target.md": personNote(
          targetRecord,
          "Sentinel Target",
        ),
        "wiki/people/keeper-example.md": personNote(
          keeperRecord,
          "Keeper Example",
        ),
      },
    });
    writeFileSync(
      join(wiki, "people-list.json"),
      JSON.stringify({
        version: 1,
        rows: [{ party: unsharedParty, record: targetRecord }],
      }),
    );

    const pushOne = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-04-10T00:00:00Z",
        },
        records: [targetRecord, keeperRecord],
        items: [
          {
            id: "sentinel-item-1",
            kind: "own-words",
            record: targetRecord,
            locator: sentinelLocator,
            occurred: "2026-04-02T10:00:00Z",
            text: sentinelText,
          },
          {
            id: "keeper-item-1",
            kind: "own-words",
            record: keeperRecord,
            locator: "reflection:keeper-1",
            occurred: "2026-04-03T10:00:00Z",
            text: "Keeper reflection stays.",
          },
        ],
        retractions: [{ id: "never-held-direct-1", record: targetRecord }],
      }),
    );
    expect(pushOne.kind === "envelope" && pushOne.exitCode === 0).toBe(true);

    const pushTwo = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-04-10T00:00:00Z",
        },
        records: [],
        parties: [unsharedParty],
        items: [
          {
            id: "sentinel-party-item-1",
            kind: "interaction",
            party: unsharedParty,
            locator: sentinelPartyLocator,
            occurred: "2026-04-04T10:00:00Z",
            channel: "direct",
          },
        ],
        retractions: [{ id: "never-held-party-1", party: unsharedParty }],
      }),
    );
    expect(pushTwo.kind === "envelope" && pushTwo.exitCode === 0).toBe(true);

    const selection = storeSelectionIn(stateHome, firstStoreId);
    const blockCommit = commitBlockEntries(selection, {
      recordId: targetRecord,
      section: "Relationship",
      operationId: "op-block-sentinel",
      route: "chapter apply",
      writtenAt: "2026-04-05T10:00:00Z",
      puts: [
        {
          blockKey: "2026-04",
          seal: "seal-sentinel-1",
          fields: sentinelBlockFields,
          adapterKey: null,
          plainText: sentinelBlockText,
        },
      ],
      resolveLeftNoteKeys: () => [],
    });
    expect(blockCommit.kind).toBe("ok");

    const pendingWrite = recordPendingPublication(selection, {
      recordId: targetRecord,
      section: "Relationship",
      intentKey: sentinelPendingIntent,
      commandIdentity: "fixture-wiki.chapter.apply",
      operationId: "op-pending-sentinel",
      baseBlocksJson: "[]",
      targetBlocksJson: JSON.stringify({ sentinel: sentinelPendingIntent }),
      stepState: null,
    });
    expect(pendingWrite.kind).toBe("ok");

    const storePath = storePathIn(stateHome, firstStoreId);
    const beforeSnapshot = storedIn(stateHome, firstStoreId);
    const erasedFingerprints = beforeSnapshot.revisions
      .filter(
        (rev) =>
          (rev.subject.kind === "record" &&
            rev.subject.record === targetRecord) ||
          (rev.subject.kind === "party" && rev.subject.party === unsharedParty),
      )
      .map((rev) => rev.fingerprint);
    expect(erasedFingerprints.length).toBe(2);

    const receiptsBefore = readSqlReceipts(storePath);
    expect(receiptsBefore.length).toBe(2);
    const firstOpId = receiptsBefore[0]?.operation_id ?? "";
    const firstReceiptBefore = readPushReceipt(selection, firstOpId);
    expect(firstReceiptBefore.kind).toBe("ok");
    if (
      firstReceiptBefore.kind !== "ok" ||
      firstReceiptBefore.value === null ||
      firstReceiptBefore.value.kind !== "recorded"
    ) {
      throw new Error("Expected recorded push receipt before erasure.");
    }
    const batchFpBefore = firstReceiptBefore.value.batchFingerprint;

    const needles = [
      sentinelText,
      sentinelLocator,
      sentinelPartyLocator,
      targetRecord,
      unsharedParty,
      sentinelBlockText,
      sentinelBlockFields,
      sentinelPendingIntent,
      batchFpBefore,
      ...erasedFingerprints,
    ];
    const filesBefore = collectFilesUnder(stateHome);
    for (const needle of needles) {
      expect(
        countNeedleOccurrencesInFiles(filesBefore, needle),
      ).toBeGreaterThan(0);
    }

    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(erased.kind).toBe("envelope");
    if (erased.kind !== "envelope") return;
    expect(erased.exitCode).toBe(0);
    expect(erased.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expectZeroRecordLeak(erased.envelope, targetRecord);

    const filesAfter = [
      storePath,
      `${storePath}-journal`,
      ...collectFilesUnder(stateHome),
    ];
    for (const needle of needles) {
      expect(countNeedleOccurrencesInFiles(filesAfter, needle)).toBe(0);
    }

    for (const receiptRow of receiptsBefore) {
      const receiptAfter = readPushReceipt(selection, receiptRow.operation_id);
      expect(receiptAfter.kind).toBe("ok");
      if (receiptAfter.kind !== "ok" || receiptAfter.value === null) {
        throw new Error("Expected cleared push receipt after erasure.");
      }
      expect(receiptAfter.value.kind).toBe("cleared");
      expect(receiptAfter.value.operationId).toBe(receiptRow.operation_id);
      expect(receiptAfter.value.sequence).toBe(receiptRow.sequence);
    }

    const summaryAfter = readItemStoreSummary(selection);
    expect(summaryAfter.kind).toBe("summary");
    if (summaryAfter.kind !== "summary") return;
    expect(summaryAfter.summary.storeEpoch).toBe(1);
    expect(summaryAfter.summary.latestPush?.kind).toBe("cleared");

    const summaryCommand = await runFixtureInProcess(stateHome, [
      "item-store",
      "summary",
      "--wiki",
      wiki,
    ]);
    expect(
      summaryCommand.kind === "envelope" && summaryCommand.exitCode === 0,
    ).toBe(true);

    const afterSnapshot = storedIn(stateHome, firstStoreId);
    expect(afterSnapshot.storeEpoch).toBe(1);
    expect(afterSnapshot.revisions.length).toBe(1);
    expect(afterSnapshot.retractions.length).toBe(0);
    expect(afterSnapshot.blockEntries.length).toBe(0);
    expect(afterSnapshot.pendingPublications.length).toBe(0);
    expect(afterSnapshot.recordMarks[targetRecord]).toBeUndefined();
    expect(afterSnapshot.recordMarks[keeperRecord]).toBe("filed");

    const db = new Database(storePath, { readonly: true });
    try {
      const planCount =
        db
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM erasure_plan",
          )
          .get()?.count ?? -1;
      expect(planCount).toBe(0);
    } finally {
      db.close();
    }
  });

  test("shared party key stays only on the other record's items and its retractions are kept while never-held retractions are removed", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_shared_target";
    const otherRecord = "person_shared_other";
    const sharedParty = makePartyKey("shared-dated-handle");

    const wiki = ingestionWiki({
      notes: {
        "wiki/people/shared-target.md": personNote(
          targetRecord,
          "Shared Target",
        ),
        "wiki/people/shared-other.md": personNote(otherRecord, "Shared Other"),
      },
    });
    writeFileSync(
      join(wiki, "people-list.json"),
      JSON.stringify({
        version: 1,
        rows: [
          {
            party: sharedParty,
            record: targetRecord,
            from: "2026-01-01T00:00:00Z",
            through: "2026-04-01T00:00:00Z",
          },
          {
            party: sharedParty,
            record: otherRecord,
            from: "2026-04-01T00:00:00Z",
          },
        ],
      }),
    );

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-01-01T00:00:00Z",
          through: "2026-05-01T00:00:00Z",
        },
        records: [],
        parties: [sharedParty],
        items: [
          {
            id: "shared-target-msg",
            kind: "interaction",
            party: sharedParty,
            locator: "chat:shared-target-msg",
            occurred: "2026-02-15T10:00:00Z",
            channel: "direct",
          },
          {
            id: "shared-other-msg",
            kind: "interaction",
            party: sharedParty,
            locator: "chat:shared-other-msg",
            occurred: "2026-04-15T10:00:00Z",
            channel: "direct",
          },
        ],
      }),
    );
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

    const retracted = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-05-01T00:00:00Z",
        },
        records: [],
        parties: [sharedParty],
        items: [],
        retractions: [
          { id: "shared-other-msg", party: sharedParty },
          { id: "never-held-shared-party", party: sharedParty },
        ],
      }),
    );
    expect(retracted.kind === "envelope" && retracted.exitCode === 0).toBe(
      true,
    );

    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);

    const after = storedIn(stateHome, firstStoreId);
    expect(after.items.map((item) => item.id)).toEqual(["shared-other-msg"]);
    expect(after.retractions.map((row) => row.id)).toEqual([
      "shared-other-msg",
    ]);
    expect(after.coverage.length).toBe(0);
  });

  test("a record whose only stored history is a never-held retraction is erased, not refused", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_retraction_only";
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/retraction-only.md": personNote(
          targetRecord,
          "Retraction Only",
        ),
      },
    });

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-04-10T00:00:00Z",
        },
        records: [targetRecord],
        items: [],
        retractions: [{ id: "never-held-only-1", record: targetRecord }],
      }),
    );
    expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);

    const storePath = storePathIn(stateHome, firstStoreId);
    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      db.query("DELETE FROM coverage WHERE record = ?").run(targetRecord);
      db.query("DELETE FROM record_marks WHERE record = ?").run(targetRecord);
    } finally {
      db.close();
    }

    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);

    const after = storedIn(stateHome, firstStoreId);
    expect(after.retractions.length).toBe(0);
    expect(after.storeEpoch).toBe(1);
  });

  test("meta.highest_arrival and push sequence continue monotonically on the next push after erasure", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_mono_target";
    const keeperRecord = "person_mono_keeper";
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/mono-target.md": personNote(targetRecord, "Mono Target"),
        "wiki/people/mono-keeper.md": personNote(keeperRecord, "Mono Keeper"),
      },
    });

    const firstPush = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "reflection",
        window: {
          from: "2026-04-01T00:00:00Z",
          through: "2026-04-10T00:00:00Z",
        },
        records: [targetRecord],
        items: [
          {
            id: "mono-item-1",
            kind: "own-words",
            record: targetRecord,
            locator: "reflection:mono-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Item one.",
          },
          {
            id: "mono-item-2",
            kind: "own-words",
            record: targetRecord,
            locator: "reflection:mono-2",
            occurred: "2026-04-03T10:00:00Z",
            text: "Item two.",
          },
        ],
      }),
    );
    expect(firstPush.kind === "envelope" && firstPush.exitCode === 0).toBe(
      true,
    );

    const beforeSnapshot = storedIn(stateHome, firstStoreId);
    expect(beforeSnapshot.readThrough).toBe(2);
    expect(beforeSnapshot.receipts.map((r) => r.sequence)).toEqual([1]);

    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: secondErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);

    const nextPush = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, {
        version: 1,
        source: "reflection",
        storeEpoch: 1,
        window: {
          from: "2026-04-10T00:00:00Z",
          through: "2026-04-20T00:00:00Z",
        },
        records: [keeperRecord],
        items: [
          {
            id: "mono-keeper-1",
            kind: "own-words",
            record: keeperRecord,
            locator: "reflection:mono-keeper-1",
            occurred: "2026-04-12T10:00:00Z",
            text: "Keeper item.",
          },
        ],
      }),
    );
    expect(nextPush.kind === "envelope" && nextPush.exitCode === 0).toBe(true);

    const afterSnapshot = storedIn(stateHome, firstStoreId);
    expect(afterSnapshot.readThrough).toBe(3);
    expect(afterSnapshot.receipts.map((r) => r.sequence)).toEqual([1, 2]);
    expect(afterSnapshot.revisions[0]?.arrival).toBe(3);
  });
});
