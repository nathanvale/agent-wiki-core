import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { unlinkSync, writeFileSync } from "node:fs";
import { initialStoreEpoch } from "../src/ingestion/batch/retractions/rules.ts";
import { parseErasureRequestId } from "../src/ingestion/erasure/rules.ts";
import { assertOpenStoreEpochAndErasure } from "../src/shared/item-store/epoch-floor.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  collectFilesUnder,
  countNeedleOccurrencesInFiles,
  epochFloorPathIn,
  eraseArguments,
  eraseRecordOk,
  erasureOwnWordsBatch,
  firstErasureRequestId,
  makePartyKey,
  pushBatchOk,
  resumeEraseArguments,
  secondErasureRequestId,
  unknownErasureRequestId,
  writePeopleListFile,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureInProcess,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";

function withStoreDatabase<T>(
  storePath: string,
  options: { readonly readonly?: boolean },
  run: (database: Database) => T,
): T {
  const database = new Database(
    storePath,
    options.readonly === true
      ? { readonly: true }
      : { create: false, readwrite: true },
  );
  try {
    return run(database);
  } finally {
    database.close();
  }
}

describe("spec G ticket 3: erasure edge guards", () => {
  test("erasing record A preserves retracted state for record B's surviving item while removing A's bytes and deleting A-only retractions", async () => {
    const stateHome = newStateHome();
    const recordA = "person_alpha_retract_owner";
    const recordB = "person_beta_surviving_owner";
    const partyA = makePartyKey("alpha-only-retract-handle");
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/alpha.md": personNote(recordA, "Alpha Retract"),
        "wiki/people/beta.md": personNote(recordB, "Beta Surviving"),
      },
    });
    writePeopleListFile(wiki, [
      {
        party: partyA,
        record: recordA,
        from: "2026-01-01T00:00:00Z",
        through: "2026-12-31T00:00:00Z",
      },
    ]);

    await pushBatchOk(stateHome, wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-04-01T00:00:00Z",
        through: "2026-04-05T00:00:00Z",
      },
      records: [recordA],
      parties: [partyA],
      items: [],
      retractions: [
        { id: "shared-direct-retracted", record: recordA },
        { id: "a-only-never-held", record: recordA },
        { id: "shared-party-retracted", party: partyA },
      ],
    });

    await pushBatchOk(stateHome, wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-04-06T00:00:00Z",
        through: "2026-04-10T00:00:00Z",
      },
      records: [recordB],
      items: [
        {
          id: "shared-direct-retracted",
          kind: "own-words",
          record: recordB,
          locator: "reflection:shared-direct",
          occurred: "2026-04-07T10:00:00Z",
          text: "B item sharing direct retracted ID.",
        },
        {
          id: "shared-party-retracted",
          kind: "own-words",
          record: recordB,
          locator: "reflection:shared-party",
          occurred: "2026-04-08T10:00:00Z",
          text: "B item sharing party retracted ID.",
        },
      ],
    });

    const selection = storeSelectionIn(stateHome, firstStoreId);
    const beforeRead = readItemStore(selection);
    expect(beforeRead.kind).toBe("ok");
    if (beforeRead.kind !== "ok") return;
    expect(beforeRead.value.items.map((item) => item.eligibility)).toEqual([
      "retracted",
      "retracted",
    ]);

    const filesBefore = collectFilesUnder(stateHome);
    expect(countNeedleOccurrencesInFiles(filesBefore, recordA)).toBeGreaterThan(
      0,
    );
    expect(countNeedleOccurrencesInFiles(filesBefore, partyA)).toBeGreaterThan(
      0,
    );

    await eraseRecordOk(stateHome, wiki, firstErasureRequestId, recordA);

    const afterRead = readItemStore(selection);
    expect(afterRead.kind).toBe("ok");
    if (afterRead.kind !== "ok") return;
    expect(
      afterRead.value.items.map((item) => ({
        id: item.id,
        eligibility: item.eligibility,
      })),
    ).toEqual([
      { id: "shared-direct-retracted", eligibility: "retracted" },
      { id: "shared-party-retracted", eligibility: "retracted" },
    ]);

    const remainingRetractionIds = afterRead.value.retractions.map(
      (retraction) => retraction.id,
    );
    expect(remainingRetractionIds).not.toContain("a-only-never-held");
    expect(remainingRetractionIds).toEqual([
      "shared-direct-retracted",
      "shared-party-retracted",
    ]);

    const filesAfter = collectFilesUnder(stateHome);
    expect(countNeedleOccurrencesInFiles(filesAfter, recordA)).toBe(0);
    expect(countNeedleOccurrencesInFiles(filesAfter, partyA)).toBe(0);
  });

  test("erasure refuses corrupt unparsable party keys stored in revisions instead of dropping them", async () => {
    const stateHome = newStateHome();
    const record = "person_corrupt_party_check";
    const wiki = ingestionWiki({
      notes: { "wiki/people/corrupt-party.md": personNote(record) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      erasureOwnWordsBatch(
        [record],
        [
          {
            id: "seed-item-1",
            record,
            locator: "reflection:seed-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Seeded row.",
          },
        ],
      ),
    );

    const storePath = storePathIn(stateHome, firstStoreId);
    withStoreDatabase(storePath, {}, (database) => {
      database
        .query(
          "UPDATE revisions SET record = NULL, party = ? WHERE id = 'seed-item-1'",
        )
        .run("not-a-valid-party-key");
    });

    const outcome = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode, outcome.envelope.message).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(outcome.envelope.message).toContain(
      'the store table "revisions" holds an invalid item subject',
    );
  });

  test("pre-prepare SQLITE_BUSY refusal preserves the store busy error and directs retrying --erase instead of --resume-erase", async () => {
    const stateHome = newStateHome();
    const record = "person_busy_pre_prepare";
    const wiki = ingestionWiki({
      notes: { "wiki/people/busy-pre.md": personNote(record) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      erasureOwnWordsBatch(
        [record],
        [
          {
            id: "busy-item-1",
            record,
            locator: "reflection:busy-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Busy lock target.",
          },
        ],
      ),
    );

    const storePath = storePathIn(stateHome, firstStoreId);
    const blocker = new Database(storePath, { create: false, readwrite: true });
    let outcome: Awaited<ReturnType<typeof runFixtureInProcess>>;
    try {
      blocker.run("BEGIN IMMEDIATE");
      outcome = await runFixtureInProcess(
        stateHome,
        eraseArguments(wiki, {
          version: 1,
          requestId: firstErasureRequestId,
          record,
        }),
      );
    } finally {
      if (blocker.inTransaction) {
        blocker.run("ROLLBACK");
      }
      blocker.close();
    }

    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode, outcome.envelope.message).not.toBe(0);
    expect(outcome.envelope.message).toContain("busy");
    expect(outcome.envelope.message).toContain("--erase");
    expect(outcome.envelope.message).not.toContain("--resume-erase");
  });

  test("assertOpenStoreEpochAndErasure re-reads a missing floor once on concurrent erasure race and still refuses missing or mismatched floors", async () => {
    const stateHome = newStateHome();
    const record = "person_floor_race";
    const wiki = ingestionWiki({
      notes: { "wiki/people/floor-race.md": personNote(record) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      erasureOwnWordsBatch(
        [record],
        [
          {
            id: "floor-race-1",
            record,
            locator: "reflection:floor-race-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Floor race item.",
          },
        ],
      ),
    );
    await eraseRecordOk(stateHome, wiki, firstErasureRequestId, record);

    const selection = storeSelectionIn(stateHome, firstStoreId);
    const floorPath = epochFloorPathIn(stateHome, firstStoreId);
    const missingFloor = {
      kind: "missing" as const,
      floor: initialStoreEpoch,
    };

    const reReadResult = withStoreDatabase(
      selection.path,
      { readonly: true },
      (database) =>
        assertOpenStoreEpochAndErasure(database, 6, missingFloor, {
          selection,
        }),
    );
    expect(Number(reReadResult.dbEpoch)).toBe(1);
    expect(reReadResult.pendingRequestId).toBeNull();

    writeFileSync(floorPath, "0\n");
    expect(() =>
      withStoreDatabase(selection.path, { readonly: true }, (database) =>
        assertOpenStoreEpochAndErasure(database, 6, missingFloor, {
          selection,
        }),
      ),
    ).toThrow(/floor/i);

    writeFileSync(floorPath, "2\n");
    expect(() =>
      withStoreDatabase(selection.path, { readonly: true }, (database) =>
        assertOpenStoreEpochAndErasure(database, 6, missingFloor, {
          selection,
        }),
      ),
    ).toThrow(/below its epoch floor/i);

    unlinkSync(floorPath);
    expect(() =>
      withStoreDatabase(selection.path, { readonly: true }, (database) =>
        assertOpenStoreEpochAndErasure(database, 6, missingFloor, {
          selection,
        }),
      ),
    ).toThrow(/missing beside an item store above epoch 0/i);
  });

  test("--resume-erase on an earlier completed erasure reports the live current store epoch after a later erasure advances the epoch", async () => {
    const stateHome = newStateHome();
    const firstRecord = "person_epoch_first";
    const secondRecord = "person_epoch_second";
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/first.md": personNote(firstRecord),
        "wiki/people/second.md": personNote(secondRecord),
      },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      erasureOwnWordsBatch(
        [firstRecord, secondRecord],
        [
          {
            id: "epoch-first-1",
            record: firstRecord,
            locator: "reflection:epoch-first-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "First record.",
          },
          {
            id: "epoch-second-1",
            record: secondRecord,
            locator: "reflection:epoch-second-1",
            occurred: "2026-04-03T10:00:00Z",
            text: "Second record.",
          },
        ],
      ),
    );

    await eraseRecordOk(stateHome, wiki, firstErasureRequestId, firstRecord);
    await eraseRecordOk(stateHome, wiki, secondErasureRequestId, secondRecord);

    const resumed = await runFixtureInProcess(
      stateHome,
      resumeEraseArguments(wiki, firstErasureRequestId),
    );
    expect(resumed.kind).toBe("envelope");
    if (resumed.kind !== "envelope") return;
    expect(resumed.exitCode, resumed.envelope.message).toBe(0);
    const data = readObject(
      resumed.envelope.result.data,
      "resumed erasure data",
      (record) => record,
    );
    expect(data["storeEpoch"]).toBe(2);
    expect(resumed.envelope.message).toBe("Completed erasure (store epoch 2).");
  });

  test("below-floor refusal and station discovery name <storeId>.epoch-floor and state replacing an invalid floor with a trusted epoch value", async () => {
    const stateHome = newStateHome();
    const record = "person_floor_repair_copy";
    const wiki = ingestionWiki({
      notes: { "wiki/people/floor-repair.md": personNote(record) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      erasureOwnWordsBatch(
        [record],
        [
          {
            id: "floor-copy-1",
            record,
            locator: "reflection:floor-copy-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Floor copy.",
          },
        ],
      ),
    );
    writeFileSync(epochFloorPathIn(stateHome, firstStoreId), "corrupt\n");

    const refused = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(refused.kind).toBe("envelope");
    if (refused.kind !== "envelope") return;
    expect(refused.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
    );
    expect(refused.envelope.message).toContain("<storeId>.epoch-floor");
    expect(refused.envelope.message).toMatch(/trusted epoch value/i);

    const discovered = await runFixtureInProcess(stateHome, [
      "--discover-command",
      "fixture-wiki.ingestion-batch.push",
    ]);
    expect(discovered.kind).toBe("envelope");
    if (discovered.kind !== "envelope") return;
    const raw = JSON.stringify(discovered.envelope.result.data);
    expect(raw).toContain("<storeId>.epoch-floor");
    expect(raw).toMatch(/trusted epoch value/i);
  });

  test("unknown-request-id refusals in both check and runner direct checking the original request file or earlier output rather than state report", async () => {
    const stateHome = newStateHome();
    const record = "person_unknown_id_copy";
    const wiki = ingestionWiki({
      notes: { "wiki/people/unknown-id.md": personNote(record) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      erasureOwnWordsBatch(
        [record],
        [
          {
            id: "unknown-id-1",
            record,
            locator: "reflection:unknown-id-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Unknown ID target.",
          },
        ],
      ),
    );

    const cliRefused = await runFixtureInProcess(
      stateHome,
      resumeEraseArguments(wiki, unknownErasureRequestId),
    );
    expect(cliRefused.kind).toBe("envelope");
    if (cliRefused.kind !== "envelope") return;
    expect(cliRefused.envelope.message).toContain(
      "original erasure request file",
    );
    expect(cliRefused.envelope.message).toContain(
      "state report lists only unfinished operations",
    );
    expect(cliRefused.envelope.message).not.toContain(
      "check the request ID from state report",
    );

    const parsedUnknown = parseErasureRequestId(unknownErasureRequestId);
    expect(parsedUnknown).not.toBeNull();
    if (parsedUnknown === null) return;
    const runnerRefused = runItemStoreErasure({
      selection: storeSelectionIn(stateHome, firstStoreId),
      operationId: "op-unknown-id-runner",
      mode: { kind: "resume-erase", requestId: parsedUnknown },
    });
    expect(runnerRefused.kind).toBe("erasure-refused");
    if (runnerRefused.kind !== "erasure-refused") return;
    expect(runnerRefused.message).toContain("original erasure request file");
    expect(runnerRefused.message).toContain(
      "state report lists only unfinished operations",
    );
    expect(runnerRefused.message).not.toContain(
      "check the request ID from state report",
    );
  });
});
