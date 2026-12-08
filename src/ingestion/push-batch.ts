import type {
  commonCauses,
  StateCapability,
  TransactionProof,
} from "agent-cli-kernel";
import type { NoteSurface } from "../note-surface/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import { openItemStoreForPush } from "../shared/item-store/database.ts";
import type { BatchWriteOutcome } from "../shared/item-store/database.ts";
import {
  checkBatchRetractionsInOpenStore,
  readPushReceipt,
  writeBatchToOpenItemStore,
} from "../shared/item-store/push.ts";
import type { PushWriteOutcome } from "../shared/item-store/push.ts";
import { batchContract } from "./batch/rules.ts";
import type { BatchFinding, StoreEpoch } from "./batch/rules.ts";
import type { ErasureRequestId } from "./erasure/rules.ts";
import type { IngestionOption } from "./option.ts";
import {
  batchRefusedMessage,
  ensureRefusalLine,
  epochStaleRefusalText,
  pushStateRefusalMessage,
  pushSuccessMessage,
} from "./plain.ts";
import { preparePush } from "./prepare.ts";
import type { PreparedBatchPush } from "./prepare.ts";
import {
  pushStateCauseCode,
  storeRefusalCauseCode,
  unchangedPushReply,
  unconfirmedPushReply,
} from "./push-outcomes.ts";
import type { StoreWriteRefusal } from "./push-outcomes.ts";

const writeEffect = "item-store.write";

type BatchPushRefusalCause =
  | "DOMAIN_PRECONDITION_UNMET"
  | "DOMAIN_INGESTION_BATCH_REFUSED"
  | "DOMAIN_INGESTION_EPOCH_STALE"
  | "DOMAIN_INGESTION_ERASURE_PENDING"
  | "DOMAIN_INGESTION_STORE_BELOW_FLOOR"
  | "DOMAIN_INGESTION_HELD"
  | "DOMAIN_INGESTION_UNRESOLVED"
  | "DOMAIN_INGESTION_UNAVAILABLE";

type BatchPushDiagnostic =
  | { readonly reason: string }
  | { readonly reason: "epoch-stale"; readonly storeEpoch: StoreEpoch }
  | {
      readonly reason: "findings";
      readonly findingCount: number;
      readonly kinds: readonly string[];
    };

export type BatchPushCommandOutcome =
  | {
      readonly kind: "completed";
      readonly message: string;
      readonly data: PushWriteOutcome["reply"];
      readonly transaction: Extract<
        TransactionProof<"item-store.write">,
        { readonly transactionState: "completed" }
      >;
    }
  | {
      readonly kind: "unconfirmed";
      readonly message: string;
      readonly diagnosticReason: string;
      readonly transaction: TransactionProof<"item-store.write">;
    }
  | {
      readonly kind: "refused";
      readonly causeCode: BatchPushRefusalCause;
      readonly message: string;
      readonly data:
        | {
            readonly findings: readonly BatchFinding[];
            readonly accepts: typeof batchContract;
          }
        | { readonly storeEpoch: StoreEpoch }
        | { readonly requestId: ErasureRequestId }
        | null;
      readonly diagnostic: BatchPushDiagnostic | null;
    };

type PushTransactionState = {
  result: PushWriteOutcome | null;
  refusal: StoreWriteRefusal | null;
  confirmed: boolean;
};

function recordWriteOutcome(
  written: PushTransactionState,
  writeOutcome: BatchWriteOutcome<PushWriteOutcome>,
): void {
  switch (writeOutcome.kind) {
    case "ok":
      written.result = writeOutcome.value;
      return;
    case "batch-refused":
      written.refusal = {
        kind: "batch-refused",
        findings: writeOutcome.findings,
      };
      return;
    case "epoch-stale":
      written.refusal = {
        kind: "epoch-stale",
        storeEpoch: writeOutcome.storeEpoch,
      };
      return;
    case "refused":
      written.refusal = {
        kind: "store",
        reason: writeOutcome.reason,
        message: writeOutcome.message,
        ...(writeOutcome.pendingRequestId === undefined
          ? {}
          : { pendingRequestId: writeOutcome.pendingRequestId }),
      };
      return;
    default: {
      const unhandled: never = writeOutcome;
      void unhandled;
    }
  }
}

function refusalFromRetractionCheck(
  checked: Exclude<
    ReturnType<typeof checkBatchRetractionsInOpenStore>,
    { readonly kind: "ok" }
  >,
): StoreWriteRefusal {
  switch (checked.kind) {
    case "batch-refused":
      return { kind: "batch-refused", findings: checked.findings };
    case "epoch-stale":
      return { kind: "epoch-stale", storeEpoch: checked.storeEpoch };
    case "refused":
      return {
        kind: "store",
        reason: checked.reason,
        message: checked.message,
      };
    default: {
      const unhandled: never = checked;
      return unhandled;
    }
  }
}

