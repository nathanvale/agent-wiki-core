import type { Database } from "bun:sqlite";
import { lstatSync } from "node:fs";
import { dirname } from "node:path";
import { parseStoreEpoch } from "../../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import {
  parseErasureRequestId,
  parseErasureStep,
  parseStoredErasureFormatVersion,
  parseStoredOperationId,
  parseStoredOperationIds,
} from "../../ingestion/erasure/rules.ts";
import type {
  ErasureRequestId,
  ErasureStep,
} from "../../ingestion/erasure/rules.ts";
import {
  hasTable,
  openItemStoreReadOnly,
  storeFormatVersionOf,
  verifyStoreFormatAndIdentity,
} from "./database.ts";
import type { ItemStoreProblemKind, StoreRefusalReason } from "./rules.ts";
import { readEpochFloor } from "./epoch-floor.ts";
import type { ItemStoreSelection } from "./identity.ts";
import {
  epochFloorRepair,
  refuseStoreLayout,
  storeFolderRepair,
  storeRefusalFrom,
} from "./refusals.ts";
import { readStoreEpoch } from "./retractions.ts";
import { refusalLine, splitRepair } from "../refusal-line.ts";

export type StoredErasureRun = {
  readonly requestId: ErasureRequestId;
  readonly firstOperationId: string;
  readonly operationIds: readonly string[];
  readonly storeFormatVersion: number;
  readonly storeEpoch: StoreEpoch;
  readonly phase: ErasureStep;
};

type PendingErasureStep = Exclude<ErasureStep, "completed">;

export type ItemStoreErasureRead =
  | { readonly kind: "missing" }
  | { readonly kind: "empty" }
  | {
      readonly kind: "clean";
      readonly storeId: string;
      readonly storeEpoch: StoreEpoch;
      readonly completedErasures: readonly StoredErasureRun[];
    }
  | {
      readonly kind: "pending-erasure";
      readonly storeId: string;
      readonly requestId: ErasureRequestId;
      readonly phase: PendingErasureStep;
      readonly storeEpoch: StoreEpoch;
      readonly operationIds: readonly string[];
      readonly completedErasures: readonly StoredErasureRun[];
    }
  | {
      readonly kind: "problem";
      readonly storeId: string;
      readonly condition: ItemStoreProblemKind;
      readonly message: string;
      readonly repair: string;
    };

