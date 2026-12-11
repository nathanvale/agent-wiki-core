import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import type { FixtureStateHandle } from "./fixtures/consumer.ts";
import {
  runFixtureCliProcess,
  startPausedFixtureProcess,
} from "./support/fixture-process.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  endedProcessOf,
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  processEnding,
  pushArguments,
  readSqlReceipts,
  runCrashFixtureProcess,
  runFixtureInProcess,
  runFixtureProcess,
  runFixtureProcessAsync,
  secondStoreId,
  storedIn,
  storeExists,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import type { EndedProcess } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

async function readOperationScopeKeys(
  readHistory: FixtureStateHandle["history"],
  operationId: string,
): Promise<readonly string[]> {
  const record = await readHistory(operationId);
  expect(record.ok).toBe(true);
  if (!record.ok) {
    throw new Error(
      `Expected state history for ${operationId}, got ${record.reason}.`,
    );
  }
  return record.history.scope.resources.flatMap((resource) => resource.keys);
}

async function runFirstPushRaceRound(
  batchAArgs: readonly string[],
  batchBArgs: readonly string[],
): Promise<void> {
  const freshHome = newStateHome();
  const [run1, run2] = await Promise.all([
    runFixtureProcessAsync(freshHome, [...batchAArgs, "--json"], {
      extraEnv: { HOME: freshHome },
    }),
    runFixtureProcessAsync(freshHome, [...batchBArgs, "--json"], {
      extraEnv: { HOME: freshHome },
    }),
  ]);
  for (const [run, args] of [
    [run1, batchAArgs],
    [run2, batchBArgs],
  ] as const) {
    if (run.exitCode === 0) {
      expect(parseProcessEnvelope(run)["result"]).toMatchObject({
        causeCode: "SUCCESS_COMPLETED",
      });
    } else {
      expect(processEnding(run)).toMatchObject({
        exitCode: 3,
        signalCode: null,
      });
      expect(parseProcessEnvelope(run)["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_HELD",
        transactionState: "unchanged",
      });
      expect(
        processEnding(
          runFixtureProcess(freshHome, [...args, "--json"], {
            extraEnv: { HOME: freshHome },
          }),
        ),
      ).toMatchObject({ exitCode: 0, signalCode: null });
    }
  }
  expect(
    storedIn(freshHome)
      .items.map((item) => item.id)
      .toSorted(),
  ).toEqual(["from-a", "from-b"]);
}

type PausedFirstPush = Awaited<ReturnType<typeof startPausedFixtureProcess>>;

async function secondPushWhileFirstPaused(
  paused: PausedFirstPush,
  secondPush: () => Promise<EndedProcess>,
): Promise<{ readonly second: EndedProcess; readonly first: EndedProcess }> {
  try {
    const second = await secondPush();
    return { second, first: endedProcessOf(await paused.release()) };
  } catch (error) {
    paused.stop();
    throw error;
  }
}

const heldUnchanged = {
  exitCode: 3,
  result: {
    causeCode: "DOMAIN_INGESTION_HELD",
    transactionState: "unchanged",
  },
} as const;

const firstPushPauses = [
  {
    order: "before folder creation",
    pauseAt: "before-transaction",
    barrier: "paused before transaction",
    pathsAtPause: { stateFolder: false, storeFolder: false, storeFile: false },
    second: {
      exitCode: 0,
      result: {
        causeCode: "SUCCESS_COMPLETED",
        transactionState: "completed",
      },
    },
    storedBeforeRetry: ["from-a", "from-b"],
  },
  {
    order: "before store creation",
    pauseAt: "in-transaction",
    barrier: "paused in transaction",
    pathsAtPause: { stateFolder: true, storeFolder: false, storeFile: false },
    second: heldUnchanged,
    storedBeforeRetry: ["from-a"],
  },
  {
    order: "inside the transaction",
    pauseAt: "after-store-write",
    barrier: "paused after store write",
    pathsAtPause: { stateFolder: true, storeFolder: true, storeFile: true },
    second: heldUnchanged,
    storedBeforeRetry: ["from-a"],
  },
] as const;