async function runPushTransaction(
  state: IngestionOption["state"],
  stateContext: StateCapability<typeof writeEffect>,
  identity: string,
  ready: PreparedBatchPush,
) {
  const written: PushTransactionState = {
    result: null,
    refusal: null,
    confirmed: false,
  };
  const outcome = await state.transaction(
    stateContext,
    {
      command: identity,
      scope: {
        resources: [
          { resource: "item-store", path: ready.selection.path },
          { resource: "item-store", key: ready.selection.storeId },
        ],
      },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      const opened = openItemStoreForPush(ready.selection);
      if (opened.kind === "refused") {
        written.refusal = {
          kind: "store",
          reason: opened.reason,
          message: opened.message,
          ...(opened.pendingRequestId === undefined
            ? {}
            : { pendingRequestId: opened.pendingRequestId }),
        };
        return;
      }
      try {
        const checked = checkBatchRetractionsInOpenStore(
          opened.store,
          ready.batch,
        );
        if (checked.kind !== "ok") {
          written.refusal = refusalFromRetractionCheck(checked);
          return;
        }
        await transaction.record(
          writeEffect,
          () => {
            recordWriteOutcome(
              written,
              writeBatchToOpenItemStore(
                opened.store,
                ready.batch,
                published.operationId,
                ready.arrivedAt,
                {
                  waitingRecords: ready.waitingRecords,
                  nowFiled: ready.nowFiled,
                },
              ),
            );
            return Promise.resolve();
          },
          () => {
            if (written.refusal !== null) {
              written.confirmed = false;
              return Promise.resolve(false);
            }
            const read = readPushReceipt(
              ready.selection,
              published.operationId,
            );
            written.confirmed = read.kind === "ok" && read.value !== null;
            return Promise.resolve(written.confirmed);
          },
        );
      } finally {
        opened.store.close();
      }
    },
  );
  return { outcome, written };
}

function preparedBatchRefusalOutcome(
  push: Exclude<Awaited<ReturnType<typeof preparePush>>, PreparedBatchPush>,
): BatchPushCommandOutcome {
  switch (push.kind) {
    case "refused": {
      const causeCode =
        push.reason === undefined
          ? ("DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses)
          : storeRefusalCauseCode(push.reason);
      return {
        kind: "refused",
        causeCode,
        message: ensureRefusalLine(
          push.message,
          "correct the file or folder named above and run the command again.",
        ),
        data:
          push.reason === "erasure-pending" &&
          push.pendingRequestId !== undefined
            ? { requestId: push.pendingRequestId }
            : null,
        diagnostic:
          push.stateFolderUnresolved === true
            ? null
            : { reason: push.reason ?? "precondition" },
      };
    }
    case "epoch-stale":
      return {
        kind: "refused",
        causeCode: "DOMAIN_INGESTION_EPOCH_STALE",
        message: epochStaleRefusalText(push.storeEpoch),
        data: { storeEpoch: push.storeEpoch },
        diagnostic: { reason: "epoch-stale", storeEpoch: push.storeEpoch },
      };
    case "batch-refused": {
      const findings = push.findings.map((finding) => ({ ...finding }));
      return {
        kind: "refused",
        causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
        message: batchRefusedMessage(findings),
        data: { findings, accepts: batchContract },
        diagnostic: {
          reason: "findings",
          findingCount: findings.length,
          kinds: [...new Set(findings.map((finding) => finding.kind))],
        },
      };
    }
    default: {
      const unhandled: never = push;
      return unhandled;
    }
  }
}

export async function runBatchPushCommand(input: {
  readonly cli: string;
  readonly identity: string;
  readonly wikiRoot: string;
  readonly batchPath: string;
  readonly ingestion: IngestionOption;
  readonly calendar: WikiCalendar;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly surface: NoteSurface;
}): Promise<BatchPushCommandOutcome> {
  const push = await preparePush({
    cli: input.cli,
    wikiRoot: input.wikiRoot,
    batchPath: input.batchPath,
    ingestion: input.ingestion,
    calendar: input.calendar,
    environment: input.environment,
    surface: input.surface,
  });
  if (push.kind !== "ready") {
    return preparedBatchRefusalOutcome(push);
  }
  const { outcome, written } = await runPushTransaction(
    input.ingestion.state,
    input.stateContext,
    input.identity,
    push,
  );
  if (outcome.kind !== "ran") {
    const causeCode = pushStateCauseCode(outcome.kind);
    return {
      kind: "refused",
      causeCode,
      message: pushStateRefusalMessage(causeCode),
      data: null,
      diagnostic: { reason: outcome.kind },
    };
  }
  if (outcome.proof.transactionState === "unchanged") {
    const reply = unchangedPushReply(written.refusal);
    return {
      kind: "refused",
      causeCode: reply.causeCode,
      message: reply.message,
      data: reply.data,
      diagnostic: { reason: reply.diagnosticReason },
    };
  }
  const writeResult = written.result;
  if (
    outcome.proof.transactionState !== "completed" ||
    !written.confirmed ||
    writeResult === null
  ) {
    const reply = unconfirmedPushReply(written.refusal);
    return {
      kind: "unconfirmed",
      message: reply.message,
      diagnosticReason: reply.diagnosticReason,
      transaction: outcome.proof,
    };
  }
  return {
    kind: "completed",
    message: pushSuccessMessage(writeResult.reply, writeResult.coverageAdded),
    data: writeResult.reply,
    transaction: outcome.proof,
  };
}
