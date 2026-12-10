import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import {
  type BatchWriteOutcome,
  openItemStoreForPush,
} from "../../shared/item-store/database.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import {
  checkBatchRetractionsInOpenStore,
  readOpenStoreCaptureContext,
  writeBatchToOpenItemStore,
} from "../../shared/item-store/push.ts";
import {
  type CaptureWriteRefusal,
  prepareCaptureInOpenStore,
} from "./outcomes.ts";
import type { CaptureId } from "./rules.ts";

type CaptureItemWrite = {
  readonly selection: ItemStoreSelection;
  readonly declarations: IngestionDeclarations;
  readonly reflectionSource: string;
  readonly reflectionKind: string;
  readonly recordId: string;
  readonly captureId: CaptureId;
  readonly locator: string;
  readonly text: string;
  readonly nowIso: string;
  readonly operationId: string;
};

type CaptureItemWriteOutcome =
  | { readonly kind: "written"; readonly receiptId: string }
  | { readonly kind: "existing" }
  | { readonly kind: "refused"; readonly refusal: CaptureWriteRefusal };

function refusalOf(
  outcome: Exclude<BatchWriteOutcome<unknown>, { readonly kind: "ok" }>,
): CaptureWriteRefusal {
  switch (outcome.kind) {
    case "refused":
      return {
        kind: "store",
        reason: outcome.reason,
        message: outcome.message,
        ...(outcome.pendingRequestId === undefined
          ? {}
          : { pendingRequestId: outcome.pendingRequestId }),
      };
    case "batch-refused":
      return { kind: "batch-refused", findings: outcome.findings };
    case "epoch-stale":
      return { kind: "epoch-stale", storeEpoch: outcome.storeEpoch };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function captureStoreRefusal(
  selection: ItemStoreSelection,
): CaptureWriteRefusal | null {
  const opened = openItemStoreForPush(selection);
  if (opened.kind === "refused") return refusalOf(opened);
  opened.store.close();
  return null;
}

function rescueReceiptIdOf(operationId: string, captureId: CaptureId): string {
  return `${operationId}:rescue:${captureId}`;
}

export function writeCaptureItem(
  input: CaptureItemWrite,
): CaptureItemWriteOutcome {
  const opened = openItemStoreForPush(input.selection);
  if (opened.kind === "refused") {
    return { kind: "refused", refusal: refusalOf(opened) };
  }
  try {
    const existing = readOpenStoreCaptureContext(
      opened.store,
      input.reflectionSource,
      input.captureId,
    );
    if (
      existing.kind === "ok" &&
      existing.value.kind === "ready" &&
      existing.value.existingOccurred !== null
    ) {
      return { kind: "existing" };
    }
    const prepared = prepareCaptureInOpenStore({
      openedStore: opened.store,
      selection: input.selection,
      declarations: input.declarations,
      reflectionSource: input.reflectionSource,
      reflectionKind: input.reflectionKind,
      recordId: input.recordId,
      captureId: input.captureId,
      locator: input.locator,
      text: input.text,
      nowIso: input.nowIso,
    });
    if (prepared.kind === "refused") return prepared;
    const checked = checkBatchRetractionsInOpenStore(
      opened.store,
      prepared.ready.batch,
    );
    if (checked.kind !== "ok")
      return { kind: "refused", refusal: refusalOf(checked) };
    const receiptId = rescueReceiptIdOf(input.operationId, input.captureId);
    const written = writeBatchToOpenItemStore(
      opened.store,
      prepared.ready.batch,
      receiptId,
      prepared.ready.arrivedAt,
    );
    if (written.kind !== "ok")
      return { kind: "refused", refusal: refusalOf(written) };
    return { kind: "written", receiptId };
  } finally {
    opened.store.close();
  }
}
