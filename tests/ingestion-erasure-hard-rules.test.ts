import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { wikiStateFolders } from "../src/shared/state-folders.ts";
import {
  eraseArguments,
  firstErasureRequestId,
  pushBatchOk,
} from "./support/ingestion-erasure.ts";
import { assertForgetHardRules } from "./support/ingestion-erasure-hard-rules.ts";
import { seedRecordBatch } from "./support/ingestion-erasure-settle.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureInProcess,
} from "./support/ingestion-wiki.ts";

describe("ingestion erasure hard-rules helper", () => {
  test("assertForgetHardRules fails when state.report() fails on a corrupt state root", async () => {
    const stateHome = newStateHome();
    const record = "person_hard_rules_corrupt_state";
    const wiki = ingestionWiki({
      notes: { "wiki/people/hard-rules-corrupt.md": personNote(record) },
    });

    await pushBatchOk(
      stateHome,
      wiki,
      seedRecordBatch(record, "hard-rules-seed-1"),
    );
    const erased = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(erased.kind === "envelope" && erased.exitCode === 0).toBe(true);

    await assertForgetHardRules({
      stateHome,
      targetRecord: record,
      expectFinished: true,
      expectedStoreEpoch: 1,
      expectedFloorPresent: true,
      expectedPendingPhase: null,
      label: "healthy erased state",
    });

    const folders = wikiStateFolders("fixture-wiki", {
      XDG_STATE_HOME: stateHome,
    });
    expect(folders.resolved).toBe(true);
    if (!folders.resolved) return;

    rmSync(folders.state, { recursive: true, force: true });
    writeFileSync(folders.state, "not-a-directory\n");

    let failureMessage: string | null = null;
    try {
      await assertForgetHardRules({
        stateHome,
        targetRecord: record,
        expectFinished: true,
        expectedStoreEpoch: 1,
        expectedFloorPresent: true,
        expectedPendingPhase: null,
        label: "corrupt state root",
      });
    } catch (error) {
      failureMessage = error instanceof Error ? error.message : String(error);
    }
    expect(failureMessage).not.toBeNull();
    expect(failureMessage).toContain("state.report()");
  });
});
