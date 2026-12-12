import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  firstErasureRequestId,
  pushBatchOk,
} from "./support/ingestion-erasure.ts";
import {
  createStoreReaderWiki,
  seedRecordBatch,
  stopErasureAtStep,
} from "./support/ingestion-erasure-settle.ts";
import {
  firstStoreId,
  newStateHome,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

describe("erasure setup stops only where it planned to", () => {
  test("stopErasureAtStep throws, naming the outcome and a Repair, when the erasure ends before its planned stop", () => {
    const stateHome = newStateHome();

    expect(() =>
      stopErasureAtStep({
        stateHome,
        requestIdText: firstErasureRequestId,
        record: "person_no_store",
        stopAt: "after-prepare-commit",
        operationId: "op-no-store",
      }),
    ).toThrow(
      /^Erasure setup op-no-store ended as erasure-refused before its planned stop at after-prepare-commit: .*"missing-store".*\. Repair: seed the store so the erasure reaches after-prepare-commit, or stop at a step the erasure reaches\.$/,
    );
    expect(existsSync(storePathIn(stateHome, firstStoreId))).toBe(false);
  });

  test(
    "stopErasureAtStep rethrows the very error the erasure throws before its planned stop, and does not swallow it",
    async () => {
      const stateHome = newStateHome();
      const record = "person_setup_rethrow";
      const { wiki } = createStoreReaderWiki(record);
      await pushBatchOk(
        stateHome,
        wiki,
        seedRecordBatch(record, "setup-rethrow-1"),
      );
      const foreign = new Error("store failed before prepare commit");

      let thrown: unknown = null;
      try {
        stopErasureAtStep({
          stateHome,
          requestIdText: firstErasureRequestId,
          record,
          stopAt: "after-prepare-commit",
          operationId: "op-setup-rethrow",
          beforeEachStep: (mark) => {
            if (mark === "before-prepare-commit") throw foreign;
          },
        });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBe(foreign);
    },
    testTimeoutForCommands(2),
  );
});
