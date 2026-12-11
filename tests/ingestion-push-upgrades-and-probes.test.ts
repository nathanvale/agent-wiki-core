import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  storeUpgradeSteps,
  upgradeItemStore,
} from "../src/shared/item-store/database.ts";
import type { StoreUpgradeStep } from "../src/shared/item-store/database.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  runFixtureCliProcess,
  startPausedFixtureProcess,
} from "./support/fixture-process.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  endedProcessOf,
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  parseProcessJson,
  processEnding,
  pushArguments,
  runBoundedScriptAsync,
  runFixtureInProcess,
  runFixtureProcess,
  runFixtureProcessAsync,
  storedIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

describe("spec B check 10 and first-ticket probes", () => {
  test("check 10a: newer format version is refused with core-pin repair; upgrade runner upgrades atomically and rolls back on throw", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const first = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("u-1")])),
    );
    expect(first.kind === "envelope" && first.exitCode === 0).toBe(true);
    const selection = storeSelectionIn(stateHome);

    const nextFormatVersion = expectedStoreFormatVersion + 1;
    const failingStep: StoreUpgradeStep = {
      version: nextFormatVersion,
      apply: (database) => {
        database.run("CREATE TABLE trial_next (k TEXT PRIMARY KEY)");
        throw new Error("Simulated upgrade failure.");
      },
    };
    const failedUpgrade = upgradeItemStore(selection, [
      ...storeUpgradeSteps,
      failingStep,
    ]);
    expect(failedUpgrade.kind).toBe("refused");
    const afterFailed = readItemStore(selection);
    expect(afterFailed.kind).toBe("ok");
    if (afterFailed.kind === "ok") {
      expect(afterFailed.value.formatVersion).toBe(expectedStoreFormatVersion);
      expect(afterFailed.value.items.map((item) => item.id)).toEqual(["u-1"]);
    }

    const passingStep: StoreUpgradeStep = {
      version: nextFormatVersion,
      apply: (database) => {
        database.run("CREATE TABLE trial_next (k TEXT PRIMARY KEY)");
      },
    };
    const upgraded = upgradeItemStore(selection, [
      ...storeUpgradeSteps,
      passingStep,
    ]);
    expect(upgraded).toEqual({
      kind: "ok",
      value: { formatVersion: nextFormatVersion },
    });

    const refusedRead = readItemStore(selection);
    expect(refusedRead.kind).toBe("refused");
    if (refusedRead.kind === "refused") {
      expect(refusedRead.message).toContain("core pin");
    }

    const refusedPush = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("u-2")])),
    );
    expect(refusedPush.kind).toBe("envelope");
    if (refusedPush.kind === "envelope") {
      expect(refusedPush.exitCode).toBe(3);
      expect(refusedPush.envelope.message).toContain("core pin");
    }

    const cleanHome = newStateHome();
    await runFixtureInProcess(
      cleanHome,
      pushArguments(wiki, chatBatch([chatItem("u-clean")])),
    );
    const badPush = await runFixtureInProcess(
      cleanHome,
      pushArguments(
        wiki,
        chatBatch([chatItem("u-bad", { record: "missing" })], {
          records: ["missing"],
        }),
      ),
    );
    expect(badPush.kind === "envelope" && badPush.exitCode === 3).toBe(true);
    expect(storedIn(cleanHome).formatVersion).toBe(expectedStoreFormatVersion);
  });

  test(
    "check 10b: held, unresolved and unavailable causes are each reached through the real process",
    async () => {
      const wiki = ingestionWiki();
      const batch = chatBatch([chatItem("station-check")]);
      const args = [...pushArguments(wiki, batch), "--json"];

      const unavailableHome = newStateHome();
      mkdirSync(join(unavailableHome, "fixture-wiki"), { recursive: true });
      writeFileSync(
        join(unavailableHome, "fixture-wiki", "state"),
        "not-a-directory",
      );
      const unavailableRun = runFixtureProcess(unavailableHome, args);
      expect(unavailableRun.exitCode).toBe(3);
      expect(parseProcessEnvelope(unavailableRun)["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
      });

      const heldHome = newStateHome();
      const heldArgs = [...pushArguments(wiki, batch), "--json"];
      let heldCause: unknown = null;
      await runFixtureInProcess(heldHome, pushArguments(wiki, batch), {
        stateHandle: (state) => ({
          descriptor: state.descriptor,
          report: state.report,
          history: state.history,
          transaction: (context, declaration, work) =>
            state.transaction(context, declaration, async (tx, published) => {
              const contended = runFixtureProcess(heldHome, heldArgs);
              expect(contended.exitCode).toBe(3);
              const env = parseProcessEnvelope(contended);
              heldCause = readObject(env["result"], "result", (r) => r)[
                "causeCode"
              ];
              await work(tx, published);
            }),
        }),
      });
      expect(heldCause).toBe("DOMAIN_INGESTION_HELD");

      const unresolvedHome = newStateHome();
      const unresolvableRun = await runFixtureInProcess(
        unresolvedHome,
        pushArguments(wiki, batch),
        {
          stateHandle: (state) => ({
            descriptor: state.descriptor,
            report: state.report,
            history: state.history,
            transaction: (context, declaration, work) =>
              state.transaction(
                context,
                {
                  ...declaration,
                  scope: { unknown: true },
                  supersedeUnresolved: false,
                },
                (tx, published) =>
                  work(
                    {
                      ...tx,
                      record: (effect, operation) =>
                        tx.record(effect, operation, () =>
                          Promise.resolve(false),
                        ),
                    },
                    published,
                  ),
              ),
          }),
        },
      );
      expect(
        unresolvableRun.kind === "envelope" && unresolvableRun.exitCode === 3,
      ).toBe(true);

      const unresolvedReal = runFixtureProcess(unresolvedHome, args);
      expect(unresolvedReal.exitCode).toBe(3);
      expect(parseProcessEnvelope(unresolvedReal)["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_UNRESOLVED",
      });
    },
    testTimeoutForCommands(6),
  );

  test(
    "probe 1a forced: a push while another push holds the kernel state lock is refused as held with nothing changed, and the holder completes",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const env = { XDG_STATE_HOME: stateHome, HOME: stateHome };
      const seed = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, chatBatch([chatItem("held-seed")])),
        "--json",
      ]);
      expect(processEnding(seed)).toMatchObject({ exitCode: 0 });
      const holder = await startPausedFixtureProcess({
        script: "crash-consumer-cli.ts",
        argv: [
          ...pushArguments(wiki, chatBatch([chatItem("held-holder")])),
          "--json",
        ],
        env: {
          ...env,
          FIXTURE_CRASH_AT: "never",
          FIXTURE_PAUSE_AT: "in-transaction",
        },
        barrier: "paused in transaction",
      });
      const waiterArgs = [
        ...pushArguments(wiki, chatBatch([chatItem("held-waiter")])),
        "--json",
      ];
      const waiter = await (async () => {
        try {
          return endedProcessOf(
            await runFixtureCliProcess({
              script: "consumer-cli.ts",
              argv: waiterArgs,
              env: { ...env, FIXTURE_WIKI_INGESTION: "on" },
            }),
          );
        } catch (error) {
          holder.stop();
          throw error;
        }
      })();
      const storedWhileHeld = storedIn(stateHome)
        .items.map((item) => item.id)
        .toSorted();
      const released = endedProcessOf(await holder.release());

      expect(processEnding(waiter)).toMatchObject({
        exitCode: 3,
        signalCode: null,
      });
      expect(parseProcessEnvelope(waiter)["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_HELD",
        transactionState: "unchanged",
      });
      expect(storedWhileHeld).toEqual(["held-seed"]);
      expect(processEnding(released)).toMatchObject({
        exitCode: 0,
        signalCode: null,
      });
      expect(
        storedIn(stateHome)
          .items.map((item) => item.id)
          .toSorted(),
      ).toEqual(["held-holder", "held-seed"]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "probe 1a: kernel state-lock contention across 6 concurrent real-process pushes loses no batch",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const seed = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, chatBatch([chatItem("load-seed")])),
        "--json",
      ]);
      expect(seed.exitCode).toBe(0);
      const count = 6;
      const batches = Array.from({ length: count }, (_, index) =>
        pushArguments(wiki, chatBatch([chatItem(`load-${String(index)}`)])),
      );

      const outcomes = await Promise.all(
        batches.map(async (args, index) => {
          const ran = await runFixtureProcessAsync(stateHome, [
            ...args,
            "--json",
          ]);
          return { index, ...ran };
        }),
      );

      const heldIndices: number[] = [];
      for (const outcome of outcomes) {
        if (outcome.exitCode === 0) continue;
        expect(processEnding(outcome)).toMatchObject({
          exitCode: 3,
          signalCode: null,
        });
        const envelope = parseProcessEnvelope(outcome);
        expect(envelope["result"]).toMatchObject({
          causeCode: "DOMAIN_INGESTION_HELD",
        });
        heldIndices.push(outcome.index);
      }

      for (const index of heldIndices) {
        const batchArgs = batches[index];
        if (batchArgs === undefined) continue;
        const retry = runFixtureProcess(stateHome, [...batchArgs, "--json"]);
        expect(processEnding(retry)).toMatchObject({ exitCode: 0 });
      }

      const storedIds = storedIn(stateHome)
        .items.map((item) => item.id)
        .toSorted();
      expect(storedIds).toEqual(
        [
          ...Array.from(
            { length: count },
            (_, index) => `load-${String(index)}`,
          ),
          "load-seed",
        ].toSorted(),
      );
    },
    testTimeoutForCommands(12),
  );

  test(
    "probe 1b forced: an item-store writer while another connection holds BEGIN IMMEDIATE returns busy with nothing written, then commits on retry",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const seed = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, chatBatch([chatItem("busy-seed")])),
        "--json",
      ]);
      expect(processEnding(seed)).toMatchObject({ exitCode: 0 });
      const selection = storeSelectionIn(stateHome);
      const requestPath = join(testFolder("sqlite-busy-"), "writer.json");
      writeFileSync(
        requestPath,
        JSON.stringify({
          selection,
          batch: chatBatch([chatItem("busy-writer")]),
          operationId: "op-busy-writer",
        }),
      );

      const lockHolder = new Database(selection.path, {
        create: false,
        readwrite: true,
      });
      const blocked = await (async () => {
        try {
          lockHolder.run("BEGIN IMMEDIATE");
          return await runBoundedScriptAsync(
            "tests/fixtures/item-store-writer-cli.ts",
            [requestPath],
          );
        } finally {
          lockHolder.close();
        }
      })();
      expect(processEnding(blocked)).toMatchObject({
        exitCode: 3,
        signalCode: null,
      });
      expect(parseProcessJson(blocked, "writer output")).toMatchObject({
        ok: false,
        busy: true,
      });
      const afterBusy = readItemStore(selection);
      expect(afterBusy.kind === "ok" ? afterBusy.value.receiptCount : -1).toBe(
        1,
      );
      expect(storedIn(stateHome).items.map((item) => item.id)).toEqual([
        "busy-seed",
      ]);

      const retried = await runBoundedScriptAsync(
        "tests/fixtures/item-store-writer-cli.ts",
        [requestPath],
      );
      expect(processEnding(retried)).toMatchObject({
        exitCode: 0,
        signalCode: null,
      });
      expect(parseProcessJson(retried, "retry output")).toMatchObject({
        ok: true,
        added: 1,
      });
      expect(
        storedIn(stateHome)
          .items.map((item) => item.id)
          .toSorted(),
      ).toEqual(["busy-seed", "busy-writer"]);
    },
    testTimeoutForCommands(4),
  );

  test(
    "probe 1b: BEGIN IMMEDIATE contention across 10 concurrent real-process item-store writers without kernel lock loses no batch and leaves nothing half-written",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const seed = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, chatBatch([chatItem("sqlite-seed")])),
        "--json",
      ]);
      expect(seed.exitCode).toBe(0);
      const selection = storeSelectionIn(stateHome);
      const workerCount = 10;
      const itemsPerWorker = 25;
      const requestFolder = testFolder("sqlite-contention-");

      const requests = Array.from({ length: workerCount }, (_, workerIndex) => {
        const items = Array.from({ length: itemsPerWorker }, (_, itemIndex) =>
          chatItem(`contention-${String(workerIndex)}-${String(itemIndex)}`),
        );
        const requestPath = join(
          requestFolder,
          `worker-${String(workerIndex)}.json`,
        );
        writeFileSync(
          requestPath,
          JSON.stringify({
            selection,
            batch: chatBatch(items),
            operationId: `op-contention-${String(workerIndex)}`,
          }),
        );
        return { workerIndex, requestPath };
      });

      const firstWave = await Promise.all(
        requests.map(async (entry) => {
          const ran = await runBoundedScriptAsync(
            "tests/fixtures/item-store-writer-cli.ts",
            [entry.requestPath],
          );
          const payload = parseProcessJson(ran, "writer output");
          return { ...entry, exitCode: ran.exitCode, payload };
        }),
      );

      const busyWorkers: (typeof requests)[number][] = [];
      for (const result of firstWave) {
        if (result.exitCode === 0) {
          expect(result.payload["ok"]).toBe(true);
          expect(result.payload["added"]).toBe(itemsPerWorker);
        } else {
          expect({
            exitCode: result.exitCode,
            payload: result.payload,
          }).toMatchObject({ exitCode: 3 });
          expect(result.payload["ok"]).toBe(false);
          expect(result.payload["busy"]).toBe(true);
          busyWorkers.push(result);
        }
      }

      const afterFirstWave = readItemStore(selection);
      expect(afterFirstWave.kind).toBe("ok");
      if (afterFirstWave.kind === "ok") {
        const committedCount = workerCount - busyWorkers.length;
        expect(afterFirstWave.value.receiptCount).toBe(committedCount + 1);
        expect(afterFirstWave.value.items).toHaveLength(
          committedCount * itemsPerWorker + 1,
        );
      }

      for (const retryEntry of busyWorkers) {
        const retryRun = await runBoundedScriptAsync(
          "tests/fixtures/item-store-writer-cli.ts",
          [retryEntry.requestPath],
        );
        expect(processEnding(retryRun)).toMatchObject({ exitCode: 0 });
        const retryPayload = parseProcessJson(retryRun, "retry output");
        expect(retryPayload["ok"]).toBe(true);
        expect(retryPayload["added"]).toBe(itemsPerWorker);
      }

      const stored = readItemStore(selection);
      expect(stored.kind).toBe("ok");
      if (stored.kind === "ok") {
        expect(stored.value.receiptCount).toBe(workerCount + 1);
        const expectedIds = [
          "sqlite-seed",
          ...Array.from({ length: workerCount }, (_, workerIndex) =>
            Array.from(
              { length: itemsPerWorker },
              (_, itemIndex) =>
                `contention-${String(workerIndex)}-${String(itemIndex)}`,
            ),
          ).flat(),
        ].toSorted();
        expect(stored.value.items.map((item) => item.id).toSorted()).toEqual(
          expectedIds,
        );
      }
    },
    testTimeoutForCommands(12),
  );

  test("probe 2: read open in a read-only folder holding a hot rollback journal refuses with store bytes unchanged", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("before-hot-journal")])),
    );
    expect(seeded.kind === "envelope" && seeded.exitCode === 0).toBe(true);

    const sourcePath = storePathIn(stateHome, firstStoreId);
    const sourceJournal = `${sourcePath}-journal`;
    const readOnlyFolder = testFolder("ro-hot-journal-");
    mkdirSync(readOnlyFolder, { recursive: true });
    const copyPath = join(readOnlyFolder, `${firstStoreId}.sqlite`);
    const copyJournal = `${copyPath}-journal`;

    const writer = new Database(sourcePath, { create: false, readwrite: true });
    try {
      writer.run("PRAGMA journal_mode = DELETE");
      const seedPad = "x".repeat(4000);
      writer.transaction(() => {
        for (let i = 0; i < 40; i += 1) {
          writer.run("INSERT INTO meta (key, value) VALUES (?, ?)", [
            `hot_journal_probe_${String(i)}`,
            seedPad,
          ]);
        }
      })();
      writer.run("PRAGMA cache_size = 2");
      writer.run("PRAGMA cache_spill = 2");
      writer.run("BEGIN IMMEDIATE");
      const updatePad = "y".repeat(4000);
      for (let i = 0; i < 40; i += 1) {
        writer.run("UPDATE meta SET value = ? WHERE key = ?", [
          updatePad,
          `hot_journal_probe_${String(i)}`,
        ]);
      }
      expect(existsSync(sourceJournal)).toBe(true);
      const journalHeader = readFileSync(sourceJournal).subarray(0, 4);
      expect(journalHeader).toEqual(Buffer.from([0xd9, 0xd5, 0x05, 0xf9]));
      copyFileSync(sourcePath, copyPath);
      copyFileSync(sourceJournal, copyJournal);
      writer.run("ROLLBACK");
    } finally {
      writer.close();
    }

    const bytesBefore = readFileSync(copyPath);
    chmodSync(copyPath, 0o444);
    chmodSync(copyJournal, 0o444);
    chmodSync(readOnlyFolder, 0o555);
    try {
      const read = readItemStore({
        storeId: firstStoreId,
        folder: readOnlyFolder,
        path: copyPath,
      });
      expect(read.kind).toBe("refused");
      if (read.kind === "refused") {
        expect(read.message).toContain("not writable");
      }
      expect(readFileSync(copyPath)).toEqual(bytesBefore);
    } finally {
      chmodSync(readOnlyFolder, 0o755);
      chmodSync(copyPath, 0o644);
      chmodSync(copyJournal, 0o644);
    }
  });
});
