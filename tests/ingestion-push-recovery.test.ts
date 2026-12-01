import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync } from "node:fs";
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
  storedIn,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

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
        expect([0, 3]).toContain(raced.exitCode);
        if (raced.exitCode === 3) {
          expect(raced.envelope.result.causeCode).toBe("DOMAIN_INGESTION_HELD");
          const retry = await runFixtureInProcess(stateHome, batchAArgs);
          expect(retry.kind === "envelope" && retry.exitCode === 0).toBe(true);
        }
      }
      const ids = storedIn(stateHome)
        .items.map((item) => item.id)
        .toSorted();
      expect(ids).toEqual(["from-a", "from-b"]);

      const freshHome = newStateHome();
      const spawnPush = (args: readonly string[]) =>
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
              XDG_STATE_HOME: freshHome,
              HOME: freshHome,
              FIXTURE_WIKI_INGESTION: "on",
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        );
      const p1 = spawnPush(batchAArgs);
      const p2 = spawnPush(batchBArgs);
      const [code1, code2] = await Promise.all([p1.exited, p2.exited]);
      if (code1 !== 0) {
        expect(runFixtureProcess(freshHome, batchAArgs).exitCode).toBe(0);
      }
      if (code2 !== 0) {
        expect(runFixtureProcess(freshHome, batchBArgs).exitCode).toBe(0);
      }
      expect(
        storedIn(freshHome)
          .items.map((item) => item.id)
          .toSorted(),
      ).toEqual(["from-a", "from-b"]);
    },
    testTimeoutForCommands(6),
  );

  test(
    "check 7: read-only store folder ends unconfirmed, state report names operationId and store, and retry heals and announces closed push",
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const batch = chatBatch([chatItem("heal-me")]);
      const args = pushArguments(wiki, batch);
      const folder = storeFolderIn(stateHome);
      mkdirSync(folder, { recursive: true });
      chmodSync(folder, 0o555);

      let failedOperationId: string;
      try {
        const failed = runFixtureProcess(stateHome, [...args, "--json"]);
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
        failedOperationId = String(entry?.["operationId"]);
        expect(entry?.["store"]).toBe(storePathIn(stateHome, firstStoreId));

        const reportPlain = runFixtureProcess(stateHome, ["state", "report"]);
        expect(reportPlain.exitCode).toBe(0);
        expect(reportPlain.stdout).toContain(failedOperationId);
        expect(reportPlain.stdout).toContain(
          storePathIn(stateHome, firstStoreId),
        );
        expect(reportPlain.stdout).toContain("push the same batch again");
      } finally {
        chmodSync(folder, 0o755);
      }

      const healedPlain = runFixtureProcess(stateHome, args);
      expect(healedPlain.exitCode).toBe(0);
      expect(healedPlain.stdout).toContain(
        "Stored the batch: 1 added, 0 revised, 0 unchanged.",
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
});
