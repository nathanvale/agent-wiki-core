import { basename, dirname, resolve } from "node:path";
import type { commonCauses, TransactionProof } from "agent-cli-kernel";
import { checkBatch } from "../../ingestion/batch/rules.ts";
import type {
  BatchFinding,
  BatchV1,
  StoreEpoch,
} from "../../ingestion/batch/rules.ts";
import type { ErasureRequestId } from "../../ingestion/erasure/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import { readBoundedUtf8File } from "../../shared/bounded-file.ts";
import type { OpenItemStore } from "../../shared/item-store/database.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import type { StoreRefusalReason } from "../../shared/item-store/rules.ts";
import { readOpenStoreCaptureContext } from "../../shared/item-store/push.ts";
import type { PushWriteOutcome } from "../../shared/item-store/push.ts";
import type { LocalDay } from "../../shared/local-day/rules.ts";
import { singleLine } from "../../shared/text/rules.ts";
import { captureSummaryLine } from "./plain/rules.ts";
import {
  type CaptureId,
  type CaptureRefersToSpan,
  buildCaptureBatchRaw,
  captureSpanLabel,
  reflectionTextLimitBytes,
} from "./rules.ts";

export const reflectionWriteEffect = "item-store.write";

export type CaptureWriteRefusal =
  | {
      readonly kind: "store";
      readonly reason: StoreRefusalReason;
      readonly message: string;
      readonly pendingRequestId?: ErasureRequestId;
    }
  | {
      readonly kind: "epoch-stale";
      readonly storeEpoch: StoreEpoch;
    }
  | {
      readonly kind: "batch-refused";
      readonly findings: readonly BatchFinding[];
    }
  | { readonly kind: "retracted" };

type CaptureRefusalCause =
  | "DOMAIN_PRECONDITION_UNMET"
  | "DOMAIN_INGESTION_BATCH_REFUSED"
  | "DOMAIN_INGESTION_EPOCH_STALE"
  | "DOMAIN_INGESTION_ERASURE_PENDING"
  | "DOMAIN_INGESTION_STORE_BELOW_FLOOR"
  | "DOMAIN_INGESTION_HELD"
  | "DOMAIN_INGESTION_UNRESOLVED"
  | "DOMAIN_INGESTION_UNAVAILABLE";

export type CaptureCommandOutcome =
  | {
      readonly kind: "completed";
      readonly message: string;
      readonly data: PushWriteOutcome["reply"] & {
        readonly locator: string;
        readonly recordTitle: string;
        readonly about: string;
      };
      readonly transaction: Extract<
        TransactionProof<typeof reflectionWriteEffect>,
        { readonly transactionState: "completed" }
      >;
    }
  | {
      readonly kind: "unconfirmed";
      readonly message: string;
      readonly diagnosticReason: string;
      readonly transaction: TransactionProof<typeof reflectionWriteEffect>;
    }
  | {
      readonly kind: "refused";
      readonly causeCode: CaptureRefusalCause;
      readonly message: string;
      readonly data:
        | { readonly findings: readonly BatchFinding[] }
        | { readonly storeEpoch: StoreEpoch }
        | { readonly requestId: ErasureRequestId }
        | null;
      readonly diagnosticReason: string | null;
    };

export function stripRepairSuffix(message: string): string {
  const clean = singleLine(message);
  const repairIndex = clean.lastIndexOf("Repair:");
  return repairIndex >= 0 ? clean.slice(0, repairIndex).trimEnd() : clean;
}

function storeRepairOf(message: string): string | null {
  const clean = singleLine(message);
  const repairIndex = clean.lastIndexOf("Repair:");
  return repairIndex >= 0
    ? clean.slice(repairIndex + "Repair:".length).trim()
    : null;
}

export function captureRefusalLine(causeWords: string, repair: string): string {
  return `${singleLine(causeWords)} Repair: ${singleLine(repair)}`;
}