function mapReasonToProblemKind(
  reason: StoreRefusalReason,
): ItemStoreProblemKind {
  switch (reason) {
    case "below-floor":
      return "below-floor";
    case "newer-format":
      return "newer-format";
    case "identity":
      return "wrong-identity";
    case "corrupt":
      return "corrupt";
    case "not-writable":
      return "unreadable";
    case "interrupted-write":
      return "interrupted-write";
    case "busy":
      return "busy";
    case "erasure-pending":
    case "store-error":
      return "store-error";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

function repairTextFromMessage(message: string): string {
  const split = splitRepair(message);
  if (split === null) return storeFolderRepair;
  return split.repair;
}

export type ErasureRunRow = {
  readonly request_id: string;
  readonly first_operation_id: string;
  readonly operation_ids: string;
  readonly store_format_version: number;
  readonly store_epoch: number;
  readonly phase: string;
};

export function parseErasureRunRow(
  row: ErasureRunRow,
  formatVersion: number,
): StoredErasureRun {
  const parsedId = parseErasureRequestId(row.request_id);
  const firstOperationId = parseStoredOperationId(row.first_operation_id);
  const storeFormatVersion = parseStoredErasureFormatVersion(
    row.store_format_version,
    formatVersion,
  );
  const storeEpoch = parseStoreEpoch(row.store_epoch);
  const phase = parseErasureStep(row.phase);
  const operationIds = parseStoredOperationIds(row.operation_ids);
  if (
    parsedId === null ||
    firstOperationId === null ||
    storeFormatVersion === null ||
    storeEpoch === null ||
    phase === null ||
    operationIds === null
  ) {
    refuseStoreLayout('the store table "erasure_runs" holds an invalid row');
  }
  return {
    requestId: parsedId,
    firstOperationId,
    operationIds,
    storeFormatVersion,
    storeEpoch,
    phase,
  };
}

function readAllErasureRunsIn(
  database: Database,
  formatVersion: number,
): readonly StoredErasureRun[] {
  if (formatVersion < 6 || !hasTable(database, "erasure_runs")) {
    return [];
  }
  const rows = database
    .query<ErasureRunRow, []>(
      "SELECT request_id, first_operation_id, operation_ids, store_format_version, store_epoch, phase FROM erasure_runs ORDER BY store_epoch ASC, request_id ASC",
    )
    .all();
  return rows.map((row) => parseErasureRunRow(row, formatVersion));
}

function belowFloorProblem(
  storeId: string,
  detail: string,
): ItemStoreErasureRead {
  return {
    kind: "problem",
    storeId,
    condition: "below-floor",
    message: refusalLine({
      problem: `The item store cannot be used: ${detail}.`,
      repair: `${epochFloorRepair}`,
    }),
    repair: epochFloorRepair,
  };
}

function checkEpochFloorAfterOpen(input: {
  readonly selection: ItemStoreSelection;
  readonly initialFloor: ReturnType<typeof readEpochFloor>;
  readonly storeEpoch: StoreEpoch;
  readonly hasPending: boolean;
  readonly readFloor: typeof readEpochFloor;
}): ItemStoreErasureRead | null {
  const { selection, initialFloor, storeEpoch, hasPending, readFloor } = input;
  let effectiveFloor = initialFloor;
  if (effectiveFloor.kind === "missing" && storeEpoch > 0 && !hasPending) {
    effectiveFloor = readFloor(selection);
  }
  if (effectiveFloor.kind === "invalid") {
    return belowFloorProblem(
      selection.storeId,
      `the epoch floor file cannot be used (${effectiveFloor.reason})`,
    );
  }
  if (effectiveFloor.kind === "present" && storeEpoch < effectiveFloor.floor) {
    return belowFloorProblem(
      selection.storeId,
      "the item store epoch is below its epoch floor",
    );
  }
  if (
    initialFloor.kind === "missing" &&
    effectiveFloor.kind === "present" &&
    effectiveFloor.floor < storeEpoch &&
    !hasPending
  ) {
    return belowFloorProblem(
      selection.storeId,
      "the epoch floor file is below the item store epoch",
    );
  }
  if (effectiveFloor.kind === "missing" && storeEpoch > 0 && !hasPending) {
    return belowFloorProblem(
      selection.storeId,
      "the epoch floor file is missing beside an item store above epoch 0",
    );
  }
  return null;
}

function inspectEmptyStoreFloor(
  storeId: string,
  floorOutcome: ReturnType<typeof readEpochFloor>,
): ItemStoreErasureRead {
  if (floorOutcome.kind === "invalid") {
    return belowFloorProblem(
      storeId,
      `the epoch floor file cannot be used (${floorOutcome.reason})`,
    );
  }
  if (floorOutcome.kind === "present" && floorOutcome.floor > 0) {
    return belowFloorProblem(
      storeId,
      "the item store epoch is below its epoch floor",
    );
  }
  return { kind: "empty" };
}

function inspectOpenedStore(
  database: Database,
  selection: ItemStoreSelection,
  floorOutcome: ReturnType<typeof readEpochFloor>,
  readFloor: typeof readEpochFloor,
): ItemStoreErasureRead {
  const { storeId } = selection;
  if (floorOutcome.kind === "invalid") {
    return belowFloorProblem(
      storeId,
      `the epoch floor file cannot be used (${floorOutcome.reason})`,
    );
  }
  if (verifyStoreFormatAndIdentity(database, selection) === "empty") {
    return inspectEmptyStoreFloor(storeId, floorOutcome);
  }
  const formatVersion = storeFormatVersionOf(database);
  const storeEpoch = readStoreEpoch(database, formatVersion);
  const runs = readAllErasureRunsIn(database, formatVersion);
  const pendingRuns: (StoredErasureRun & {
    readonly phase: PendingErasureStep;
  })[] = [];
  const completedErasures: StoredErasureRun[] = [];
  for (const run of runs) {
    if (run.phase === "completed") {
      completedErasures.push(run);
    } else {
      pendingRuns.push({ ...run, phase: run.phase });
    }
  }
  if (pendingRuns.length > 1) {
    refuseStoreLayout(
      'the store table "erasure_runs" holds more than one pending erasure',
    );
  }
  const pending = pendingRuns[0] ?? null;
  const floorProblem = checkEpochFloorAfterOpen({
    selection,
    initialFloor: floorOutcome,
    storeEpoch,
    hasPending: pending !== null,
    readFloor,
  });
  if (floorProblem !== null) {
    return floorProblem;
  }
  if (pending !== null) {
    return {
      kind: "pending-erasure",
      storeId,
      requestId: pending.requestId,
      phase: pending.phase,
      storeEpoch,
      operationIds: pending.operationIds,
      completedErasures,
    };
  }
  return { kind: "clean", storeId, storeEpoch, completedErasures };
}

export function inspectItemStoreErasure(
  storePath: string,
  storeId: string,
  options: { readonly readFloor?: typeof readEpochFloor } = {},
): ItemStoreErasureRead {
  let database: Database | null = null;
  try {
    const stat = lstatSync(storePath, { throwIfNoEntry: false });
    if (stat === undefined) return { kind: "missing" };
    if (stat.isSymbolicLink() || !stat.isFile()) {
      const repair =
        "replace the non-regular item store entry with a regular SQLite store file and run state report again.";
      return {
        kind: "problem",
        storeId,
        condition: "unreadable",
        message: refusalLine({
          problem: "The item store file is not a regular file.",
          repair: `${repair}`,
        }),
        repair,
      };
    }
    const selection: ItemStoreSelection = {
      storeId,
      folder: dirname(storePath),
      path: storePath,
    };
    const readFloor = options.readFloor ?? readEpochFloor;
    const floorOutcome = readFloor(selection);
    if (stat.size === 0) {
      return inspectEmptyStoreFloor(storeId, floorOutcome);
    }
    database = openItemStoreReadOnly(storePath);
    return inspectOpenedStore(database, selection, floorOutcome, readFloor);
  } catch (error) {
    const refusal = storeRefusalFrom(error, storePath);
    return {
      kind: "problem",
      storeId,
      condition: mapReasonToProblemKind(refusal.reason),
      message: refusal.message,
      repair: repairTextFromMessage(refusal.message),
    };
  } finally {
    database?.close();
  }
}
