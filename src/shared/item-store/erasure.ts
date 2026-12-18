import type { Database } from "bun:sqlite";
import { parseStoreEpoch } from "../../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type {
  ErasureRefusalFinding,
  ErasureRequestId,
  ErasureStep,
  OnErasureStep,
} from "../../ingestion/erasure/rules.ts";
import {
  openExistingItemStore,
  storeFormatVersionOf,
  storeUpgradeSteps,
  verifyStoreFormatAndIdentity,
} from "./database.ts";
import type { StoreRefusalReason } from "./rules.ts";
import {
  assertOpenStoreEpochAndErasure,
  raiseEpochFloor,
  requireEpochFloor,
} from "./epoch-floor.ts";
import type { ValidEpochFloor } from "./epoch-floor.ts";
import { closeOpenStoreWrite, storeFileExists } from "./erasure-check.ts";
import {
  addOperationId,
  buildErasurePlanIn,
  readErasurePlanIn,
  readErasureRunIn,
  removeErasurePlanRowsIn,
  writeErasurePlanIn,
} from "./erasure-plan.ts";
import type { StoredErasureRun } from "./erasure-plan.ts";
import type { ItemStoreSelection } from "./identity.ts";
import type { PeopleListRow } from "./people-list.ts";
import {
  ItemStoreProblem,
  refuseStoreLayout,
  storeRefusalFrom,
  unknownErasureRequestIdText,
} from "./refusals.ts";
import { readStoreEpoch } from "./retractions.ts";
import { refusalLine } from "../refusal-line.ts";

export type ErasureRunOutcome =
  | {
      readonly kind: "ok";
      readonly requestId: ErasureRequestId;
      readonly storeEpoch: StoreEpoch;
      readonly phasesCompleted: readonly ErasureStep[];
      readonly plannedRecord: string | null;
    }
  | {
      readonly kind: "erasure-refused";
      readonly findings: readonly ErasureRefusalFinding[];
      readonly message: string;
    }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
      readonly requestPersisted?: boolean;
    };

function upgradeStoreInTransaction(
  database: Database,
  currentVersion: number,
): number {
  let version = currentVersion;
  for (const step of storeUpgradeSteps) {
    if (step.version <= version) continue;
    step.apply(database);
    database.run(`PRAGMA user_version = ${String(step.version)}`);
    version = step.version;
  }
  return version;
}

function cleanManagedCopies(): void {
  return;
}

function nextStoreEpochOf(current: StoreEpoch): StoreEpoch {
  const next = parseStoreEpoch(current + 1);
  if (next === null) {
    refuseStoreLayout(
      'the store meta key "store_epoch" cannot advance past the safe integer limit',
    );
  }
  return next;
}

function executePhaseOnePrepare(input: {
  readonly database: Database;
  readonly selection: ItemStoreSelection;
  readonly floorState: ValidEpochFloor;
  readonly requestId: ErasureRequestId;
  readonly recordId: string;
  readonly operationId: string;
  readonly peopleListRows: readonly PeopleListRow[];
  readonly onPrepared: () => void;
  readonly onStep: OnErasureStep | undefined;
}):
  | { readonly kind: "ok"; readonly run: StoredErasureRun }
  | {
      readonly kind: "erasure-refused";
      readonly findings: readonly ErasureRefusalFinding[];
      readonly message: string;
    } {
  const {
    database,
    selection,
    floorState,
    requestId,
    recordId,
    operationId,
    peopleListRows,
    onPrepared,
    onStep,
  } = input;
  database.run("BEGIN IMMEDIATE");
  const state = verifyStoreFormatAndIdentity(database, selection);
  if (state === "empty") {
    closeOpenStoreWrite(database);
    return {
      kind: "erasure-refused",
      findings: [{ position: "$", kind: "missing-store" }],
      message: refusalLine({
        problem: "The item store does not exist yet.",
        repair: "push at least one batch before erasing.",
      }),
    };
  }
  const initialVersion = storeFormatVersionOf(database);
  assertOpenStoreEpochAndErasure(database, initialVersion, floorState, {
    selection,
  });
  if (readErasureRunIn(database, initialVersion, requestId) !== null) {
    closeOpenStoreWrite(database);
    return {
      kind: "erasure-refused",
      findings: [{ position: "requestId", kind: "request-id-held" }],
      message: refusalLine({
        problem: "The item store already holds that erasure request ID.",
        repair:
          "generate a fresh UUID v4 for a new erasure, or run --resume-erase to continue an existing one.",
      }),
    };
  }
  const plan = buildErasurePlanIn(
    database,
    initialVersion,
    recordId,
    peopleListRows,
  );
  if (!plan.hasStoredHistory) {
    closeOpenStoreWrite(database);
    return {
      kind: "erasure-refused",
      findings: [{ position: "record", kind: "no-history" }],
      message: refusalLine({
        problem: "The item store holds no history for the requested record.",
        repair: "check the record ID and wiki before retrying.",
      }),
    };
  }
  const formatVersion = upgradeStoreInTransaction(database, initialVersion);
  const currentEpoch = readStoreEpoch(database, formatVersion);
  const nextEpoch = nextStoreEpochOf(currentEpoch);
  database
    .query("UPDATE meta SET value = ? WHERE key = 'store_epoch'")
    .run(String(nextEpoch));
  const operationIds = [operationId];
  database
    .query(
      "INSERT INTO erasure_runs (request_id, first_operation_id, operation_ids, store_format_version, store_epoch, phase) VALUES (?, ?, ?, ?, ?, 'prepared')",
    )
    .run(
      requestId,
      operationId,
      JSON.stringify(operationIds),
      formatVersion,
      nextEpoch,
    );
  writeErasurePlanIn(database, requestId, plan);
  onStep?.("before-prepare-commit");
  database.run("COMMIT");
  onPrepared();
  onStep?.("after-prepare-commit");
  raiseEpochFloor(selection, nextEpoch);
  onStep?.("after-floor-write");
  return {
    kind: "ok",
    run: {
      requestId,
      firstOperationId: operationId,
      operationIds,
      storeFormatVersion: formatVersion,
      storeEpoch: nextEpoch,
      phase: "prepared",
    },
  };
}