export function preconditionRefusal(
  message: string,
  diagnosticReason: string | null,
): Extract<CaptureCommandOutcome, { readonly kind: "refused" }> {
  return {
    kind: "refused",
    causeCode: "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
    message,
    data: null,
    diagnosticReason,
  };
}

function mapStateTransactionRefusal(
  kind: string,
): Extract<CaptureCommandOutcome, { readonly kind: "refused" }> {
  if (kind === "held-lock" || kind === "busy") {
    return {
      kind: "refused",
      causeCode: "DOMAIN_INGESTION_HELD",
      message: captureRefusalLine(
        "Another reflection capture or write is already running for this wiki.",
        "wait for the running write to finish, or run state report to inspect it, then run reflection add again.",
      ),
      data: null,
      diagnosticReason: kind,
    };
  }
  if (kind === "unresolved-case") {
    return {
      kind: "refused",
      causeCode: "DOMAIN_INGESTION_UNRESOLVED",
      message: captureRefusalLine(
        "An earlier reflection capture for this wiki never finished and could not be closed automatically.",
        "run state report to inspect the earlier unfinished capture, then run reflection add again.",
      ),
      data: null,
      diagnosticReason: kind,
    };
  }
  return {
    kind: "refused",
    causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
    message: captureRefusalLine(
      "The tool's state folder cannot accept a reflection capture.",
      "check permissions and layout of the tool's state folder, then run reflection add again.",
    ),
    data: null,
    diagnosticReason: kind,
  };
}

function mapWriteRefusal(
  refusal: CaptureWriteRefusal | null,
): Extract<CaptureCommandOutcome, { readonly kind: "refused" }> {
  if (refusal === null) {
    return {
      kind: "refused",
      causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
      message: captureRefusalLine(
        "The reflection capture stopped before writing to the item store.",
        "check permissions and layout of the tool's state folder, then run reflection add again.",
      ),
      data: null,
      diagnosticReason: "unchanged",
    };
  }
  switch (refusal.kind) {
    case "batch-refused":
      return {
        kind: "refused",
        causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
        message: captureRefusalLine(
          "The reflection capture did not satisfy the item store contract for this wiki.",
          "check the wiki's reflection source, reflection kind, and record settings, then run reflection add again.",
        ),
        data: { findings: refusal.findings.map((finding) => ({ ...finding })) },
        diagnosticReason: "capture-refused",
      };
    case "epoch-stale":
      return {
        kind: "refused",
        causeCode: "DOMAIN_INGESTION_EPOCH_STALE",
        message: captureRefusalLine(
          `The item store epoch changed to ${String(refusal.storeEpoch)} during capture.`,
          "run reflection add again so it reads the current store epoch.",
        ),
        data: { storeEpoch: refusal.storeEpoch },
        diagnosticReason: "epoch-stale",
      };
    case "retracted":
      return preconditionRefusal(
        captureRefusalLine(
          "This reflection capture was already retracted today and cannot be re-captured under the same ID.",
          "capture on a later day or with updated wording, then run reflection add again.",
        ),
        "capture-retracted",
      );
    case "store": {
      const causePart = stripRepairSuffix(refusal.message);
      switch (refusal.reason) {
        case "busy":
          return {
            kind: "refused",
            causeCode: "DOMAIN_INGESTION_HELD",
            message: captureRefusalLine(
              "Another write to this item store is already running.",
              "wait for the running write to finish, or run state report to inspect it, then run reflection add again.",
            ),
            data: null,
            diagnosticReason: "busy",
          };
        case "erasure-pending":
          return {
            kind: "refused",
            causeCode: "DOMAIN_INGESTION_ERASURE_PENDING",
            message: captureRefusalLine(
              causePart,
              "run state report and follow its step to finish the pending erasure, then run reflection add again.",
            ),
            data:
              refusal.pendingRequestId === undefined
                ? null
                : { requestId: refusal.pendingRequestId },
            diagnosticReason: "erasure-pending",
          };
        case "below-floor":
          return {
            kind: "refused",
            causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
            message: captureRefusalLine(
              causePart,
              "restore a current item store or replace an invalid epoch-floor file with a trusted epoch value, then run reflection add again.",
            ),
            data: null,
            diagnosticReason: "below-floor",
          };
        case "interrupted-write":
          return preconditionRefusal(
            captureRefusalLine(
              causePart,
              `${storeRepairOf(refusal.message) ?? "finish the interrupted push named above."} Then run reflection add again.`,
            ),
            refusal.reason,
          );
        case "not-writable":
        case "newer-format":
        case "identity":
        case "corrupt":
        case "store-error":
          return preconditionRefusal(
            captureRefusalLine(
              causePart,
              "fix the item store problem named above, then run reflection add again.",
            ),
            refusal.reason,
          );
        default: {
          const unhandled: never = refusal.reason;
          return unhandled;
        }
      }
    }
    default: {
      const unhandled: never = refusal;
      return unhandled;
    }
  }
}

