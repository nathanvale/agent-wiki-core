import type { BatchFinding, StoreEpoch } from "../../ingestion/batch/rules.ts";

export type StoreRefusalReason =
  | "busy"
  | "not-writable"
  | "newer-format"
  | "identity"
  | "corrupt"
  | "store-error";

const defaultStoreRepair =
  "wait for a running push to end and run the command again; if the store names another store ID or is corrupt, restore the matching store file or item-store-id.json. A broken store is never read as an empty one.";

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

export function storeRefusalFrom(error: unknown): {
  readonly reason: StoreRefusalReason;
  readonly message: string;
} {
  if (error instanceof ItemStoreProblem) {
    return {
      reason: error.reason,
      message: `The item store cannot be used: ${error.message}. Repair: ${error.repair}`,
    };
  }
  const code: unknown = Reflect.get(Object(error), "code");
  if (code === "SQLITE_BUSY" || code === "SQLITE_LOCKED") {
    return {
      reason: "busy",
      message: `The item store cannot be used: the store is busy. Repair: ${busyStoreRepair}`,
    };
  }
  if (code === "SQLITE_CORRUPT" || code === "SQLITE_NOTADB") {
    return {
      reason: "corrupt",
      message: `The item store cannot be used: the store file is corrupt. Repair: ${defaultStoreRepair}`,
    };
  }
  if (isReadonlySqliteCode(code) || code === "EACCES" || code === "EPERM") {
    return {
      reason: "not-writable",
      message: `The item store cannot be used: the store or its folder is not writable. Repair: ${storeFolderRepair}`,
    };
  }
  if (isInaccessiblePathCode(code)) {
    return {
      reason: "not-writable",
      message: `The item store cannot be used: the item-store path cannot be accessed. Repair: ${storeFolderRepair}`,
    };
  }
  return {
    reason: "store-error",
    message: `The item store cannot be used: the store cannot be opened (${typeof code === "string" ? code : "unknown error"}). Repair: ${defaultStoreRepair}`,
  };
}