describe("forced first-push race on a new item store", () => {
  for (const pause of firstPushPauses) {
    test(
      `first push paused ${pause.order}: the second push ends ${pause.second.result.causeCode}, the first completes, and a retry stores both`,
      async () => {
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        const env = { XDG_STATE_HOME: stateHome, HOME: stateHome };
        const batchAArgs = [
          ...pushArguments(wiki, chatBatch([chatItem("from-a")])),
          "--json",
        ];
        const batchBArgs = [
          ...pushArguments(wiki, chatBatch([chatItem("from-b")])),
          "--json",
        ];
        const paused = await startPausedFixtureProcess({
          script: "crash-consumer-cli.ts",
          argv: batchAArgs,
          env: {
            ...env,
            FIXTURE_CRASH_AT: "never",
            FIXTURE_PAUSE_AT: pause.pauseAt,
          },
          barrier: pause.barrier,
        });
        const pathsAtPause = {
          stateFolder: existsSync(join(stateHome, "fixture-wiki")),
          storeFolder: existsSync(storeFolderIn(stateHome)),
          storeFile: storeExists(stateHome),
        };
        const { second, first } = await secondPushWhileFirstPaused(
          paused,
          async () =>
            endedProcessOf(
              await runFixtureCliProcess({
                script: "consumer-cli.ts",
                argv: batchBArgs,
                env: { ...env, FIXTURE_WIKI_INGESTION: "on" },
              }),
            ),
        );

        expect(pathsAtPause).toEqual(pause.pathsAtPause);
        expect(processEnding(second)).toMatchObject({
          exitCode: pause.second.exitCode,
          signalCode: null,
        });
        expect(parseProcessEnvelope(second)["result"]).toMatchObject(
          pause.second.result,
        );
        expect(processEnding(first)).toMatchObject({
          exitCode: 0,
          signalCode: null,
        });
        expect(parseProcessEnvelope(first)["result"]).toMatchObject({
          causeCode: "SUCCESS_COMPLETED",
          transactionState: "completed",
        });
        expect(
          storedIn(stateHome)
            .items.map((item) => item.id)
            .toSorted(),
        ).toEqual([...pause.storedBeforeRetry]);

        const retry = runFixtureProcess(stateHome, batchBArgs, {
          extraEnv: { HOME: stateHome },
        });
        expect(processEnding(retry)).toMatchObject({
          exitCode: 0,
          signalCode: null,
        });
        expect(
          storedIn(stateHome)
            .items.map((item) => item.id)
            .toSorted(),
        ).toEqual(["from-a", "from-b"]);
      },
      testTimeoutForCommands(4),
    );
  }
});

