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
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storedIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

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

    const failingStep: StoreUpgradeStep = {
      version: 2,
      apply: (database) => {
        database.run("CREATE TABLE trial_v2 (k TEXT PRIMARY KEY)");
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
      expect(afterFailed.value.formatVersion).toBe(1);
      expect(afterFailed.value.items.map((item) => item.id)).toEqual(["u-1"]);
    }

    const passingStep: StoreUpgradeStep = {
      version: 2,
      apply: (database) => {
        database.run("CREATE TABLE trial_v2 (k TEXT PRIMARY KEY)");
      },
    };
    const upgraded = upgradeItemStore(selection, [
      ...storeUpgradeSteps,
      passingStep,
    ]);
    expect(upgraded).toEqual({ kind: "ok", value: { formatVersion: 2 } });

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
    expect(storedIn(cleanHome).formatVersion).toBe(1);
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
    "probe 1: BEGIN IMMEDIATE contention under load across 6 concurrent real-process pushes loses no batch",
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

      const children = batches.map((args) =>
        Bun.spawn(
          [
            process.execPath,
            "run",
            join(root, "tests/fixtures/consumer-cli.ts"),
            ...args,
            "--json",
          ],
          {
            cwd: root,
            env: {
              ...process.env,
              XDG_STATE_HOME: stateHome,
              FIXTURE_WIKI_INGESTION: "on",
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        ),
      );

      const outcomes = await Promise.all(
        children.map(async (child, index) => {
          const exitCode = await child.exited;
          const stdout = await new Response(child.stdout).text();
          return { index, exitCode, stdout };
        }),
      );

      const heldIndices: number[] = [];
      for (const outcome of outcomes) {
        if (outcome.exitCode === 0) continue;
        expect(outcome.exitCode).toBe(3);
        const envelope = parseProcessEnvelope({
          exitCode: outcome.exitCode,
          stdout: outcome.stdout,
          stderr: "",
        });
        expect(envelope["result"]).toMatchObject({
          causeCode: "DOMAIN_INGESTION_HELD",
        });
        heldIndices.push(outcome.index);
      }

      for (const index of heldIndices) {
        const batchArgs = batches[index];
        if (batchArgs === undefined) continue;
        const retry = runFixtureProcess(stateHome, [...batchArgs, "--json"]);
        expect(retry.exitCode).toBe(0);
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