function executePhaseTwoRemove(
  database: Database,
  run: StoredErasureRun,
  operationId: string,
): StoredErasureRun {
  database.run("BEGIN IMMEDIATE");
  upgradeStoreInTransaction(database, storeFormatVersionOf(database));
  const plan = readErasurePlanIn(database, run.requestId);
  if (plan === null) {
    refuseStoreLayout(
      'the store table "erasure_plan" is missing the pending erasure plan',
    );
  }
  removeErasurePlanRowsIn(database, plan);
  database
    .query("DELETE FROM erasure_plan WHERE request_id = ?")
    .run(run.requestId);
  const updatedIds = addOperationId(run.operationIds, operationId);
  database
    .query(
      "UPDATE erasure_runs SET phase = 'removed', operation_ids = ? WHERE request_id = ?",
    )
    .run(JSON.stringify(updatedIds), run.requestId);
  database.run("COMMIT");
  return { ...run, operationIds: updatedIds, phase: "removed" };
}

function executePhaseThreeClean(
  database: Database,
  run: StoredErasureRun,
  operationId: string,
  onStep?: OnErasureStep,
): StoredErasureRun {
  database.query("SELECT 1 FROM meta LIMIT 1").get();
  cleanManagedCopies();
  if (database.inTransaction) {
    throw new ItemStoreProblem(
      "cannot run VACUUM inside an active transaction",
      "store-error",
    );
  }
  database.run("VACUUM");
  database.run("BEGIN IMMEDIATE");
  upgradeStoreInTransaction(database, storeFormatVersionOf(database));
  const updatedIds = addOperationId(run.operationIds, operationId);
  database
    .query(
      "UPDATE erasure_runs SET phase = 'cleaned', operation_ids = ? WHERE request_id = ?",
    )
    .run(JSON.stringify(updatedIds), run.requestId);
  database.run("COMMIT");
  onStep?.("after-clean");
  return { ...run, operationIds: updatedIds, phase: "cleaned" };
}

function executePhaseFourComplete(input: {
  readonly database: Database;
  readonly selection: ItemStoreSelection;
  readonly run: StoredErasureRun;
  readonly operationId: string;
  readonly onStep: OnErasureStep | undefined;
}): StoredErasureRun {
  const { database, selection, run, operationId, onStep } = input;
  const liveEpoch = readStoreEpoch(database, storeFormatVersionOf(database));
  raiseEpochFloor(
    selection,
    liveEpoch > run.storeEpoch ? liveEpoch : run.storeEpoch,
  );
  database.run("BEGIN IMMEDIATE");
  upgradeStoreInTransaction(database, storeFormatVersionOf(database));
  const updatedIds = addOperationId(run.operationIds, operationId);
  database
    .query(
      "UPDATE erasure_runs SET phase = 'completed', operation_ids = ? WHERE request_id = ?",
    )
    .run(JSON.stringify(updatedIds), run.requestId);
  database.run("COMMIT");
  onStep?.("after-complete");
  return { ...run, operationIds: updatedIds, phase: "completed" };
}

function loadResumeRun(
  database: Database,
  selection: ItemStoreSelection,
  floorState: ValidEpochFloor,
  requestId: ErasureRequestId,
):
  | {
      readonly kind: "ok";
      readonly run: StoredErasureRun;
      readonly plannedRecord: string | null;
    }
  | {
      readonly kind: "erasure-refused";
      readonly findings: readonly ErasureRefusalFinding[];
      readonly message: string;
    } {
  if (verifyStoreFormatAndIdentity(database, selection) === "empty") {
    return {
      kind: "erasure-refused",
      findings: [{ position: "$", kind: "missing-store" }],
      message: refusalLine({
        problem: "The item store does not exist yet.",
        repair: "push at least one batch before erasing.",
      }),
    };
  }
  const formatVersion = storeFormatVersionOf(database);
  assertOpenStoreEpochAndErasure(database, formatVersion, floorState, {
    selection,
    allowPendingRequestId: requestId,
  });
  const existing = readErasureRunIn(database, formatVersion, requestId);
  if (existing === null) {
    return {
      kind: "erasure-refused",
      findings: [{ position: "requestId", kind: "unknown-request-id" }],
      message: unknownErasureRequestIdText,
    };
  }
  const plannedRecord =
    existing.phase === "prepared"
      ? (readErasurePlanIn(database, existing.requestId)?.record ?? null)
      : null;
  if (existing.phase === "prepared") {
    raiseEpochFloor(selection, existing.storeEpoch);
  }
  return { kind: "ok", run: existing, plannedRecord };
}

