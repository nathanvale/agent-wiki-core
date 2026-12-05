import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chatBatch, chatItem } from "./support/ingestion.ts";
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

function nextInteger(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1_664_525) + 1_013_904_223) >>> 0;
  return state.value;
}

function randomUuid(state: { value: number }): string {
  const part = (length: number): string => {
    let text = "";
    while (text.length < length) {
      text += nextInteger(state).toString(16).padStart(8, "0");
    }
    return text.slice(0, length);
  };
  return `${part(8)}-${part(4)}-4${part(3)}-a${part(3)}-${part(12)}`;
}

function writeWrongIdentityStore(
  storePath: string,
  wrongStoreId: string,
): void {
  const db = new Database(storePath, { create: true, readwrite: true });
  try {
    db.run("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    db.query("INSERT INTO meta (key, value) VALUES (?, ?)").run(
      "store_id",
      wrongStoreId,
    );
    db.query("INSERT INTO meta (key, value) VALUES (?, ?)").run(
      "fingerprint_algorithm",
      "1",
    );
    db.run("PRAGMA user_version = 2");
  } finally {
    db.close();
  }
}

function writeNewerFormatStore(storePath: string, formatVersion: number): void {
  const db = new Database(storePath, { create: true, readwrite: true });
  try {
    db.run(`PRAGMA user_version = ${String(formatVersion)}`);
  } finally {
    db.close();
  }
}

function writeMissingIdentityStore(storePath: string): void {
  const db = new Database(storePath, { create: true, readwrite: true });
  try {
    db.run("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)");
  } finally {
    db.close();
  }
}

type GeneratedFaultCase = {
  readonly label: string;
  readonly expectedCauseCode:
    | "DOMAIN_PRECONDITION_UNMET"
    | "DOMAIN_INGESTION_HELD";
  readonly expectedCausePattern: RegExp;
  readonly seedBeforePush: boolean;
  readonly injectInsideTransaction: (
    storeFolder: string,
    storePath: string,
  ) => () => void;
};

function generateInTransactionFaultCases(
  seed: number,
): readonly GeneratedFaultCase[] {
  const rng = { value: seed };
  const cases: GeneratedFaultCase[] = [];

  for (let round = 0; round < 3; round += 1) {
    const wrongId = randomUuid(rng);
    const newerVersion = 3 + (nextInteger(rng) % 50);
    const corruptText = `corrupt-bytes-${String(nextInteger(rng))}`;

    cases.push(
      {
        label: `round ${String(round)}: read-only folder (0555) with no store file`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /not writable/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder) => {
          mkdirSync(folder, { recursive: true });
          chmodSync(folder, 0o555);
          return () => {
            chmodSync(folder, 0o755);
          };
        },
      },
      {
        label: `round ${String(round)}: read-only store file (0444)`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /not writable/i,
        seedBeforePush: true,
        injectInsideTransaction: (_folder, storePath) => {
          chmodSync(storePath, 0o444);
          return () => {
            chmodSync(storePath, 0o644);
          };
        },
      },
      {
        label: `round ${String(round)}: wrong store ID (${wrongId})`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /another store ID/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder, storePath) => {
          mkdirSync(folder, { recursive: true });
          writeWrongIdentityStore(storePath, wrongId);
          return () => {};
        },
      },
      {
        label: `round ${String(round)}: missing store identity`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /no store identity/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder, storePath) => {
          mkdirSync(folder, { recursive: true });
          writeMissingIdentityStore(storePath);
          return () => {};
        },
      },
      {
        label: `round ${String(round)}: newer store format version (${String(newerVersion)})`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /newer than this core/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder, storePath) => {
          mkdirSync(folder, { recursive: true });
          writeNewerFormatStore(storePath, newerVersion);
          return () => {};
        },
      },
      {
        label: `round ${String(round)}: corrupt store bytes`,
        expectedCauseCode: "DOMAIN_PRECONDITION_UNMET",
        expectedCausePattern: /corrupt/i,
        seedBeforePush: false,
        injectInsideTransaction: (folder, storePath) => {
          mkdirSync(folder, { recursive: true });
          writeFileSync(storePath, corruptText);
          return () => {};
        },
      },
    );
  }

  return cases;
}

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
});
