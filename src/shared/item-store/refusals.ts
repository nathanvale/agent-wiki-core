import { accessSync, constants } from "node:fs";
import { dirname } from "node:path";
import { errorCode } from "../rumdl-config.ts";
import type { BatchFinding, StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { ErasureRequestId } from "../../ingestion/erasure/rules.ts";
import type { StoreRefusalReason } from "./rules.ts";
import { refusalLine } from "../refusal-line.ts";

export const epochFloorRepair =
  "discard the restored item store copy and re-export from the sources at the current store epoch; if <storeId>.epoch-floor is missing, corrupt, or linked, replace it with a trusted epoch value instead of deleting it.";

export const unknownErasureRequestIdText = refusalLine({
  problem: "The item store holds no erasure for that request ID.",
  repair:
    "check the request ID from your original erasure request file or earlier command output (note: state report lists only unfinished operations) and run --resume-erase again.",
});

function erasurePendingRepair(requestId: ErasureRequestId): string {
  return `run ingestion-batch push --wiki <root> --resume-erase ${requestId} to finish the pending erasure.`;
}

const defaultStoreRepair =
  "wait for a running push to end and run the command again; if the store names another store ID or is corrupt, restore the matching store file or item-store-id.json. A broken store is never read as an empty one.";

const interruptedWriteRepair =
  "A push stopped part way. Run the same ingestion-batch push again; it rolls the interrupted write back and finishes.";

const busyStoreRepair =
  "wait for the running write to finish, or run state report to inspect it.";

export const storeFolderRepair =
  "make sure the item-store folder is a readable, writable directory and run the command again.";

export class ItemStoreProblem extends Error {
  readonly reason: StoreRefusalReason;
  readonly repair: string;

  constructor(
    message: string,
    reason: StoreRefusalReason,
    repair = defaultStoreRepair,
  ) {
    super(message);
    this.name = "ItemStoreProblem";
    this.reason = reason;
    this.repair = repair;
  }
}

export class ItemStoreBatchFindings extends Error {
  readonly findings: readonly BatchFinding[];

  constructor(findings: readonly BatchFinding[]) {
    super("batch refused inside item store transaction");
    this.name = "ItemStoreBatchFindings";
    this.findings = findings;
  }
}

export class ItemStoreEpochStale extends Error {
  readonly storeEpoch: StoreEpoch;

  constructor(storeEpoch: StoreEpoch) {
    super(`item store epoch is ${String(storeEpoch)}`);
    this.name = "ItemStoreEpochStale";
    this.storeEpoch = storeEpoch;
  }
}

export class ItemStoreErasurePending extends Error {
  readonly requestId: ErasureRequestId;

  constructor(requestId: ErasureRequestId) {
    super(`an erasure is pending for request ${requestId}`);
    this.name = "ItemStoreErasurePending";
    this.requestId = requestId;
  }
}

export function refuseStoreLayout(message: string): never {
  throw new ItemStoreProblem(message, "corrupt");
}

function isInaccessiblePathCode(code: unknown): boolean {
  return code === "ENOTDIR" || code === "EACCES" || code === "EPERM";
}

function isReadonlySqliteCode(code: unknown): boolean {
  return (
    typeof code === "string" &&
    (code.startsWith("SQLITE_READONLY") || code === "SQLITE_CANTOPEN")
  );
}

type StoreWritability =
  | { readonly kind: "writable" }
  | { readonly kind: "denied" }
  | { readonly kind: "unknown"; readonly code: string };

function storeWritabilityOf(storePath: string): StoreWritability {
  try {
    accessSync(dirname(storePath), constants.W_OK);
    accessSync(storePath, constants.W_OK);
    return { kind: "writable" };
  } catch (error) {
    const code = errorCode(error);
    if (
      code === "EACCES" ||
      code === "EPERM" ||
      code === "EROFS" ||
      code === "ENOENT"
    ) {
      return { kind: "denied" };
    }
    return { kind: "unknown", code: code ?? "unknown error" };
  }
}

function rollbackRefusalOf(storePath: string): {
  readonly reason: "interrupted-write" | "store-error";
  readonly message: string;
} | null {
  const writability = storeWritabilityOf(storePath);
  switch (writability.kind) {
    case "writable":
      return {
        reason: "interrupted-write",
        message: refusalLine({
          problem:
            "The item store cannot be used: its last write never finished.",
          repair: `${interruptedWriteRepair}`,
        }),
      };
    case "unknown":
      return {
        reason: "store-error",
        message: refusalLine({
          problem: `The item store cannot be used: its last write never finished, and checking whether the store can be written failed (${writability.code}).`,
          repair: `${defaultStoreRepair}`,
        }),
      };
    case "denied":
      return null;
    default: {
      const unhandled: never = writability;
      return unhandled;
    }
  }
}

export function storeRefusalFrom(
  error: unknown,
  storePath: string,
): {
  readonly reason: StoreRefusalReason;
  readonly message: string;
  readonly pendingRequestId?: ErasureRequestId;
} {
  if (error instanceof ItemStoreErasurePending) {
    return {
      reason: "erasure-pending",
      message: refusalLine({
        problem: `The item store has a pending erasure (${error.requestId}).`,
        repair: `${erasurePendingRepair(error.requestId)}`,
      }),
      pendingRequestId: error.requestId,
    };
  }
  if (error instanceof ItemStoreProblem) {
    return {
      reason: error.reason,
      message: refusalLine({
        problem: `The item store cannot be used: ${error.message}.`,
        repair: `${error.repair}`,
      }),
    };
  }
  const code: unknown = Reflect.get(Object(error), "code");
  if (
    typeof code === "string" &&
    (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED"))
  ) {
    return {
      reason: "busy",
      message: refusalLine({
        problem: "The item store cannot be used: the store is busy.",
        repair: `${busyStoreRepair}`,
      }),
    };
  }
  if (code === "SQLITE_CORRUPT" || code === "SQLITE_NOTADB") {
    return {
      reason: "corrupt",
      message: refusalLine({
        problem: "The item store cannot be used: the store file is corrupt.",
        repair: `${defaultStoreRepair}`,
      }),
    };
  }
  const rollback =
    code === "SQLITE_READONLY_ROLLBACK" ? rollbackRefusalOf(storePath) : null;
  if (rollback !== null) return rollback;
  if (isReadonlySqliteCode(code) || code === "EACCES" || code === "EPERM") {
    return {
      reason: "not-writable",
      message: refusalLine({
        problem:
          "The item store cannot be used: the store or its folder is not writable.",
        repair: `${storeFolderRepair}`,
      }),
    };
  }
  if (isInaccessiblePathCode(code)) {
    return {
      reason: "not-writable",
      message: refusalLine({
        problem:
          "The item store cannot be used: the item-store path cannot be accessed.",
        repair: `${storeFolderRepair}`,
      }),
    };
  }
  return {
    reason: "store-error",
    message: refusalLine({
      problem: `The item store cannot be used: the store cannot be opened (${typeof code === "string" ? code : "unknown error"}).`,
      repair: `${defaultStoreRepair}`,
    }),
  };
}
