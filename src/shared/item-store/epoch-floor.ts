import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { accessSync, constants, lstatSync, statSync } from "node:fs";
import {
  initialStoreEpoch,
  parseStoreEpoch,
} from "../../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import { parseErasureRequestId } from "../../ingestion/erasure/rules.ts";
import type { ErasureRequestId } from "../../ingestion/erasure/rules.ts";
import { readBoundedUtf8File } from "../bounded-file.ts";
import { writeRootedBytes } from "../wiki-write.ts";
import type { ItemStoreSelection } from "./identity.ts";
import {
  epochFloorRepair,
  ItemStoreErasurePending,
  ItemStoreProblem,
  refuseStoreLayout,
  storeFolderRepair,
} from "./refusals.ts";
import { readStoreEpoch } from "./retractions.ts";

const epochFloorLimitBytes = 64;
const nonNegativeIntegerPattern = /^(?:0|[1-9][0-9]*)$/;

type EpochFloorReadOutcome =
  | { readonly kind: "missing" }
  | { readonly kind: "present"; readonly floor: StoreEpoch }
  | { readonly kind: "invalid"; readonly reason: string };

function epochFloorFileName(storeId: string): string {
  return `${storeId}.epoch-floor`;
}

function parseEpochFloorText(text: string): StoreEpoch | null {
  let trimmed = text;
  if (trimmed.endsWith("\r\n")) {
    trimmed = trimmed.slice(0, -2);
  } else if (trimmed.endsWith("\n")) {
    trimmed = trimmed.slice(0, -1);
  }
  if (!nonNegativeIntegerPattern.test(trimmed)) return null;
  return parseStoreEpoch(Number(trimmed));
}

export function readEpochFloor(
  selection: ItemStoreSelection,
): EpochFloorReadOutcome {
  if (lstatSync(selection.folder, { throwIfNoEntry: false }) === undefined) {
    return { kind: "missing" };
  }
  const folderStat = statSync(selection.folder, { throwIfNoEntry: false });
  if (folderStat === undefined || !folderStat.isDirectory()) {
    throw new ItemStoreProblem(
      "the item-store path cannot be accessed",
      "not-writable",
      storeFolderRepair,
    );
  }
  accessSync(selection.folder, constants.R_OK | constants.X_OK);
  const read = readBoundedUtf8File(
    selection.folder,
    epochFloorFileName(selection.storeId),
    epochFloorLimitBytes,
  );
  if (!read.ok) {
    return read.reason === "missing"
      ? { kind: "missing" }
      : { kind: "invalid", reason: read.reason };
  }
  const floor = parseEpochFloorText(read.text);
  if (floor === null) {
    return { kind: "invalid", reason: "corrupt" };
  }
  return { kind: "present", floor };
}

export function raiseEpochFloor(
  selection: ItemStoreSelection,
  targetEpoch: StoreEpoch,
): StoreEpoch {
  const current = readEpochFloor(selection);
  if (current.kind === "invalid") {
    throw new ItemStoreProblem(
      `the epoch floor file cannot be used (${current.reason})`,
      "below-floor",
      epochFloorRepair,
    );
  }
  if (current.kind === "present" && current.floor >= targetEpoch) {
    return current.floor;
  }
  const fileName = epochFloorFileName(selection.storeId);
  const bytes = new TextEncoder().encode(`${String(targetEpoch)}\n`);
  writeRootedBytes(selection.folder, fileName, bytes, {
    tempRelativePath: `.${fileName}.tmp.${randomUUID()}`,
    verifyReadBack: true,
  });
  return targetEpoch;
}

export type ValidEpochFloor =
  | { readonly kind: "missing"; readonly floor: StoreEpoch }
  | { readonly kind: "present"; readonly floor: StoreEpoch };

export function requireEpochFloor(
  selection: ItemStoreSelection,
): ValidEpochFloor {
  const outcome = readEpochFloor(selection);
  switch (outcome.kind) {
    case "missing":
      return { kind: "missing", floor: initialStoreEpoch };
    case "present":
      return { kind: "present", floor: outcome.floor };
    case "invalid":
      throw new ItemStoreProblem(
        `the epoch floor file cannot be used (${outcome.reason})`,
        "below-floor",
        epochFloorRepair,
      );
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function readPendingErasureIdIn(
  itemStore: Database,
  formatVersion: number,
): ErasureRequestId | null {
  if (formatVersion < 6) return null;
  const rows = itemStore
    .query<{ request_id: string }, []>(
      "SELECT request_id FROM erasure_runs WHERE phase != 'completed'",
    )
    .all();
  if (rows.length === 0) return null;
  if (rows.length > 1) {
    refuseStoreLayout(
      'the store table "erasure_runs" holds more than one pending erasure',
    );
  }
  const requestId = parseErasureRequestId(rows[0]?.request_id);
  if (requestId === null) {
    refuseStoreLayout(
      'the store table "erasure_runs" holds an invalid request_id',
    );
  }
  return requestId;
}

export function assertOpenStoreEpochAndErasure(
  itemStore: Database,
  formatVersion: number,
  floorState: ValidEpochFloor,
  options: {
    readonly selection?: ItemStoreSelection;
    readonly allowPendingRequestId?: ErasureRequestId;
  } = {},
): {
  readonly dbEpoch: StoreEpoch;
  readonly pendingRequestId: ErasureRequestId | null;
} {
  const dbEpoch = readStoreEpoch(itemStore, formatVersion);
  const pendingRequestId = readPendingErasureIdIn(itemStore, formatVersion);
  let effectiveFloor = floorState;
  if (
    effectiveFloor.kind === "missing" &&
    dbEpoch > 0 &&
    pendingRequestId === null &&
    options.selection !== undefined
  ) {
    effectiveFloor = requireEpochFloor(options.selection);
  }
  if (effectiveFloor.kind === "present" && dbEpoch < effectiveFloor.floor) {
    throw new ItemStoreProblem(
      "the item store epoch is below its epoch floor",
      "below-floor",
      epochFloorRepair,
    );
  }
  if (
    floorState.kind === "missing" &&
    effectiveFloor.kind === "present" &&
    effectiveFloor.floor < dbEpoch &&
    pendingRequestId === null
  ) {
    throw new ItemStoreProblem(
      "the epoch floor file is below the item store epoch",
      "below-floor",
      epochFloorRepair,
    );
  }
  if (
    effectiveFloor.kind === "missing" &&
    dbEpoch > 0 &&
    pendingRequestId === null
  ) {
    throw new ItemStoreProblem(
      "the epoch floor file is missing beside an item store above epoch 0",
      "below-floor",
      epochFloorRepair,
    );
  }
  if (
    pendingRequestId !== null &&
    options.allowPendingRequestId !== pendingRequestId
  ) {
    throw new ItemStoreErasurePending(pendingRequestId);
  }
  return { dbEpoch, pendingRequestId };
}
