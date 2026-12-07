import { Database } from "bun:sqlite";
import { statSync } from "node:fs";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type {
  ErasureRefusalFinding,
  ErasureRequestId,
} from "../../ingestion/erasure/rules.ts";
import {
  storeFormatVersionOf,
  verifyStoreFormatAndIdentity,
} from "./database.ts";
import type { StoreRefusalReason } from "./database.ts";
import {
  assertOpenStoreEpochAndErasure,
  readEpochFloor,
  requireEpochFloor,
} from "./epoch-floor.ts";
import {
  buildErasurePlanIn,
  readErasurePlanIn,
  readErasureRunIn,
} from "./erasure-plan.ts";
import type { StoredErasureRun } from "./erasure-plan.ts";
import type { ItemStoreSelection } from "./identity.ts";
import type { PeopleListRow } from "./people-list.ts";
import { storeRefusalFrom } from "./refusals.ts";
import { readStoreEpoch } from "./retractions.ts";

const busyTimeoutMilliseconds = 2000;

type StoreFloorPendingCheck =
  | { readonly kind: "ok" }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
    };

type ErasureCheckOutcome =
  | {
      readonly kind: "ready-erase";
      readonly storeEpoch: StoreEpoch;
    }
  | {
      readonly kind: "ready-resume";
      readonly run: StoredErasureRun;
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
    };

export function storeFileExists(selection: ItemStoreSelection): boolean {
  return statSync(selection.path, { throwIfNoEntry: false }) !== undefined;
}

export function closeOpenStoreWrite(itemStore: Database): void {
  if (!itemStore.inTransaction) return;
  itemStore.run("ROLLBACK");
}

function openReadTransaction(selection: ItemStoreSelection): Database {
  const itemStore = new Database(selection.path, {
    create: false,
    readwrite: true,
  });
  try {
    itemStore.run(`PRAGMA busy_timeout = ${String(busyTimeoutMilliseconds)}`);
    itemStore.run("BEGIN");
    return itemStore;
  } catch (error) {
    itemStore.close();
    throw error;
  }
}

export function checkStoreFloorAndPending(
  selection: ItemStoreSelection,
  allowPendingRequestId?: ErasureRequestId,
): StoreFloorPendingCheck {
  let database: Database | null = null;
  try {
    const floorState = requireEpochFloor(selection);
    if (!storeFileExists(selection)) {
      return { kind: "ok" };
    }
    database = openReadTransaction(selection);
    if (verifyStoreFormatAndIdentity(database, selection) === "empty") {
      return { kind: "ok" };
    }
    assertOpenStoreEpochAndErasure(
      database,
      storeFormatVersionOf(database),
      floorState,
      allowPendingRequestId === undefined ? {} : { allowPendingRequestId },
    );
    return { kind: "ok" };
  } catch (error) {
    return { kind: "refused", ...storeRefusalFrom(error) };
  } finally {
    if (database !== null) {
      closeOpenStoreWrite(database);
      database.close();
    }
  }
}

export function checkStoreForErasure(
  selection: ItemStoreSelection,
  mode:
    | {
        readonly kind: "erase";
        readonly requestId: ErasureRequestId;
        readonly record: string;
        readonly peopleListRows: readonly PeopleListRow[];
      }
    | {
        readonly kind: "resume-erase";
        readonly requestId: ErasureRequestId;
      },
): ErasureCheckOutcome {
  let database: Database | null = null;
  try {
    const floorState = requireEpochFloor(selection);
    if (!storeFileExists(selection)) {
      return {
        kind: "erasure-refused",
        findings: [{ position: "$", kind: "missing-store" }],
        message:
          "The item store does not exist yet. Repair: push at least one batch before erasing.",
      };
    }
    database = openReadTransaction(selection);
    if (verifyStoreFormatAndIdentity(database, selection) === "empty") {
      return {
        kind: "erasure-refused",
        findings: [{ position: "$", kind: "missing-store" }],
        message:
          "The item store does not exist yet. Repair: push at least one batch before erasing.",
      };
    }
    const formatVersion = storeFormatVersionOf(database);
    const { dbEpoch } = assertOpenStoreEpochAndErasure(
      database,
      formatVersion,
      floorState,
      mode.kind === "resume-erase"
        ? { allowPendingRequestId: mode.requestId }
        : {},
    );
    const existing = readErasureRunIn(database, formatVersion, mode.requestId);
    if (mode.kind === "erase") {
      if (existing !== null) {
        return {
          kind: "erasure-refused",
          findings: [{ position: "requestId", kind: "request-id-held" }],
          message:
            "The item store already holds that erasure request ID. Repair: generate a fresh UUID v4 for a new erasure, or run --resume-erase to continue an existing one.",
        };
      }
      const plan = buildErasurePlanIn(
        database,
        formatVersion,
        mode.record,
        mode.peopleListRows,
      );
      if (!plan.hasStoredHistory) {
        return {
          kind: "erasure-refused",
          findings: [{ position: "record", kind: "no-history" }],
          message:
            "The item store holds no history for the requested record. Repair: check the record ID and wiki before retrying.",
        };
      }
      return { kind: "ready-erase", storeEpoch: dbEpoch };
    }
    if (existing === null) {
      return {
        kind: "erasure-refused",
        findings: [{ position: "requestId", kind: "unknown-request-id" }],
        message:
          "The item store holds no erasure for that request ID. Repair: check the request ID from state report and run --resume-erase again.",
      };
    }
    const plannedRecord =
      existing.phase === "prepared"
        ? (readErasurePlanIn(database, existing.requestId)?.record ?? null)
        : null;
    return { kind: "ready-resume", run: existing, plannedRecord };
  } catch (error) {
    return { kind: "refused", ...storeRefusalFrom(error) };
  } finally {
    if (database !== null) {
      closeOpenStoreWrite(database);
      database.close();
    }
  }
}

export function checkErasureStored(
  selection: ItemStoreSelection,
  requestId: ErasureRequestId,
  operationId: string,
): boolean {
  let database: Database | null = null;
  try {
    const floor = readEpochFloor(selection);
    if (floor.kind !== "present" || !storeFileExists(selection)) return false;
    database = new Database(selection.path, { create: false, readwrite: true });
    database.run(`PRAGMA busy_timeout = ${String(busyTimeoutMilliseconds)}`);
    database.run("BEGIN");
    const formatVersion = storeFormatVersionOf(database);
    const run = readErasureRunIn(database, formatVersion, requestId);
    if (run === null || run.phase !== "completed") return false;
    if (!run.operationIds.includes(operationId)) return false;
    const storeEpoch = readStoreEpoch(database, formatVersion);
    return floor.floor === storeEpoch;
  } catch (error) {
    void error;
    return false;
  } finally {
    if (database !== null) {
      closeOpenStoreWrite(database);
      database.close();
    }
  }
}