describe("spec B checks 4 and 7: concurrent races, read-only store recovery, state report and unresolvable state", () => {
  test(
    "check 4: concurrent push injected between checks and lock loses neither batch, and two first pushes racing on a new store both end stored",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const batchA = chatBatch([chatItem("from-a")]);
      const batchB = chatBatch([chatItem("from-b")]);
      const batchAArgs = pushArguments(wiki, batchA);
      const batchBArgs = pushArguments(wiki, batchB);

      const raced = await runFixtureInProcess(stateHome, batchAArgs, {
        stateHandle: (state) => ({
          descriptor: state.descriptor,
          report: state.report,
          history: state.history,
          transaction: async (context, declaration, work) => {
            const other = runFixtureProcess(stateHome, [
              ...batchBArgs,
              "--json",
            ]);
            expect(other.exitCode).toBe(0);
            return state.transaction(context, declaration, work);
          },
        }),
      });
      expect(raced.kind).toBe("envelope");
      if (raced.kind === "envelope") {
        expect({
          exitCode: raced.exitCode,
          causeCode: raced.envelope.result.causeCode,
          message: raced.envelope.message,
        }).toMatchObject({ exitCode: 0, causeCode: "SUCCESS_COMPLETED" });
      }
      const ids = storedIn(stateHome)
        .items.map((item) => item.id)
        .toSorted();
      expect(ids).toEqual(["from-a", "from-b"]);

      await runFirstPushRaceRound(batchAArgs, batchBArgs);
    },
    testTimeoutForCommands(6),
  );

  test(
    "check 7: unconfirmed receipt read-back ends unconfirmed, state report names operationId and store, and retry heals and announces closed push",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const batch = chatBatch([chatItem("heal-me")]);
      const args = pushArguments(wiki, batch);

      const failed = runFixtureProcess(stateHome, [...args, "--json"], {
        extraEnv: { FIXTURE_WIKI_UNCONFIRMED_READBACK: "1" },
      });
      expect(failed.exitCode).toBe(3);
      const envelope = parseProcessEnvelope(failed);
      expect(envelope["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
        outcome: "failed",
        transactionState: "unknown",
      });

      const reportJson = runFixtureProcess(stateHome, [
        "state",
        "report",
        "--json",
      ]);
      expect(reportJson.exitCode).toBe(0);
      const reportEnvelope = parseProcessEnvelope(reportJson);
      const result = readObject(reportEnvelope["result"], "result", (r) => r);
      const data = readObject(result["data"], "data", (r) => r);
      const rawUnfinished = Array.isArray(data["unfinished"])
        ? data["unfinished"]
        : [];
      const unfinished = rawUnfinished.map((e) =>
        readObject(e, "entry", (r) => r),
      );
      expect(unfinished).toHaveLength(1);
      const entry = unfinished[0];
      const failedOperationId = String(entry?.["operationId"]);
      expect(entry?.["store"]).toBe(storePathIn(stateHome, firstStoreId));

      const reportPlain = runFixtureProcess(stateHome, ["state", "report"]);
      expect(reportPlain.exitCode).toBe(0);
      expect(reportPlain.stdout).toContain(failedOperationId);
      expect(reportPlain.stdout).toContain(
        storePathIn(stateHome, firstStoreId),
      );
      expect(reportPlain.stdout).toContain("push the same batch again");

      const healedPlain = runFixtureProcess(stateHome, args);
      expect(healedPlain.exitCode).toBe(0);
      expect(healedPlain.stdout).toContain(
        "Nothing new: all 1 item was already stored.",
      );
      expect(healedPlain.stdout).toContain(failedOperationId);
      expect(healedPlain.stdout).toContain("Closed earlier unfinished push");

      const reportAfter = runFixtureProcess(stateHome, [
        "state",
        "report",
        "--json",
      ]);
      expect(reportAfter.exitCode).toBe(0);
      const afterEnv = parseProcessEnvelope(reportAfter);
      expect(afterEnv["result"]).toMatchObject({
        data: { unfinished: [] },
      });
      expect(storedIn(stateHome).items).toHaveLength(1);
    },
    testTimeoutForCommands(5),
  );

  test(
    "check 7b: with no resolvable state folder, both ingestion-batch push and state report refuse",
    () => {
      const wiki = ingestionWiki();
      const pushRun = runFixtureProcess(null, [
        ...pushArguments(wiki, chatBatch()),
        "--json",
      ]);
      expect(pushRun.exitCode).toBe(3);
      expect(parseProcessEnvelope(pushRun)["result"]).toMatchObject({
        causeCode: "DOMAIN_PRECONDITION_UNMET",
      });

      const reportRun = runFixtureProcess(null, ["state", "report", "--json"]);
      expect(reportRun.exitCode).toBe(3);
      expect(parseProcessEnvelope(reportRun)["result"]).toMatchObject({
        causeCode: "DOMAIN_PRECONDITION_UNMET",
      });
    },
    testTimeoutForCommands(2),
  );

  test(
    "crashed first push after pages reach the store file and before commit heals on the very next push without refusal",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const batch = chatBatch([chatItem("after-spill-crash")]);
      const args = pushArguments(wiki, batch);
      const storePath = storePathIn(stateHome, firstStoreId);

      const crashed = runCrashFixtureProcess(
        stateHome,
        args,
        "pages-written-before-commit",
      );
      expect(crashed.killed).toBe(true);
      expect(statSync(storePath).size).toBeGreaterThan(0);
      expect(existsSync(`${storePath}-journal`)).toBe(true);

      const healed = runFixtureProcess(stateHome, args);
      expect(healed.exitCode).toBe(0);
      expect(healed.stdout).toContain(
        "Stored the batch: 1 added, 0 revised, 0 unchanged.",
      );
      expect(healed.stdout).toContain("Closed earlier unfinished push");
      expect(existsSync(`${storePath}-journal`)).toBe(false);

      const contents = storedIn(stateHome);
      expect(contents.items.map((item) => item.id)).toEqual([
        "after-spill-crash",
      ]);
      expect(contents.receipts).toHaveLength(1);
    },
    testTimeoutForCommands(3),
  );

  test(
    "state home inside the wiki root or via a symlink into it refuses both ingestion-batch push and state report without writing inside the wiki",
    () => {
      const wiki = ingestionWiki();
      const beforeEntries = readdirSync(wiki).toSorted();
      const directStateHome = join(wiki, ".state");
      const linkParent = testFolder("state-link-");
      const linkedSubfolderStateHome = join(linkParent, "state-into-wiki");
      const linkedWikiRootStateHome = join(linkParent, "wiki-root-link");
      symlinkSync(directStateHome, linkedSubfolderStateHome);
      symlinkSync(wiki, linkedWikiRootStateHome);

      const batchArgs = pushArguments(wiki, chatBatch([chatItem("no-leak")]));

      for (const stateHome of [
        directStateHome,
        linkedSubfolderStateHome,
        linkedWikiRootStateHome,
      ]) {
        const pushRun = runFixtureProcess(stateHome, batchArgs);
        expect(pushRun.exitCode).toBe(3);
        const pushLines = pushRun.stderr
          .trim()
          .split("\n")
          .filter((line) => line.length > 0);
        expect(pushLines).toHaveLength(1);
        expect(pushLines[0]).toContain("[DOMAIN_PRECONDITION_UNMET]");
        expect(pushLines[0]).toContain("wiki");
        expect(pushLines[0]).toContain("Repair:");

        const reportRun = runFixtureProcess(stateHome, ["state", "report"]);
        expect(reportRun.exitCode).toBe(3);
        const reportLines = reportRun.stderr
          .trim()
          .split("\n")
          .filter((line) => line.length > 0);
        expect(reportLines).toHaveLength(1);
        expect(reportLines[0]).toContain("[DOMAIN_PRECONDITION_UNMET]");
        expect(reportLines[0]).toContain("wiki");
        expect(reportLines[0]).toContain("Repair:");

        expect(existsSync(directStateHome)).toBe(false);
        expect(readdirSync(wiki).toSorted()).toEqual(beforeEntries);
      }
    },
    testTimeoutForCommands(5),
  );

  test(
    "first push creating the item store folder holds a racing second push across store IDs without reporting unresolved",
    async () => {
      const storeIds = [
        firstStoreId,
        secondStoreId,
        "33333333-3333-4333-a333-333333333333",
        "44444444-4444-4444-b444-444444444444",
      ] as const;

      for (const storeId of storeIds) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki({ storeId });
        const batchAArgs = pushArguments(wiki, chatBatch([chatItem("from-a")]));
        const batchBArgs = pushArguments(wiki, chatBatch([chatItem("from-b")]));

        let secondPush: ReturnType<typeof runFixtureProcess> | null = null;
        const capturedState: {
          history: FixtureStateHandle["history"] | null;
        } = { history: null };
        const firstPush = await runFixtureInProcess(stateHome, batchAArgs, {
          stateHandle: (state) => {
            capturedState.history = state.history;
            return {
              descriptor: state.descriptor,
              report: state.report,
              history: state.history,
              transaction: (context, declaration, work) =>
                state.transaction(
                  context,
                  declaration,
                  async (tx, published) => {
                    await work(tx, published);
                    secondPush = runFixtureProcess(
                      stateHome,
                      [...batchBArgs, "--json"],
                      { extraEnv: { HOME: stateHome } },
                    );
                  },
                ),
            };
          },
        });

        expect(firstPush.kind).toBe("envelope");
        if (firstPush.kind === "envelope") {
          expect(firstPush.exitCode).toBe(0);
          expect(firstPush.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
        }

        const retry = runFixtureProcess(stateHome, [...batchBArgs, "--json"], {
          extraEnv: { HOME: stateHome },
        });
        expect(retry.exitCode).toBe(0);
        expect(
          storedIn(stateHome, storeId)
            .items.map((item) => item.id)
            .toSorted(),
        ).toEqual(["from-a", "from-b"]);

        const receipts = readSqlReceipts(storePathIn(stateHome, storeId));
        expect(receipts).toHaveLength(2);
        const firstReceipt = receipts[0];
        const retryReceipt = receipts[1];
        expect(firstReceipt).toBeDefined();
        expect(retryReceipt).toBeDefined();
        expect(capturedState.history).not.toBeNull();
        if (
          firstReceipt !== undefined &&
          retryReceipt !== undefined &&
          capturedState.history !== null
        ) {
          const firstKeys = await readOperationScopeKeys(
            capturedState.history,
            firstReceipt.operation_id,
          );
          const retryKeys = await readOperationScopeKeys(
            capturedState.history,
            retryReceipt.operation_id,
          );
          const sharedKeys = firstKeys.filter((key) => retryKeys.includes(key));
          expect(sharedKeys.length).toBeGreaterThan(0);
          expect(sharedKeys).toContain(`key:${storeId}`);
        }

        expect(secondPush).not.toBeNull();
        if (secondPush !== null) {
          const observedSecond: ReturnType<typeof runFixtureProcess> =
            secondPush;
          expect(observedSecond.exitCode).toBe(3);
          expect(parseProcessEnvelope(observedSecond)["result"]).toMatchObject({
            causeCode: "DOMAIN_INGESTION_HELD",
            transactionState: "unchanged",
          });
        }
      }
    },
    testTimeoutForCommands(8),
  );

  test(
    "two first pushes racing freely on a new item store lose no batch across repeated runs",
    async () => {
      const rounds = 20;
      const wiki = ingestionWiki();
      const batchAArgs = pushArguments(wiki, chatBatch([chatItem("from-a")]));
      const batchBArgs = pushArguments(wiki, chatBatch([chatItem("from-b")]));

      for (let round = 0; round < rounds; round += 1) {
        await runFirstPushRaceRound(batchAArgs, batchBArgs);
      }
    },
    testTimeoutForCommands(60),
  );
});
