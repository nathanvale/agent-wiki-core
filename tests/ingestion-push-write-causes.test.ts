import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  dropReceiptsColumn,
  dropStoreTable,
  generateInTransactionFaultCases,
} from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
  storedIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const pushWriteSeed = 212_042;

describe("spec B check 7: push failures inside the store write name their own cause and repair", () => {
  test(
    "read-only store folder (0555) with no store file ends on its own cause with a repair line and no unfinished push",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const batch = chatBatch([chatItem("readonly-folder-item")]);
      const args = pushArguments(wiki, batch);
      const folder = storeFolderIn(stateHome);
      mkdirSync(folder, { recursive: true });
      chmodSync(folder, 0o555);

      try {
        const failed = runFixtureProcess(stateHome, [...args, "--json"]);
        expect(failed.exitCode).toBe(3);
        const envelope = parseProcessEnvelope(failed);
        expect(envelope["result"]).toMatchObject({
          causeCode: "DOMAIN_PRECONDITION_UNMET",
          outcome: "refused",
          transactionState: "unchanged",
        });
        const message = String(envelope["message"]);
        expect(message).toMatch(/not writable/i);
        expect(message).toContain("Repair:");
        expect(message).not.toContain("push the same batch again");

        const report = runFixtureProcess(stateHome, [
          "state",
          "report",
          "--json",
        ]);
        expect(report.exitCode).toBe(0);
        const reportResult = readObject(
          parseProcessEnvelope(report)["result"],
          "result",
          (record) => record,
        );
        expect(reportResult["data"]).toMatchObject({ unfinished: [] });
      } finally {
        chmodSync(folder, 0o755);
      }

      const recovered = runFixtureProcess(stateHome, args);
      expect(recovered.exitCode).toBe(0);
      expect(storedIn(stateHome).items.map((item) => item.id)).toEqual([
        "readonly-folder-item",
      ]);
    },
    testTimeoutForCommands(4),
  );

  test(
    `generated in-transaction write-failure class (seed ${String(pushWriteSeed)}): every store failure names its own cause and repair instead of unconfirmed`,
    async () => {
      const cases = generateInTransactionFaultCases(pushWriteSeed);
      for (const entry of cases) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        const folder = storeFolderIn(stateHome);
        const storePath = storePathIn(stateHome, firstStoreId);

        if (entry.seedBeforePush) {
          const seeded = await runFixtureInProcess(
            stateHome,
            pushArguments(wiki, chatBatch([chatItem("seed-item")])),
          );
          expect(seeded.kind === "envelope" && seeded.exitCode === 0).toBe(
            true,
          );
        }

        const args = pushArguments(wiki, chatBatch([chatItem("fault-item")]));
        let cleanup: () => void = () => {};
        let outcome: Awaited<ReturnType<typeof runFixtureInProcess>>;
        try {
          outcome = await runFixtureInProcess(stateHome, args, {
            stateHandle: (state) => ({
              descriptor: state.descriptor,
              report: state.report,
              history: state.history,
              transaction: (context, declaration, work) =>
                state.transaction(
                  context,
                  declaration,
                  async (transaction, published) => {
                    cleanup = entry.injectInsideTransaction(folder, storePath);
                    await work(transaction, published);
                  },
                ),
            }),
          });
        } finally {
          cleanup();
        }

        expect(outcome.kind, entry.label).toBe("envelope");
        if (outcome.kind !== "envelope") continue;
        expect(outcome.exitCode, entry.label).toBe(3);
        expect(outcome.envelope.result.causeCode, entry.label).toBe(
          entry.expectedCauseCode,
        );
        expect(outcome.envelope.result.transactionState, entry.label).toBe(
          "unchanged",
        );
        expect(outcome.envelope.message, entry.label).toMatch(
          entry.expectedCausePattern,
        );
        expect(outcome.envelope.message, entry.label).toContain("Repair:");
        expect(outcome.envelope.message, entry.label).not.toContain(
          "push the same batch again",
        );
      }
    },
    testTimeoutForCommands(12),
  );

  test(
    "store held by a section write ends as HELD via the kernel item-store lock and via SQLite busy timeout",
    async () => {
      const lockStateHome = newStateHome();
      const lockWiki = ingestionWiki();
      const seedRun = await runFixtureInProcess(
        lockStateHome,
        pushArguments(lockWiki, chatBatch([chatItem("seed-for-section")])),
      );
      expect(seedRun.kind === "envelope" && seedRun.exitCode === 0).toBe(true);

      let pushedWhileSectionHeld: ReturnType<typeof runFixtureProcess> | null =
        null;
      const sectionRun = await runFixtureInProcess(
        lockStateHome,
        [
          "fixture-block",
          "put",
          "--wiki",
          lockWiki,
          "--record",
          "person_ada_example",
          "--section",
          "Overview",
          "--key",
          "Standing facts",
          "--plain",
          "### Standing facts\n- Held during push",
        ],
        {
          stateHandle: (state) => ({
            descriptor: state.descriptor,
            report: state.report,
            history: state.history,
            transaction: (context, declaration, work) =>
              state.transaction(
                context,
                declaration,
                async (transaction, published) => {
                  pushedWhileSectionHeld = runFixtureProcess(lockStateHome, [
                    ...pushArguments(
                      lockWiki,
                      chatBatch([chatItem("during-section-write")]),
                    ),
                    "--json",
                  ]);
                  await work(transaction, published);
                },
              ),
          }),
        },
      );
      expect(sectionRun.kind === "envelope" && sectionRun.exitCode === 0).toBe(
        true,
      );
      expect(pushedWhileSectionHeld).not.toBeNull();
      if (pushedWhileSectionHeld !== null) {
        const heldRun: ReturnType<typeof runFixtureProcess> =
          pushedWhileSectionHeld;
        expect(heldRun.exitCode).toBe(3);
        const heldEnvelope = parseProcessEnvelope(heldRun);
        expect(heldEnvelope["result"]).toMatchObject({
          causeCode: "DOMAIN_INGESTION_HELD",
          outcome: "refused",
          transactionState: "unchanged",
        });
        expect(String(heldEnvelope["message"])).toContain("Repair:");
        expect(String(heldEnvelope["message"])).not.toContain(
          "push the same batch again",
        );
      }

      const busyStateHome = newStateHome();
      const busyWiki = ingestionWiki();
      const busySeed = await runFixtureInProcess(
        busyStateHome,
        pushArguments(busyWiki, chatBatch([chatItem("seed-for-busy")])),
      );
      expect(busySeed.kind === "envelope" && busySeed.exitCode === 0).toBe(
        true,
      );
      const storePath = storePathIn(busyStateHome, firstStoreId);
      const holder = new Database(storePath, {
        create: false,
        readwrite: true,
      });
      holder.run("BEGIN IMMEDIATE");
      try {
        const busyOutcome = await runFixtureInProcess(
          busyStateHome,
          pushArguments(busyWiki, chatBatch([chatItem("while-sqlite-busy")])),
        );
        expect(busyOutcome.kind).toBe("envelope");
        if (busyOutcome.kind === "envelope") {
          expect(busyOutcome.exitCode).toBe(3);
          expect(busyOutcome.envelope.result.causeCode).toBe(
            "DOMAIN_INGESTION_HELD",
          );
          expect(busyOutcome.envelope.result.transactionState).toBe(
            "unchanged",
          );
          expect(busyOutcome.envelope.message).toMatch(/busy/i);
          expect(busyOutcome.envelope.message).toContain("Repair:");
          expect(busyOutcome.envelope.message).not.toContain(
            "push the same batch again",
          );
        }
      } finally {
        holder.run("ROLLBACK");
        holder.close();
      }
    },
    testTimeoutForCommands(8),
  );

  test(
    "only a receipt that truly cannot be read back ends as DOMAIN_INGESTION_UNCONFIRMED",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const args = pushArguments(wiki, chatBatch([chatItem("unconfirmed-1")]));
      const outcome = await runFixtureInProcess(stateHome, args, {
        stateHandle: (state) => ({
          descriptor: state.descriptor,
          report: state.report,
          history: state.history,
          transaction: (context, declaration, work) =>
            state.transaction(context, declaration, (transaction, published) =>
              work(
                {
                  record: (effect, operation) =>
                    transaction.record(effect, operation, () =>
                      Promise.resolve(false),
                    ),
                },
                published,
              ),
            ),
        }),
      });
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind === "envelope") {
        expect(outcome.exitCode).toBe(3);
        expect(outcome.envelope.result.causeCode).toBe(
          "DOMAIN_INGESTION_UNCONFIRMED",
        );
        expect(outcome.envelope.result.outcome).toBe("failed");
        expect(outcome.envelope.result.transactionState).toBe("unknown");
        expect(outcome.envelope.message).toContain("push the same batch again");
        expect(outcome.envelope.message).toContain("Repair:");
      }
      expect(join(storeFolderIn(stateHome), `${firstStoreId}.sqlite`)).toBe(
        storePathIn(stateHome, firstStoreId),
      );
    },
    testTimeoutForCommands(4),
  );

  test(
    "store with intact identity and format version but missing required table or column refuses unchanged with no unfinished push",
    () => {
      const cases = [
        {
          label: "missing revisions table",
          damage: (storePath: string) => {
            dropStoreTable(storePath, "revisions");
          },
          expectedPattern: /missing required table "revisions"/i,
        },
        {
          label: "missing receipts.highest_arrival column",
          damage: (storePath: string) => {
            dropReceiptsColumn(storePath);
          },
          expectedPattern: /missing required column "highest_arrival"/i,
        },
      ] as const;

      for (const entry of cases) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        const seed = runFixtureProcess(
          stateHome,
          pushArguments(wiki, chatBatch([chatItem("seed-schema-item")])),
        );
        expect(seed.exitCode, entry.label).toBe(0);

        entry.damage(storePathIn(stateHome, firstStoreId));

        const failed = runFixtureProcess(stateHome, [
          ...pushArguments(wiki, chatBatch([chatItem("after-damage-item")])),
          "--json",
        ]);
        expect(failed.exitCode, entry.label).toBe(3);
        const envelope = parseProcessEnvelope(failed);
        expect(envelope["result"], entry.label).toMatchObject({
          causeCode: "DOMAIN_PRECONDITION_UNMET",
          outcome: "refused",
          transactionState: "unchanged",
        });
        const message = String(envelope["message"]);
        expect(message, entry.label).toMatch(entry.expectedPattern);
        expect(message, entry.label).toContain("Repair:");
        expect(message, entry.label).not.toContain("push the same batch again");

        const report = runFixtureProcess(stateHome, [
          "state",
          "report",
          "--json",
        ]);
        expect(report.exitCode, entry.label).toBe(0);
        const reportResult = readObject(
          parseProcessEnvelope(report)["result"],
          "result",
          (record) => record,
        );
        expect(reportResult["data"], entry.label).toMatchObject({
          unfinished: [],
        });
      }
    },
    testTimeoutForCommands(6),
  );

  test(
    "fault injected after the store check and before the recorded write cannot turn push into DOMAIN_INGESTION_UNCONFIRMED",
    async () => {
      for (const seedExisting of [true, false] as const) {
        const label = seedExisting
          ? "existing store check-to-write gap"
          : "new store check-to-write gap";
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        const storePath = storePathIn(stateHome, firstStoreId);

        if (seedExisting) {
          const seed = await runFixtureInProcess(
            stateHome,
            pushArguments(wiki, chatBatch([chatItem("seed-gap-item")])),
          );
          expect(seed.kind === "envelope" && seed.exitCode === 0, label).toBe(
            true,
          );
        }

        const itemId = seedExisting ? "gap-item" : "new-store-gap-item";
        let rivalLocked = false;
        const outcome = await runFixtureInProcess(
          stateHome,
          pushArguments(wiki, chatBatch([chatItem(itemId)])),
          {
            stateHandle: (state) => ({
              descriptor: state.descriptor,
              report: state.report,
              history: state.history,
              transaction: (context, declaration, work) =>
                state.transaction(
                  context,
                  declaration,
                  (transaction, published) =>
                    work(
                      {
                        record: async (effect, operation, readBack) => {
                          mkdirSync(storeFolderIn(stateHome), {
                            recursive: true,
                          });
                          const rival = new Database(storePath, {
                            create: true,
                            readwrite: true,
                          });
                          try {
                            try {
                              rival.run("BEGIN IMMEDIATE");
                              rivalLocked = true;
                            } catch {
                              rivalLocked = false;
                            }
                            return await transaction.record(
                              effect,
                              operation,
                              readBack,
                            );
                          } finally {
                            if (rivalLocked) rival.run("ROLLBACK");
                            rival.close();
                          }
                        },
                      },
                      published,
                    ),
                ),
            }),
          },
        );

        expect(outcome.kind, label).toBe("envelope");
        if (outcome.kind !== "envelope") continue;
        expect(outcome.envelope.result.causeCode, label).toBe(
          "SUCCESS_COMPLETED",
        );
        expect(outcome.envelope.result.transactionState, label).toBe(
          "completed",
        );
        expect(outcome.exitCode, label).toBe(0);
        expect(rivalLocked, label).toBe(false);

        const report = runFixtureProcess(stateHome, [
          "state",
          "report",
          "--json",
        ]);
        expect(report.exitCode, label).toBe(0);
        const reportResult = readObject(
          parseProcessEnvelope(report)["result"],
          "result",
          (record) => record,
        );
        expect(reportResult["data"], label).toMatchObject({ unfinished: [] });
        expect(
          storedIn(stateHome).items.map((item) => item.id),
          label,
        ).toContain(itemId);
      }
    },
    testTimeoutForCommands(8),
  );
});
