import type { StateCapability } from "agent-cli-kernel";
import type { SectionCommitOutcome } from "../../note-surface/rules.ts";
import type {
  IsoInstant,
  OperationId,
} from "../../shared/item-store/reopen-requests/rules.ts";
import type { LogRowNumber } from "../../shared/item-store/rules.ts";
import type { ChapterApplyCommandOptions } from "./prepare.ts";
import { verifyChapterApplyReadBack } from "./read-back.ts";
import type { ChapterApplyReadBackPlan } from "./read-back.ts";
import type {
  RevisionPrepareOutcome,
  TransactionPreflightRefusal,
} from "./revision/outcomes.ts";
import {
  closeRevisionReopen,
  preflightReadyRevision,
  preflightWrittenRevision,
} from "./revision/settle.ts";

export const writeEffect = "relationship-section.write";

type ChapterApplyMode = "draft" | "revise" | "repair";

export type ReadyApplyOutcome = Extract<
  RevisionPrepareOutcome,
  {
    readonly kind:
      | "unchanged"
      | "unchanged-settle"
      | "ready"
      | "ready-repair"
      | "ready-revise"
      | "close-published-revision"
      | "unchanged-revise";
  }
>;

export type TransactionStepState =
  | { readonly kind: "idle" }
  | {
      readonly kind: "preflight-refused";
      readonly refusal: TransactionPreflightRefusal;
    }
  | { readonly kind: "published"; readonly outcome: SectionCommitOutcome }
  | { readonly kind: "close-failed"; readonly repair: string }
  | { readonly kind: "closed" };

function unconfirmedFallbackRepair(mode: ChapterApplyMode): string {
  switch (mode) {
    case "draft":
      return "Run state report and run chapter apply again with the same draft.";
    case "revise":
      return "Run state report and run chapter apply --draft <path> --revise <yyyy-mm> again with the same draft.";
    case "repair":
      return "Run state report and run chapter apply --repair again with the same wiki and record.";
    default: {
      const unhandled: never = mode;
      return unhandled;
    }
  }
}

export function unconfirmedRepairOf(input: {
  readonly prepared: ReadyApplyOutcome;
  readonly step: TransactionStepState;
}): string {
  const { prepared, step } = input;
  const rerunInstruction = unconfirmedFallbackRepair(applyModeOf(prepared));
  switch (step.kind) {
    case "close-failed":
      return `${step.repair} ${rerunInstruction}`;
    case "published":
      return step.outcome.kind === "unconfirmed"
        ? `${step.outcome.repair} ${rerunInstruction}`
        : rerunInstruction;
    case "idle":
    case "preflight-refused":
    case "closed":
      return rerunInstruction;
    default: {
      const unhandled: never = step;
      return unhandled;
    }
  }
}

function isCommittedPublish(outcome: SectionCommitOutcome): boolean {
  return outcome.kind === "written" || outcome.kind === "unchanged";
}