function wrapStepObserver(onStep: OnErasureStep | undefined): {
  readonly notify: OnErasureStep | undefined;
  readonly didThrow: () => boolean;
} {
  let threw = false;
  if (onStep === undefined) {
    return { notify: undefined, didThrow: () => false };
  }
  return {
    notify: (mark) => {
      try {
        onStep(mark);
      } catch (error) {
        threw = true;
        throw error;
      }
    },
    didThrow: () => threw,
  };
}

function runCleanAndCompletePhases(input: {
  readonly database: Database;
  readonly selection: ItemStoreSelection;
  readonly run: StoredErasureRun;
  readonly operationId: string;
  readonly phasesCompleted: ErasureStep[];
  readonly onStep: OnErasureStep | undefined;
}): StoredErasureRun {
  const { database, selection, operationId, phasesCompleted, onStep } = input;
  let current = input.run;
  if (current.phase === "removed") {
    current = executePhaseThreeClean(database, current, operationId, onStep);
    phasesCompleted.push("cleaned");
  }
  if (current.phase === "cleaned" || current.phase === "completed") {
    current = executePhaseFourComplete({
      database,
      selection,
      run: current,
      operationId,
      onStep,
    });
    phasesCompleted.push("completed");
  }
  return current;
}

export function runItemStoreErasure(input: {
  readonly selection: ItemStoreSelection;
  readonly operationId: string;
  readonly mode:
    | {
        readonly kind: "erase";
        readonly requestId: ErasureRequestId;
        readonly record: string;
        readonly peopleListRows: readonly PeopleListRow[];
      }
    | {
        readonly kind: "resume-erase";
        readonly requestId: ErasureRequestId;
      };
  readonly onStep?: OnErasureStep;
}): ErasureRunOutcome {
  let database: Database | null = null;
  let requestPersisted = false;
  const observer = wrapStepObserver(input.onStep);
  const onStep = observer.notify;
  try {
    const floorState = requireEpochFloor(input.selection);
    if (!storeFileExists(input.selection)) {
      return {
        kind: "erasure-refused",
        findings: [{ position: "$", kind: "missing-store" }],
        message: refusalLine({
          problem: "The item store does not exist yet.",
          repair: "push at least one batch before erasing.",
        }),
      };
    }
    const phasesCompleted: ErasureStep[] = [];
    let currentRun: StoredErasureRun;
    let plannedRecord: string | null = null;

    database = openExistingItemStore(input.selection, { mode: "erasure" });
    if (input.mode.kind === "erase") {
      plannedRecord = input.mode.record;
      const prepared = executePhaseOnePrepare({
        database,
        selection: input.selection,
        floorState,
        requestId: input.mode.requestId,
        recordId: input.mode.record,
        operationId: input.operationId,
        peopleListRows: input.mode.peopleListRows,
        onPrepared: () => {
          requestPersisted = true;
        },
        onStep,
      });
      if (prepared.kind !== "ok") return prepared;
      currentRun = prepared.run;
      phasesCompleted.push("prepared");
    } else {
      const resumed = loadResumeRun(
        database,
        input.selection,
        floorState,
        input.mode.requestId,
      );
      if (resumed.kind !== "ok") return resumed;
      requestPersisted = true;
      currentRun = resumed.run;
      plannedRecord = resumed.plannedRecord;
    }

    if (currentRun.phase === "prepared") {
      currentRun = executePhaseTwoRemove(
        database,
        currentRun,
        input.operationId,
      );
      phasesCompleted.push("removed");
    }

    database.close();
    database = null;
    if (phasesCompleted.includes("removed")) {
      onStep?.("after-remove");
    }

    database = openExistingItemStore(input.selection, { mode: "erasure" });
    currentRun = runCleanAndCompletePhases({
      database,
      selection: input.selection,
      run: currentRun,
      operationId: input.operationId,
      phasesCompleted,
      onStep,
    });
    const liveStoreEpoch = readStoreEpoch(
      database,
      storeFormatVersionOf(database),
    );
    return {
      kind: "ok",
      requestId: currentRun.requestId,
      storeEpoch: liveStoreEpoch,
      phasesCompleted,
      plannedRecord,
    };
  } catch (error) {
    if (observer.didThrow()) throw error;
    return {
      kind: "refused",
      ...storeRefusalFrom(error, input.selection.path),
      requestPersisted,
    };
  } finally {
    if (database !== null) {
      closeOpenStoreWrite(database);
      database.close();
    }
  }
}
