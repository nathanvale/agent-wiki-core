import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  runFixtureCliProcess,
  startPausedFixtureProcess,
} from "./support/fixture-process.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  endedProcessOf,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  parseProcessJson,
  processEnding,
  pushArguments,
  runFixtureProcess,
  storedIn,
  storeExists,
  storeFolderIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import type { EndedProcess } from "./support/ingestion-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  runBoundedScriptAsync,
  testTimeoutForCommands,
} from "./support/wiki.ts";

type PausedFirstPush = Awaited<ReturnType<typeof startPausedFixtureProcess>>;

async function secondPushWhileFirstPaused(
  paused: PausedFirstPush,
  secondPush: () => Promise<EndedProcess>,
): Promise<{ readonly second: EndedProcess; readonly first: EndedProcess }> {
  try {
    const second = await secondPush();
    return { second, first: endedProcessOf(await paused.release()) };
  } catch (error) {
    await paused.stop();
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

describe("forced HELD and busy results under contention", () => {
  test(
    "a forced overlap with a held kernel state lock: a push while another push holds the kernel state lock is refused as held with nothing changed, and the holder completes",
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
          await holder.stop();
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
    "a forced overlap on BEGIN IMMEDIATE: an item-store writer while another connection holds BEGIN IMMEDIATE returns busy with nothing written, then commits on retry",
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
      let blocked: Awaited<ReturnType<typeof runBoundedScriptAsync>>;
      try {
        lockHolder.run("BEGIN IMMEDIATE");
        blocked = await runBoundedScriptAsync(
          "tests/fixtures/item-store-writer-cli.ts",
          [requestPath],
        );
      } finally {
        lockHolder.close();
      }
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
});