export function readReflectionText(
  rawTextFile: string,
  maxCharacters: number,
):
  | { readonly ok: true; readonly trimmedText: string }
  | {
      readonly ok: false;
      readonly message: string;
      readonly reason: string;
    } {
  const fileRepair = `pass --text-file one regular UTF-8 file of at most ${String(reflectionTextLimitBytes)} bytes, then run reflection add again.`;
  if (rawTextFile.trim() === "") {
    return {
      ok: false,
      message: captureRefusalLine(
        "The --text-file path cannot be blank.",
        fileRepair,
      ),
      reason: "text-file-blank",
    };
  }
  if (rawTextFile.endsWith("/") || rawTextFile.endsWith("\\")) {
    return {
      ok: false,
      message: captureRefusalLine(
        "The --text-file path cannot name a directory.",
        fileRepair,
      ),
      reason: "text-file-not-file",
    };
  }
  const absolute = resolve(rawTextFile);
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    reflectionTextLimitBytes,
  );
  if (!read.ok) {
    return {
      ok: false,
      message: captureRefusalLine(
        `The --text-file cannot be read (${read.reason}).`,
        fileRepair,
      ),
      reason: `text-file-${read.reason}`,
    };
  }
  const trimmedText = read.text.trim();
  if (trimmedText === "") {
    return {
      ok: false,
      message: captureRefusalLine(
        "The reflection text in --text-file is empty.",
        "write non-empty words to --text-file and run reflection add again.",
      ),
      reason: "text-empty",
    };
  }
  const characterCount = [...trimmedText].length;
  if (characterCount > maxCharacters) {
    return {
      ok: false,
      message: captureRefusalLine(
        `The reflection text in --text-file is ${String(characterCount)} characters, over the ${String(maxCharacters)}-character limit.`,
        `shorten the text in --text-file to at most ${String(maxCharacters)} characters and run reflection add again.`,
      ),
      reason: "text-too-long",
    };
  }
  return { ok: true, trimmedText };
}

export type PreparedCaptureBatch = {
  readonly kind: "ready";
  readonly batch: BatchV1;
  readonly selection: ItemStoreSelection;
  readonly storeEpoch: StoreEpoch;
  readonly waitingRecords: ReadonlySet<string>;
  readonly nowFiled: readonly string[];
  readonly arrivedAt: string;
};

