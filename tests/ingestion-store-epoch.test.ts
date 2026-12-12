import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { wikiCoreCauses } from "agent-wiki-core/commands";
import { envelopeData, processEnvelopeData } from "./support/ingestion-plan.ts";
import { setStoreEpochForTest } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  planArguments,
  pushArguments,
  runFixtureInProcess,
  runFixtureProcess,
  storePathIn,
  writeBatchFile,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

function chatBatch(
  id: string,
  options: {
    readonly storeEpoch?: number;
    readonly retractions?: readonly {
      readonly id: string;
      readonly record: string;
    }[];
  } = {},
) {
  return {
    version: 1,
    source: "chat",
    window: { from: "2026-04-01T00:00:00Z", through: "2026-04-10T00:00:00Z" },
    records: ["person_ada_example"],
    items: [
      {
        id,
        kind: "interaction",
        record: "person_ada_example",
        locator: `chat:${id}`,
        occurred: "2026-04-02T10:00:00Z",
        channel: "direct",
      },
    ],
    ...(options.storeEpoch === undefined
      ? {}
      : { storeEpoch: options.storeEpoch }),
    ...(options.retractions === undefined
      ? {}
      : { retractions: options.retractions }),
  };
}

describe("spec G check 8: epoch fencing", () => {
  test("wikiCoreCauses declares DOMAIN_INGESTION_EPOCH_STALE with carriesData true and guidance next", () => {
    const causes: Record<string, unknown> = wikiCoreCauses;
    expect(causes["DOMAIN_INGESTION_EPOCH_STALE"]).toMatchObject({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "next",
      carriesData: true,
    });
  });

  test(
    "against a store at epoch 1, mismatched batches are refused with DOMAIN_INGESTION_EPOCH_STALE and plain stderr while matching epoch 1 succeeds across push, plan, and summary",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
        },
      });
      const seedPush = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, chatBatch("seed-epoch-0")),
      );
      expect(seedPush).toMatchObject({ kind: "envelope", exitCode: 0 });

      const storePath = storePathIn(stateHome, firstStoreId);
      setStoreEpochForTest(storePath, 1);
      const bytesBeforeRefusals = readFileSync(storePath);

      const mismatchedEpochs: readonly (number | undefined)[] = [
        undefined,
        0,
        2,
        5,
        19,
      ];
      for (const candidateEpoch of mismatchedEpochs) {
        const batchPath = writeBatchFile(
          chatBatch(`stale-${String(candidateEpoch ?? "omitted")}`, {
            ...(candidateEpoch === undefined
              ? {}
              : { storeEpoch: candidateEpoch }),
          }),
        );
        const refused = await runFixtureInProcess(
          stateHome,
          pushArguments(wiki, batchPath),
        );
        expect(refused.kind).toBe("envelope");
        if (refused.kind !== "envelope") return;
        expect(refused.exitCode, refused.envelope.message).toBe(3);
        expect(refused.envelope.result.causeCode).toBe(
          "DOMAIN_INGESTION_EPOCH_STALE",
        );
        expect(refused.envelope.result.data).toEqual({ storeEpoch: 1 });
        expect(refused.envelope.message).toMatch(/erasure/i);
        expect(refused.envelope.message).toMatch(/re-export/i);
        expect(readFileSync(storePath)).toEqual(bytesBeforeRefusals);
      }

      const stalePlainBatchPath = writeBatchFile(
        chatBatch("stale-plain-0", { storeEpoch: 0 }),
      );
      const stalePlainProc = runFixtureProcess(
        stateHome,
        pushArguments(wiki, stalePlainBatchPath),
      );
      expect(stalePlainProc.exitCode, stalePlainProc.stderr).toBe(3);
      expect(stalePlainProc.stderr).toMatch(/erasure/i);
      expect(stalePlainProc.stderr).toMatch(/re-export/i);
      expect(stalePlainProc.stderr).toContain("DOMAIN_INGESTION_EPOCH_STALE");
      expect(readFileSync(storePath)).toEqual(bytesBeforeRefusals);

      const stalePlanJson = envelopeData(
        await runFixtureInProcess(
          stateHome,
          planArguments(wiki, stalePlainBatchPath),
        ),
      );
      expect(stalePlanJson["wouldRefuse"]).toBe(true);
      expect(stalePlanJson["reason"]).toBe("epoch-stale");
      expect(stalePlanJson["storeEpoch"]).toBe(1);

      const stalePlanPlain = runFixtureProcess(
        stateHome,
        planArguments(wiki, stalePlainBatchPath),
      );
      expect(stalePlanPlain.exitCode, stalePlanPlain.stderr).toBe(0);
      expect(stalePlanPlain.stderr).toBe("");
      expectPlainCovers(stalePlanJson, stalePlanPlain.stdout, {
        omit: ["wouldRefuse"],
        allowPlainLines: [/^Would refuse the batch/, /^Repair:/],
        context: "ingestion-batch plan epoch-stale plain",
      });

      const epoch1BatchPath = writeBatchFile(
        chatBatch("epoch-1-item", {
          storeEpoch: 1,
          retractions: [{ id: "seed-epoch-0", record: "person_ada_example" }],
        }),
      );
      const epoch1Plan = envelopeData(
        await runFixtureInProcess(
          stateHome,
          planArguments(wiki, epoch1BatchPath),
        ),
      );
      expect(epoch1Plan["wouldRefuse"]).toBe(false);
      expect(epoch1Plan["storeEpoch"]).toBe(1);
      expect(epoch1Plan["wouldRetract"]).toBe(1);
      expect(epoch1Plan["retractionsUnchanged"]).toBe(0);

      const epoch1PushProc = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, epoch1BatchPath),
        "--json",
      ]);
      const epoch1Push = processEnvelopeData(epoch1PushProc);
      expect(epoch1Push["storeEpoch"]).toBe(1);
      expect(epoch1Push["retracted"]).toBe(1);

      const summaryOutcome = await runFixtureInProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(summaryOutcome.kind).toBe("envelope");
      if (summaryOutcome.kind !== "envelope") return;
      expect(summaryOutcome.exitCode, summaryOutcome.envelope.message).toBe(0);
      const summary = readObject(
        summaryOutcome.envelope.result.data,
        "summary.data",
        (record) => record,
      );
      expect(summary["storeEpoch"]).toBe(1);
    },
    testTimeoutForCommands(5),
  );

  test(
    "in-transaction epoch recheck refuses a batch when storeEpoch advances after the pre-lock check",
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({
        notes: {
          "wiki/people/ada-example.md": personNote(
            "person_ada_example",
            "Ada Example",
          ),
        },
      });
      const seed = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, chatBatch("race-seed")),
      );
      expect(seed).toMatchObject({ kind: "envelope", exitCode: 0 });

      const storePath = storePathIn(stateHome, firstStoreId);
      let bumped = false;
      const raced = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, chatBatch("race-item-0", { storeEpoch: 0 })),
        {
          stateHandle: (state) => ({
            descriptor: state.descriptor,
            report: state.report,
            history: state.history,
            transaction: (context, declaration, work) =>
              state.transaction(
                context,
                declaration,
                (transaction, published) => {
                  if (!bumped) {
                    setStoreEpochForTest(storePath, 1);
                    bumped = true;
                  }
                  return work(transaction, published);
                },
              ),
          }),
        },
      );
      expect(bumped).toBe(true);
      expect(raced.kind).toBe("envelope");
      if (raced.kind !== "envelope") return;
      expect(raced.exitCode, raced.envelope.message).toBe(3);
      expect(raced.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_EPOCH_STALE",
      );
      expect(raced.envelope.result.data).toEqual({ storeEpoch: 1 });
      expect(raced.envelope.result.transactionState).toBe("unchanged");

      const report = await runFixtureInProcess(stateHome, ["state", "report"]);
      expect(report.kind).toBe("envelope");
      if (report.kind !== "envelope") return;
      const reportData = readObject(
        report.envelope.result.data,
        "stateReport.data",
        (record) => record,
      );
      expect(reportData["unfinished"]).toEqual([]);
    },
    testTimeoutForCommands(4),
  );
});
