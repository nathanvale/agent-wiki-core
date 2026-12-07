import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  readFileSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { checkBatch } from "../src/ingestion/batch/rules.ts";
import { openItemStoreForPush } from "../src/shared/item-store/database.ts";
import { readEpochFloor } from "../src/shared/item-store/epoch-floor.ts";
import { inspectItemStoreErasure } from "../src/shared/item-store/erasure-inspect.ts";
import { checkBatchRetractionsInOpenStore } from "../src/shared/item-store/push.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  epochFloorPathIn,
  eraseArguments,
  firstErasureRequestId,
  resumeEraseArguments,
  secondErasureRequestId,
} from "./support/ingestion-erasure.ts";
import { expectNoLeak } from "./support/ingestion-erasure-settle.ts";
import { setStoreEpochForTest } from "./support/ingestion-store-faults.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  storePathIn,
  storeSelectionIn,
  storedIn,
  unfinishedCountIn,
} from "./support/ingestion-wiki.ts";
import { testFolder } from "./support/test-folder.ts";

function sampleBatch(id: string, record: string, storeEpoch?: number) {
  return {
    version: 1,
    source: "reflection",
    ...(storeEpoch === undefined ? {} : { storeEpoch }),
    window: { from: "2026-04-01T00:00:00Z", through: "2026-04-10T00:00:00Z" },
    records: [record],
    items: [
      {
        id,
        kind: "own-words",
        record,
        locator: `reflection:${id}`,
        occurred: "2026-04-02T10:00:00Z",
        text: "Epoch floor sample.",
      },
    ],
  };
}

