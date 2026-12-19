import type {
  commonCauses,
  StateCapability,
  TransactionProof,
} from "agent-cli-kernel";
import type { NoteSurface } from "../note-surface/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import {
  ownerRequiredRefusal,
  ownerRequiredRepair,
} from "../shared/unattended/rules.ts";
import type { UnattendedMode } from "../shared/unattended/rules.ts";
import { refusalLine, repairLine } from "../shared/refusal-line.ts";
import { openItemStoreForPush } from "../shared/item-store/database.ts";
import type {
  BatchWriteOutcome,
  OpenItemStore,
} from "../shared/item-store/database.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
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
  | "DOMAIN_OWNER_REQUIRED"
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

type PushTransactionState<PrepareRefusal = never> = {
  result: PushWriteOutcome | null;
  refusal: StoreWriteRefusal | PrepareRefusal | null;
  confirmed: boolean;
};

function recordWriteOutcome<PrepareRefusal>(
  written: PushTransactionState<PrepareRefusal>,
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

type PushScopeResource =
  | { readonly resource: string; readonly path: string }
  | { readonly resource: string; readonly key: string };

type PreparedBatchPushSource<PrepareRefusal = never> =
  | { readonly kind: "prepared"; readonly ready: PreparedBatchPush }
  | {
      readonly kind: "open-store";
      readonly selection: ItemStoreSelection;
      readonly prepareInOpenStore: (openedStore: OpenItemStore) =>
        | { readonly kind: "ready"; readonly ready: PreparedBatchPush }
        | {
            readonly kind: "refused";
            readonly refusal: StoreWriteRefusal | PrepareRefusal;
          };
    };

export async function runPreparedBatchPush<PrepareRefusal = never>(input: {
  readonly state: Pick<IngestionOption["state"], "transaction">;
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly identity: string;
  readonly resources: readonly [PushScopeResource, ...PushScopeResource[]];
  readonly facts?: Readonly<Record<string, unknown>>;
  readonly source: PreparedBatchPushSource<PrepareRefusal>;
}) {
  const written: PushTransactionState<PrepareRefusal> = {
    result: null,
    refusal: null,
    confirmed: false,
  };
  const selection =
    input.source.kind === "prepared"
      ? input.source.ready.selection
      : input.source.selection;
  const outcome = await input.state.transaction(
    input.stateContext,
    {
      command: input.identity,
      scope: {
        resources: input.resources,
      },
      ...(input.facts === undefined ? {} : { facts: input.facts }),
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      const opened = openItemStoreForPush(selection);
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
        let ready: PreparedBatchPush;
        if (input.source.kind === "prepared") {
          ready = input.source.ready;
        } else {
          const prepared = input.source.prepareInOpenStore(opened.store);
          if (prepared.kind === "refused") {
            written.refusal = prepared.refusal;
            return;
          }
          ready = prepared.ready;
        }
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

function ownWordsRefusalMessage(detail: string, mode: UnattendedMode): string {
  const repairSuffix = ` ${repairLine(ownerRequiredRepair)}`;
  const cause = detail.endsWith(repairSuffix)
    ? detail.slice(0, -repairSuffix.length)
    : detail;
  switch (mode.kind) {
    case "unattended":
      return `${cause} ${ownerRequiredRefusal("ingestion-batch push --batch", mode)}`;
    case "attended":
      return refusalLine({ problem: cause, repair: ownerRequiredRepair });
    default: {
      const unhandled: never = mode;
      return unhandled;
    }
  }
}

function ownWordsRefusalOutcome(
  detail: string,
  mode: UnattendedMode,
): BatchPushCommandOutcome {
  return {
    kind: "refused",
    causeCode: "DOMAIN_OWNER_REQUIRED",
    message: ownWordsRefusalMessage(detail, mode),
    data: null,
    diagnostic: { reason: "owner-required" },
  };
}

function preparedBatchRefusalOutcome(
  push: Exclude<
    Awaited<ReturnType<typeof preparePush>>,
    PreparedBatchPush | { readonly kind: "owner-required" }
  >,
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
  readonly suite?: SuiteFolder;
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly surface: NoteSurface;
  readonly unattended: UnattendedMode;
}): Promise<BatchPushCommandOutcome> {
  const push = await preparePush({
    cli: input.cli,
    wikiRoot: input.wikiRoot,
    batchPath: input.batchPath,
    ingestion: input.ingestion,
    calendar: input.calendar,
    environment: input.environment,
    ...(input.suite === undefined ? {} : { suite: input.suite }),
    surface: input.surface,
    refusedSource:
      input.unattended.kind === "unattended"
        ? (input.ingestion.ownWordsSource ?? null)
        : null,
  });
  if (push.kind === "owner-required") {
    return ownWordsRefusalOutcome(push.message, input.unattended);
  }
  if (push.kind !== "ready") {
    return preparedBatchRefusalOutcome(push);
  }
  const { outcome, written } = await runPreparedBatchPush({
    state: input.ingestion.state,
    stateContext: input.stateContext,
    identity: input.identity,
    resources: [
      { resource: "item-store", path: push.selection.path },
      { resource: "item-store", key: push.selection.storeId },
    ],
    source: { kind: "prepared", ready: push },
  });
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