export function prepareCaptureInOpenStore(input: {
  readonly openedStore: OpenItemStore;
  readonly selection: ItemStoreSelection;
  readonly declarations: IngestionDeclarations;
  readonly reflectionSource: string;
  readonly reflectionKind: string;
  readonly recordId: string;
  readonly captureId: CaptureId;
  readonly locator: string;
  readonly text: string;
  readonly nowIso: string;
  readonly refersTo?: CaptureRefersToSpan;
}):
  | { readonly kind: "ready"; readonly ready: PreparedCaptureBatch }
  | { readonly kind: "refused"; readonly refusal: CaptureWriteRefusal } {
  const contextRead = readOpenStoreCaptureContext(
    input.openedStore,
    input.reflectionSource,
    input.captureId,
  );
  if (contextRead.kind === "refused") {
    return {
      kind: "refused",
      refusal: {
        kind: "store",
        reason: contextRead.reason,
        message: contextRead.message,
        ...(contextRead.pendingRequestId === undefined
          ? {}
          : { pendingRequestId: contextRead.pendingRequestId }),
      },
    };
  }
  if (contextRead.kind === "epoch-stale") {
    return {
      kind: "refused",
      refusal: { kind: "epoch-stale", storeEpoch: contextRead.storeEpoch },
    };
  }
  if (contextRead.kind === "batch-refused") {
    return {
      kind: "refused",
      refusal: { kind: "batch-refused", findings: contextRead.findings },
    };
  }
  if (contextRead.value.kind === "retracted") {
    return { kind: "refused", refusal: { kind: "retracted" } };
  }
  const occurred =
    contextRead.value.existingItem.kind === "dated"
      ? contextRead.value.existingItem.occurred
      : input.nowIso;
  const rawBatch = buildCaptureBatchRaw({
    reflectionSource: input.reflectionSource,
    reflectionKind: input.reflectionKind,
    recordId: input.recordId,
    captureId: input.captureId,
    locator: input.locator,
    text: input.text,
    occurred,
    storeEpoch: contextRead.value.storeEpoch,
    ...(input.refersTo === undefined ? {} : { refersTo: input.refersTo }),
  });
  const checked = checkBatch(rawBatch, input.declarations);
  if (!checked.ok) {
    return {
      kind: "refused",
      refusal: { kind: "batch-refused", findings: checked.findings },
    };
  }
  return {
    kind: "ready",
    ready: {
      kind: "ready",
      batch: checked.value,
      selection: input.selection,
      storeEpoch: contextRead.value.storeEpoch,
      waitingRecords: new Set(),
      nowFiled: [],
      arrivedAt: input.nowIso,
    },
  };
}

export function buildCaptureOutcome(input: {
  readonly outcome:
    | {
        readonly kind: "ran";
        readonly proof: TransactionProof<typeof reflectionWriteEffect>;
      }
    | { readonly kind: string };
  readonly written: {
    readonly result: PushWriteOutcome | null;
    readonly refusal: CaptureWriteRefusal | null;
    readonly confirmed: boolean;
  };
  readonly locator: string;
  readonly recordTitle: string;
  readonly todayLocalDate: LocalDay;
  readonly refersTo?: CaptureRefersToSpan;
}): CaptureCommandOutcome {
  const { outcome, written } = input;
  if (outcome.kind !== "ran") return mapStateTransactionRefusal(outcome.kind);
  if (!("proof" in outcome)) return mapStateTransactionRefusal(outcome.kind);
  if (outcome.proof.transactionState === "unchanged") {
    return mapWriteRefusal(written.refusal);
  }
  const writeResult = written.result;
  if (
    outcome.proof.transactionState !== "completed" ||
    !written.confirmed ||
    writeResult === null
  ) {
    return {
      kind: "unconfirmed",
      message: captureRefusalLine(
        "The reflection capture started and its store receipt could not be read back.",
        "run state report to inspect the unfinished capture, then run the same reflection add again today (or on a later day check the weekly check-in before capturing again).",
      ),
      diagnosticReason:
        written.refusal !== null && written.refusal.kind === "store"
          ? written.refusal.reason
          : "unconfirmed",
      transaction: outcome.proof,
    };
  }
  const about = captureSpanLabel(input.todayLocalDate, input.refersTo);
  return {
    kind: "completed",
    message: captureSummaryLine(input.recordTitle, about),
    data: {
      ...writeResult.reply,
      locator: input.locator,
      recordTitle: input.recordTitle,
      about,
    },
    transaction: outcome.proof,
  };
}