describe("spec G check 8: epoch floor", () => {
  test("deleting the DB after erasure initializes the next DB at the floor and still refuses old-epoch batches", async () => {
    const stateHome = newStateHome();
    const record = "person_floor_delete";
    const wiki = ingestionWiki({
      notes: { "wiki/people/floor-delete.md": personNote(record) },
    });

    const seed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, sampleBatch("seed-1", record)),
    );
    expect(seed.kind === "envelope" && seed.exitCode === 0).toBe(true);

    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);

    const storePath = storePathIn(stateHome, firstStoreId);
    unlinkSync(storePath);

    const stalePush = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, sampleBatch("stale-after-delete", record, 0)),
    );
    expect(stalePush.kind).toBe("envelope");
    if (stalePush.kind !== "envelope") return;
    expect(stalePush.exitCode).toBe(3);
    expect(stalePush.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_EPOCH_STALE",
    );
    expectNoLeak({
      texts: [
        erased.kind === "envelope" ? JSON.stringify(erased.envelope) : "",
        JSON.stringify(stalePush.envelope),
      ],
      stateHome,
      recordId: record,
    });

    const freshPush = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, sampleBatch("fresh-at-floor", record, 1)),
    );
    expect(freshPush.kind === "envelope" && freshPush.exitCode === 0).toBe(
      true,
    );
    expect(Number(storedIn(stateHome, firstStoreId).storeEpoch)).toBe(1);
  });

  test("copying a pre-erasure DB back is refused with DOMAIN_INGESTION_STORE_BELOW_FLOOR by readItemStore and all three push modes with zero byte changes", async () => {
    const stateHome = newStateHome();
    const record = "person_floor_backup";
    const wiki = ingestionWiki({
      notes: { "wiki/people/floor-backup.md": personNote(record) },
    });

    const seed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, sampleBatch("backup-seed", record)),
    );
    expect(seed.kind === "envelope" && seed.exitCode === 0).toBe(true);

    const storePath = storePathIn(stateHome, firstStoreId);
    const backupPath = join(testFolder("pre-erasure-copy-"), "backup.sqlite");
    copyFileSync(storePath, backupPath);

    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);
    expectNoLeak({
      texts: [
        erased.kind === "envelope" ? JSON.stringify(erased.envelope) : "",
      ],
      stateHome,
      recordId: record,
    });

    copyFileSync(backupPath, storePath);
    const restoredBytes = readFileSync(storePath);

    const readOutcome = readItemStore(
      storeSelectionIn(stateHome, firstStoreId),
    );
    expect(readOutcome.kind).toBe("refused");
    if (readOutcome.kind === "refused") {
      expect(readOutcome.reason).toBe("below-floor");
    }
    expect(readFileSync(storePath).equals(restoredBytes)).toBe(true);

    const modes = [
      pushArguments(wiki, sampleBatch("after-restore", record, 0)),
      eraseArguments(wiki, {
        version: 1,
        requestId: secondErasureRequestId,
        record,
      }),
      resumeEraseArguments(wiki, firstErasureRequestId),
    ];
    for (const argv of modes) {
      const outcome = await runFixtureInProcess(stateHome, argv);
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind !== "envelope") return;
      expect(outcome.exitCode).toBe(3);
      expect(outcome.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      );
      expect(readFileSync(storePath).equals(restoredBytes)).toBe(true);
      expectNoLeak({
        texts: [JSON.stringify(outcome.envelope)],
        stateHome,
        recordId: record,
        excludePaths: [storePath],
      });
    }
  });

  test("corrupt, symlinked, and missing-beside-epoch>0 floor files refuse with DOMAIN_INGESTION_STORE_BELOW_FLOOR while epoch === floor succeeds", async () => {
    const cases: readonly {
      readonly label: string;
      readonly corrupt: (floorPath: string) => void;
    }[] = [
      {
        label: "corrupt text",
        corrupt: (floorPath) => {
          writeFileSync(floorPath, "not-an-epoch\n");
        },
      },
      {
        label: "negative integer",
        corrupt: (floorPath) => {
          writeFileSync(floorPath, "-1\n");
        },
      },
      {
        label: "symlinked floor",
        corrupt: (floorPath) => {
          const target = join(testFolder("floor-link-target-"), "target.txt");
          writeFileSync(target, "1\n");
          unlinkSync(floorPath);
          symlinkSync(target, floorPath);
        },
      },
      {
        label: "missing floor beside epoch > 0 with no pending erasure",
        corrupt: (floorPath) => {
          unlinkSync(floorPath);
        },
      },
    ];

    for (const entry of cases) {
      const stateHome = newStateHome();
      const record = "person_floor_fault";
      const wiki = ingestionWiki({
        notes: { "wiki/people/floor-fault.md": personNote(record) },
      });
      const seed = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, sampleBatch("fault-seed", record)),
      );
      expect(seed.kind === "envelope" && seed.exitCode === 0).toBe(true);
      const erased = await runFixtureInProcess(
        stateHome,
        eraseArguments(wiki, {
          version: 1,
          requestId: firstErasureRequestId,
          record,
        }),
      );
      expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);

      const floorPath = epochFloorPathIn(stateHome, firstStoreId);
      entry.corrupt(floorPath);

      const readOutcome = readItemStore(
        storeSelectionIn(stateHome, firstStoreId),
      );
      expect(readOutcome.kind).toBe("refused");
      if (readOutcome.kind === "refused") {
        expect(readOutcome.reason).toBe("below-floor");
      }

      const pushed = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, sampleBatch("fault-next", record, 1)),
      );
      expect(pushed.kind).toBe("envelope");
      if (pushed.kind !== "envelope") return;
      expect(pushed.exitCode).toBe(3);
      expect(pushed.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      );
      expectNoLeak({
        texts: [
          erased.kind === "envelope" ? JSON.stringify(erased.envelope) : "",
          JSON.stringify(pushed.envelope),
        ],
        stateHome,
        recordId: record,
      });
    }

    const validStateHome = newStateHome();
    const validRecord = "person_floor_equal";
    const validWiki = ingestionWiki({
      notes: { "wiki/people/floor-equal.md": personNote(validRecord) },
    });
    const seedValid = await runFixtureInProcess(
      validStateHome,
      pushArguments(validWiki, sampleBatch("equal-seed", validRecord)),
    );
    expect(seedValid.kind === "envelope" && seedValid.exitCode === 0).toBe(
      true,
    );
    for (const epoch of [1, 2, 5]) {
      setStoreEpochForTest(storePathIn(validStateHome, firstStoreId), epoch);
      writeFileSync(
        epochFloorPathIn(validStateHome, firstStoreId),
        `${String(epoch)}\n`,
      );
      const pushed = await runFixtureInProcess(
        validStateHome,
        pushArguments(
          validWiki,
          sampleBatch(`equal-${String(epoch)}`, validRecord, epoch),
        ),
      );
      expect(pushed.kind === "envelope" && pushed.exitCode === 0).toBe(true);
    }
  });

  test("openItemStoreForPush check refuses stale-epoch batches on missing or 0-byte store beside floor > 0 without opening a case or creating a DB", async () => {
    const stateHome = newStateHome();
    const record = "person_floor_missing_check";
    const wiki = ingestionWiki({
      notes: { "wiki/people/floor-missing-check.md": personNote(record) },
    });
    const seed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, sampleBatch("seed-check", record)),
    );
    expect(seed.kind === "envelope" && seed.exitCode === 0).toBe(true);
    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);

    const selection = storeSelectionIn(stateHome, firstStoreId);
    const storePath = storePathIn(stateHome, firstStoreId);
    const staleChecked = checkBatch(
      sampleBatch("stale-direct", record, 0),
      exampleDeclarationsOracle,
    );
    expect(staleChecked.ok).toBe(true);
    if (!staleChecked.ok) return;

    unlinkSync(storePath);
    const openedMissing = openItemStoreForPush(selection);
    expect(openedMissing.kind).toBe("ok");
    if (openedMissing.kind !== "ok") return;
    try {
      const checkedMissing = checkBatchRetractionsInOpenStore(
        openedMissing.store,
        staleChecked.value,
      );
      expect(checkedMissing.kind).toBe("epoch-stale");
      if (checkedMissing.kind === "epoch-stale") {
        expect(Number(checkedMissing.storeEpoch)).toBe(1);
      }
      expect(existsSync(storePath)).toBe(false);
    } finally {
      openedMissing.store.close();
    }

    writeFileSync(storePath, "");
    const openedEmpty = openItemStoreForPush(selection);
    expect(openedEmpty.kind).toBe("ok");
    if (openedEmpty.kind !== "ok") return;
    try {
      const checkedEmpty = checkBatchRetractionsInOpenStore(
        openedEmpty.store,
        staleChecked.value,
      );
      expect(checkedEmpty.kind).toBe("epoch-stale");
      if (checkedEmpty.kind === "epoch-stale") {
        expect(Number(checkedEmpty.storeEpoch)).toBe(1);
      }
    } finally {
      openedEmpty.store.close();
    }

    const cliStale = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, sampleBatch("stale-empty-cli", record, 0)),
    );
    expect(cliStale.kind).toBe("envelope");
    if (cliStale.kind !== "envelope") return;
    expect(cliStale.exitCode).toBe(3);
    expect(cliStale.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_EPOCH_STALE",
    );
    expect(await unfinishedCountIn(stateHome)).toBe(0);
    expectNoLeak({
      texts: [
        erased.kind === "envelope" ? JSON.stringify(erased.envelope) : "",
        JSON.stringify(cliStale.envelope),
      ],
      stateHome,
      recordId: record,
    });
  });

  test("inspectItemStoreErasure re-reads a missing floor file after opening and refuses still-missing, invalid, higher, or lower refreshed floors", async () => {
    const stateHome = newStateHome();
    const record = "person_floor_inspect_race";
    const wiki = ingestionWiki({
      notes: { "wiki/people/floor-inspect-race.md": personNote(record) },
    });
    const seed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, sampleBatch("inspect-race-seed", record)),
    );
    expect(seed.kind === "envelope" && seed.exitCode === 0).toBe(true);
    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);

    const storePath = storePathIn(stateHome, firstStoreId);
    const floorPath = epochFloorPathIn(stateHome, firstStoreId);
    const readWithInitialMiss = (): typeof readEpochFloor => {
      let calls = 0;
      return (selection) => {
        calls += 1;
        if (calls === 1) return { kind: "missing" };
        return readEpochFloor(selection);
      };
    };

    for (const epoch of [1, 2, 5]) {
      setStoreEpochForTest(storePath, epoch);
      writeFileSync(floorPath, `${String(epoch)}\n`);

      const cleanRead = inspectItemStoreErasure(storePath, firstStoreId, {
        readFloor: readWithInitialMiss(),
      });
      expect(cleanRead.kind, `epoch ${String(epoch)} clean after re-read`).toBe(
        "clean",
      );
      if (cleanRead.kind === "clean") {
        expect(Number(cleanRead.storeEpoch)).toBe(epoch);
      }

      const failureCases: readonly {
        readonly label: string;
        readonly setup: () => void;
        readonly messageFragment: string;
      }[] = [
        {
          label: "still missing",
          setup: () => {
            if (existsSync(floorPath)) unlinkSync(floorPath);
          },
          messageFragment: "missing beside an item store above epoch 0",
        },
        {
          label: "invalid on re-read",
          setup: () => {
            writeFileSync(floorPath, "not-an-epoch\n");
          },
          messageFragment: "cannot be used",
        },
        {
          label: "higher than store epoch",
          setup: () => {
            writeFileSync(floorPath, `${String(epoch + 1)}\n`);
          },
          messageFragment: "below its epoch floor",
        },
        {
          label: "lower than store epoch",
          setup: () => {
            writeFileSync(floorPath, `${String(epoch - 1)}\n`);
          },
          messageFragment: "below the item store epoch",
        },
      ];

      for (const failure of failureCases) {
        failure.setup();
        const inspected = inspectItemStoreErasure(storePath, firstStoreId, {
          readFloor: readWithInitialMiss(),
        });
        expect(inspected.kind, `epoch ${String(epoch)} ${failure.label}`).toBe(
          "problem",
        );
        if (inspected.kind === "problem") {
          expect(
            inspected.condition,
            `epoch ${String(epoch)} ${failure.label} condition`,
          ).toBe("below-floor");
          expect(inspected.message).toContain(failure.messageFragment);
        }
      }
    }
  });
});