export function unconfirmedCommit(input: {
  readonly prepared: ReadyApplyOutcome;
  readonly step: TransactionStepState;
}): boolean {
  const { prepared, step } = input;
  switch (prepared.kind) {
    case "unchanged":
      return false;
    case "unchanged-revise":
      return (
        prepared.publication !== null &&
        (step.kind !== "published" || !isCommittedPublish(step.outcome))
      );
    case "unchanged-settle":
    case "ready":
    case "ready-repair":
      return step.kind !== "published" || !isCommittedPublish(step.outcome);
    case "ready-revise":
    case "close-published-revision":
      return step.kind !== "closed";
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function applyModeOf(prepared: ReadyApplyOutcome): ChapterApplyMode {
  switch (prepared.kind) {
    case "unchanged":
    case "unchanged-settle":
      return prepared.mode;
    case "ready":
      return "draft";
    case "ready-repair":
      return "repair";
    case "ready-revise":
    case "close-published-revision":
    case "unchanged-revise":
      return "revise";
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function readBackPlanOf(prepared: ReadyApplyOutcome): ChapterApplyReadBackPlan {
  switch (prepared.kind) {
    case "unchanged":
    case "unchanged-settle":
      return prepared.mode === "repair"
        ? { kind: "unchanged-repair" }
        : {
            kind: "unchanged-draft",
            preservedHandEditedKeys: prepared.preservedHandEditedKeys,
          };
    case "ready":
      return {
        kind: "draft",
        editPlan: prepared.editPlan,
        preservedHandEditedKeys: prepared.preservedHandEditedKeys,
      };
    case "ready-repair":
      return { kind: "repair", repairPlan: prepared.repairPlan };
    case "ready-revise":
      return {
        kind: "revise",
        selection: prepared.selection,
        editPlan: prepared.editPlan,
        preservedHandEditedKeys: prepared.preservedHandEditedKeys,
        revision: prepared.readBack,
      };
    case "close-published-revision":
    case "unchanged-revise":
      return {
        kind: "unchanged-revise",
        selection: prepared.selection,
        preservedHandEditedKeys: prepared.preservedHandEditedKeys,
        revision: prepared.readBack,
      };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

function finishRevisionCloseStep(input: {
  readonly prepared: Extract<
    ReadyApplyOutcome,
    { readonly kind: "ready-revise" | "close-published-revision" }
  >;
  readonly locked: {
    readonly revisedAfterLogRow: LogRowNumber;
    readonly closedAt: IsoInstant;
    readonly operationId: OperationId;
  };
  readonly options: ChapterApplyCommandOptions;
}): TransactionStepState {
  const closed = closeRevisionReopen({
    selection: input.prepared.selection,
    recordId: input.prepared.recordId,
    chapterKey: input.prepared.chapterKey,
    targetSeal: input.prepared.targetSeal,
    revisedAfterLogRow: input.locked.revisedAfterLogRow,
    closedAt: input.locked.closedAt,
    operationId: input.locked.operationId,
    options: input.options,
  });
  return closed.ok
    ? { kind: "closed" }
    : { kind: "close-failed", repair: closed.repair };
}

type ApplyTransactionOutcome = {
  readonly txOutcome: Awaited<
    ReturnType<ChapterApplyCommandOptions["state"]["transaction"]>
  >;
  readonly step: TransactionStepState;
};

export async function runApplyTransaction(input: {
  readonly identity: string;
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly prepared: ReadyApplyOutcome;
  readonly options: ChapterApplyCommandOptions;
}): Promise<ApplyTransactionOutcome> {
  const { identity, stateContext, prepared, options } = input;
  let step: TransactionStepState = { kind: "idle" };
  const resources = [{ resource: "wiki", path: prepared.wikiRoot }];
  const readBackCheck = () =>
    verifyChapterApplyReadBack(
      prepared.access,
      prepared.recordId,
      readBackPlanOf(prepared),
      { family: prepared.family, archetypeFields: prepared.archetypeFields },
      options,
    );
  const txOutcome = await options.state.transaction(
    stateContext,
    { command: identity, scope: { resources }, supersedeUnresolved: true },
    async (transaction, published) => {
      switch (prepared.kind) {
        case "unchanged":
          await transaction.record(
            writeEffect,
            () => Promise.resolve(),
            readBackCheck,
          );
          return;
        case "unchanged-settle":
        case "ready":
        case "ready-repair": {
          const preflight = await prepared.publication.preflight();
          if (preflight.kind === "refused") {
            step = {
              kind: "preflight-refused",
              refusal: { kind: "surface-fault", fault: preflight.fault },
            };
            return;
          }
          await transaction.record(
            writeEffect,
            async () => {
              const outcome = await prepared.publication.commit({
                operationId: published.operationId,
                writtenAt: prepared.now.toISOString(),
              });
              step = { kind: "published", outcome };
            },
            async () =>
              step.kind === "published" && isCommittedPublish(step.outcome)
                ? readBackCheck()
                : false,
          );
          return;
        }
        case "unchanged-revise": {
          if (prepared.publication !== null) {
            const preflight = await prepared.publication.preflight();
            if (preflight.kind === "refused") {
              step = {
                kind: "preflight-refused",
                refusal: { kind: "surface-fault", fault: preflight.fault },
              };
              return;
            }
          }
          await transaction.record(
            writeEffect,
            async () => {
              if (prepared.publication !== null) {
                const outcome = await prepared.publication.commit({
                  operationId: published.operationId,
                  writtenAt: prepared.now.toISOString(),
                });
                step = { kind: "published", outcome };
              }
            },
            async () =>
              prepared.publication !== null &&
              (step.kind !== "published" || !isCommittedPublish(step.outcome))
                ? false
                : readBackCheck(),
          );
          return;
        }
        case "ready-revise": {
          const locked = await preflightReadyRevision({
            prepared,
            rawOperationId: published.operationId,
            options,
          });
          if (!locked.ok) {
            step = { kind: "preflight-refused", refusal: locked.refusal };
            return;
          }
          await transaction.record(
            writeEffect,
            async () => {
              const outcome = await prepared.publication.commit({
                operationId: published.operationId,
                writtenAt: prepared.now.toISOString(),
              });
              step = isCommittedPublish(outcome)
                ? finishRevisionCloseStep({ prepared, locked, options })
                : { kind: "published", outcome };
            },
            async () => (step.kind === "closed" ? readBackCheck() : false),
          );
          return;
        }
        case "close-published-revision": {
          const locked = await preflightWrittenRevision({
            identity,
            prepared,
            rawOperationId: published.operationId,
            options,
          });
          if (!locked.ok) {
            step = { kind: "preflight-refused", refusal: locked.refusal };
            return;
          }
          await transaction.record(
            writeEffect,
            async () => {
              if (locked.settlePublication !== null) {
                const outcome = await locked.settlePublication.commit({
                  operationId: published.operationId,
                  writtenAt: prepared.now.toISOString(),
                });
                if (!isCommittedPublish(outcome)) {
                  step = { kind: "published", outcome };
                  return;
                }
              }
              step = finishRevisionCloseStep({ prepared, locked, options });
            },
            async () => (step.kind === "closed" ? readBackCheck() : false),
          );
          return;
        }
        default: {
          const unhandled: never = prepared;
          void unhandled;
        }
      }
    },
  );
  return { txOutcome, step };
}
