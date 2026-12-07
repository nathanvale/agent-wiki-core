import { Database } from "bun:sqlite";
import { expect } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiStateFolders,
} from "../../src/shared/state-folders.ts";
import {
  countNeedleOccurrencesInFiles,
  epochFloorPathIn,
} from "./ingestion-erasure.ts";
import { firstStoreId, storePathIn } from "./ingestion-wiki.ts";

type SqlErasureRunRow = {
  readonly request_id: string;
  readonly first_operation_id: string;
  readonly operation_ids: string;
  readonly store_epoch: number;
  readonly phase: string;
};

type StoreHardRuleSnapshot = {
  readonly storeEpoch: number;
  readonly runs: readonly SqlErasureRunRow[];
  readonly planCount: number;
};

function readStoreHardRuleSnapshot(storePath: string): StoreHardRuleSnapshot {
  const database = new Database(storePath, { readonly: true });
  try {
    const epochRow = database
      .query<{ readonly value: string }, []>(
        "SELECT value FROM meta WHERE key = 'store_epoch'",
      )
      .get();
    const storeEpoch = epochRow === null ? 0 : Number(epochRow.value);
    const hasRunsTable =
      database
        .query<{ readonly name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'erasure_runs'",
        )
        .get() !== null;
    const runs = hasRunsTable
      ? database
          .query<SqlErasureRunRow, []>(
            "SELECT request_id, first_operation_id, operation_ids, store_epoch, phase FROM erasure_runs ORDER BY store_epoch ASC, request_id ASC",
          )
          .all()
      : [];
    const hasPlanTable =
      database
        .query<{ readonly name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'erasure_plan'",
        )
        .get() !== null;
    const planRow = hasPlanTable
      ? database
          .query<{ readonly count: number }, []>(
            "SELECT COUNT(*) AS count FROM erasure_plan",
          )
          .get()
      : null;
    return {
      storeEpoch,
      runs,
      planCount: planRow?.count ?? 0,
    };
  } finally {
    database.close();
  }
}

function parseOperationIdsJson(raw: string): readonly string[] {
  const parsed: unknown = JSON.parse(raw);
  expect(Array.isArray(parsed)).toBe(true);
  if (!Array.isArray(parsed)) {
    throw new Error("Expected operation_ids JSON array.");
  }
  return parsed.map((entry) => String(entry));
}

function readFloorValueIfPresent(floorPath: string): number | null {
  if (!existsSync(floorPath)) return null;
  const text = readFileSync(floorPath, "utf8").trim();
  const parsed = Number(text);
  expect(Number.isInteger(parsed) && parsed >= 0).toBe(true);
  return parsed;
}

export async function assertForgetHardRules(input: {
  readonly stateHome: string;
  readonly storeId?: string;
  readonly targetRecord: string;
  readonly sentinelText?: string;
  readonly expectFinished: boolean;
  readonly expectedStoreEpoch?: number;
  readonly expectedFloorPresent?: boolean;
  readonly expectedPendingPhase?: "prepared" | "removed" | "cleaned" | null;
  readonly label?: string;
}): Promise<void> {
  const storeId = input.storeId ?? firstStoreId;
  const label = input.label ?? "ItemStoreForget hard rules";
  const folders = wikiStateFolders("fixture-wiki", {
    XDG_STATE_HOME: input.stateHome,
  });
  expect(folders.resolved, `${label}: state folders resolved`).toBe(true);
  if (!folders.resolved) return;

  const state = stateAddon({
    root: folders.state,
    report: stateReportIdentity("fixture-wiki"),
  });
  const report = state.report();
  const unfinished = report.ok ? report.unfinished : [];
  expect(unfinished.length, `${label}: AtMostOneOpenCase`).toBeLessThanOrEqual(
    1,
  );
  if (input.expectFinished) {
    expect(unfinished, `${label}: FinishedCleanly open cases`).toEqual([]);
  }

  const storePath = storePathIn(input.stateHome, storeId);
  const snapshot = readStoreHardRuleSnapshot(storePath);
  const pendingRuns = snapshot.runs.filter((run) => run.phase !== "completed");
  expect(
    pendingRuns.length,
    `${label}: at most one pending erasure`,
  ).toBeLessThanOrEqual(1);

  if (input.expectedStoreEpoch !== undefined) {
    expect(snapshot.storeEpoch, `${label}: store_epoch`).toBe(
      input.expectedStoreEpoch,
    );
  }
  if (input.expectedPendingPhase === null) {
    expect(pendingRuns, `${label}: no pending erasure`).toEqual([]);
  } else if (input.expectedPendingPhase !== undefined) {
    expect(pendingRuns, `${label}: one pending erasure`).toHaveLength(1);
    expect(pendingRuns[0]?.phase, `${label}: pending phase`).toBe(
      input.expectedPendingPhase,
    );
  }

  const floorPath = epochFloorPathIn(input.stateHome, storeId);
  const floorValue = readFloorValueIfPresent(floorPath);
  if (input.expectedFloorPresent === false) {
    expect(floorValue, `${label}: floor absent`).toBeNull();
  } else if (input.expectedFloorPresent === true) {
    expect(floorValue, `${label}: floor present`).not.toBeNull();
  }

  for (const run of snapshot.runs) {
    const operationIds = parseOperationIdsJson(run.operation_ids);
    for (const operationId of operationIds) {
      const history = await state.history(operationId);
      if (history.ok && history.history.status === "completed") {
        expect(run.phase, `${label}: ForgetConfirmedAfterCleanup phase`).toBe(
          "completed",
        );
        expect(
          snapshot.planCount,
          `${label}: ForgetConfirmedAfterCleanup empty plan`,
        ).toBe(0);
        expect(floorValue, `${label}: ForgetConfirmedAfterCleanup floor`).toBe(
          snapshot.storeEpoch,
        );
      }
    }
  }

  for (const entry of unfinished) {
    const history = await state.history(entry.operationId);
    expect(history.ok, `${label}: unfinished case history readable`).toBe(true);
    if (history.ok) {
      expect(
        history.history.status,
        `${label}: ConfirmedMeansStored unfinished not completed`,
      ).not.toBe("completed");
    }
  }

  if (input.expectFinished) {
    expect(pendingRuns, `${label}: FinishedCleanly no pending`).toEqual([]);
    expect(snapshot.planCount, `${label}: FinishedCleanly empty plan`).toBe(0);
    expect(floorValue, `${label}: FinishedCleanly floor === epoch`).toBe(
      snapshot.storeEpoch,
    );
    const storeFiles = [storePath, `${storePath}-journal`].filter((path) =>
      existsSync(path),
    );
    expect(
      countNeedleOccurrencesInFiles(storeFiles, input.targetRecord),
      `${label}: byte-clean record ID`,
    ).toBe(0);
    if (input.sentinelText !== undefined) {
      expect(
        countNeedleOccurrencesInFiles(storeFiles, input.sentinelText),
        `${label}: byte-clean sentinel text`,
      ).toBe(0);
    }
  }
}
