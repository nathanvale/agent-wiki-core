import type { Database } from "bun:sqlite";
import { parseStoreEpoch } from "../../ingestion/batch/rules.ts";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import {
  readingStore,
  refuseStoreLayout,
  storeFormatVersionOf,
} from "./database.ts";
import type { StoreOutcome } from "./database.ts";
import type { ItemStoreSelection } from "./identity.ts";

type PushReceipt =
  | {
      readonly kind: "recorded";
      readonly operationId: string;
      readonly sequence: number;
      readonly batchFingerprint: string;
      readonly added: number;
      readonly revised: number;
      readonly unchanged: number;
      readonly retracted: number;
      readonly retractionsUnchanged: number;
      readonly readThrough: number;
      readonly arrivedAt: string | null;
      readonly storeEpoch: StoreEpoch;
    }
  | {
      readonly kind: "cleared";
      readonly operationId: string;
      readonly sequence: number;
      readonly readThrough: number;
      readonly arrivedAt: string | null;
      readonly storeEpoch: StoreEpoch;
    };

type ReceiptRow = {
  readonly operation_id: string;
  readonly sequence: number;
  readonly batch_fingerprint: string | null;
  readonly added: number | null;
  readonly revised: number | null;
  readonly unchanged: number | null;
  readonly retracted: number | null;
  readonly retractions_unchanged: number | null;
  readonly highest_arrival: number;
  readonly arrived_at: string | null;
  readonly store_epoch: number;
};

function receiptFrom(row: ReceiptRow): PushReceipt {
  const storeEpoch = parseStoreEpoch(row.store_epoch);
  if (storeEpoch === null) {
    refuseStoreLayout(
      'the store table "receipts" holds an invalid store_epoch',
    );
  }
  const fields = [
    row.batch_fingerprint,
    row.added,
    row.revised,
    row.unchanged,
    row.retracted,
    row.retractions_unchanged,
  ];
  if (fields.every((value) => value === null)) {
    return {
      kind: "cleared",
      operationId: row.operation_id,
      sequence: row.sequence,
      readThrough: row.highest_arrival,
      arrivedAt: row.arrived_at,
      storeEpoch,
    };
  }
  if (
    row.batch_fingerprint === null ||
    row.added === null ||
    row.revised === null ||
    row.unchanged === null ||
    row.retracted === null ||
    row.retractions_unchanged === null
  ) {
    refuseStoreLayout(
      'the store table "receipts" holds a partially cleared receipt',
    );
  }
  return {
    kind: "recorded",
    operationId: row.operation_id,
    sequence: row.sequence,
    batchFingerprint: row.batch_fingerprint,
    added: row.added,
    revised: row.revised,
    unchanged: row.unchanged,
    retracted: row.retracted,
    retractionsUnchanged: row.retractions_unchanged,
    readThrough: row.highest_arrival,
    arrivedAt: row.arrived_at,
    storeEpoch,
  };
}

function receiptColumnsFor(formatVersion: number): string {
  return formatVersion >= 6
    ? "operation_id, sequence, batch_fingerprint, added, revised, unchanged, retracted, retractions_unchanged, highest_arrival, arrived_at, store_epoch"
    : formatVersion >= 4
      ? "operation_id, sequence, batch_fingerprint, added, revised, unchanged, 0 AS retracted, 0 AS retractions_unchanged, highest_arrival, arrived_at, 0 AS store_epoch"
      : "operation_id, sequence, batch_fingerprint, added, revised, unchanged, 0 AS retracted, 0 AS retractions_unchanged, highest_arrival, NULL AS arrived_at, 0 AS store_epoch";
}

export function readLatestPushReceipt(
  itemStore: Database,
  formatVersion: number,
): PushReceipt | null {
  const row = itemStore
    .query<ReceiptRow, []>(
      `SELECT ${receiptColumnsFor(formatVersion)} FROM receipts ORDER BY sequence DESC LIMIT 1`,
    )
    .get();
  return row === null ? null : receiptFrom(row);
}

export function readPushReceipt(
  selection: ItemStoreSelection,
  operationId: string,
): StoreOutcome<PushReceipt | null> {
  return readingStore(selection, (database) => {
    const formatVersion = storeFormatVersionOf(database);
    const row = database
      .query<ReceiptRow, [string]>(
        `SELECT ${receiptColumnsFor(formatVersion)} FROM receipts WHERE operation_id = ?`,
      )
      .get(operationId);
    return row === null ? null : receiptFrom(row);
  });
}
