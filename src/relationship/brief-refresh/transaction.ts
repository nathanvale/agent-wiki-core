import type { StateCapability } from "agent-cli-kernel";
import type {
  BlockKey,
  SectionCommitOutcome,
  SectionRead,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import { readPushReceipt } from "../../shared/item-store/push.ts";
import { sealOfBlock } from "../../shared/section-seals.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import { readWeeklyLog } from "../../shared/weekly-log.ts";
import { archetypeTableStateOf } from "../archetypes/table/rules.ts";
import type { CaptureWriteRefusal } from "../reflection/outcomes.ts";
import { captureStoreRefusal, writeCaptureItem } from "../reflection/write.ts";
import {
  type OwnerNoteLogRow,
  writeWeeklyLogRows,
} from "../weekly-log/apply/rows-write.ts";
import type {
  BriefRefreshCommandOptions,
  CaptureSettings,
  RecordRefreshPlan,
  RescueCapture,
} from "./prepare.ts";
import { ownerNoteWhatOf } from "./rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export const generatedBlocksWriteEffect = "generated-blocks.write";

type PublishingPlan = Extract<
  RecordRefreshPlan,
  { readonly kind: "write" | "unchanged" }
>;

type WritePlan = Extract<PublishingPlan, { readonly kind: "write" }>;

export type RecordStepAnswer =
  | { readonly kind: "preflight-refused"; readonly fault: SurfaceFault }
  | { readonly kind: "store-refused"; readonly message: string }
  | {
      readonly kind: "write-refused";
      readonly message: string;
      readonly afterWrite: boolean;
    }
  | {
      readonly kind: "committed";
      readonly outcome: SectionCommitOutcome | null;
      readonly receiptIds: readonly string[];
    };

type BriefRefreshTransaction = {
  readonly txOutcome: Awaited<
    ReturnType<BriefRefreshCommandOptions["state"]["transaction"]>
  >;
  readonly results: ReadonlyMap<string, RecordStepAnswer>;
};

type TransactionInput = {
  readonly identity: string;
  readonly stateContext: StateCapability<typeof generatedBlocksWriteEffect>;
  readonly wikiRoot: string;
  readonly plans: readonly PublishingPlan[];
  readonly selection: ItemStoreSelection | null;
  readonly capture: CaptureSettings;
  readonly options: BriefRefreshCommandOptions;
  readonly isolateRecords: boolean;
};

function ownerNoteRowOf(
  plan: WritePlan,
  rescue: RescueCapture,
): OwnerNoteLogRow {
  return {
    record: plan.recordId,
    what: ownerNoteWhatOf(rescue.heading),
    evidence: rescue.locator,
    level: plan.context.noteLevel,
  };
}

const unselectedStoreMessage = refusalLine({
  problem: "The item store cannot be selected for this wiki.",
  repair:
    "run state report, then run brief refresh --wiki <root> --rescue again.",
});

function captureItemOf(
  plan: WritePlan,
  rescue: RescueCapture,
  input: TransactionInput,
  selection: ItemStoreSelection,
) {
  return {
    selection,
    declarations: input.options.declarations,
    reflectionSource: input.capture.reflectionSource,
    reflectionKind: input.capture.reflectionKind,
    recordId: plan.recordId,
    captureId: rescue.captureId,
    locator: rescue.locator,
    text: rescue.text,
    nowIso: plan.writtenAt.toISOString(),
  };
}

function storeAndLogWrites(
  plan: WritePlan,
  input: TransactionInput,
  operationId: string,
):
  | {
      readonly ok: true;
      readonly receiptIds: readonly string[];
      readonly logAppended: boolean;
    }
  | {
      readonly ok: false;
      readonly message: string;
      readonly afterWrite: boolean;
    } {
  const [first, ...rest] = plan.rescues;
  if (first === undefined) {
    return { ok: true, receiptIds: [], logAppended: false };
  }
  if (input.selection === null) {
    return { ok: false, message: unselectedStoreMessage, afterWrite: false };
  }
  const receiptIds: string[] = [];
  for (const rescue of [first, ...rest]) {
    const written = writeCaptureItem({
      ...captureItemOf(plan, rescue, input, input.selection),
      operationId,
    });
    if (written.kind === "refused") {
      return {
        ok: false,
        message: refusalLine({
          problem: `The rescued edit to ${rescue.heading} could not be stored (${written.refusal.kind}).`,
          repair: `run state report, fix the item store, then run brief refresh --wiki <root> --record ${plan.recordId} --rescue again.`,
        }),
        afterWrite: receiptIds.length > 0,
      };
    }
    if (written.kind === "written") receiptIds.push(written.receiptId);
  }
  const appended = writeWeeklyLogRows({
    wikiRoot: input.wikiRoot,
    today: plan.context.today,
    rows: [
      ownerNoteRowOf(plan, first),
      ...rest.map((rescue) => ownerNoteRowOf(plan, rescue)),
    ],
    archetypeTable: plan.context.archetypeTable,
    ...(input.options.fileSeam === undefined
      ? {}
      : { fileSeam: input.options.fileSeam }),
  });
  if (appended.kind === "refused" || appended.kind === "unconfirmed") {
    return {
      ok: false,
      message: appended.message,
      afterWrite: appended.kind === "unconfirmed" || receiptIds.length > 0,
    };
  }
  return { ok: true, receiptIds, logAppended: appended.kind === "appended" };
}

function commitConfirmed(
  plan: PublishingPlan,
  result: Extract<RecordStepAnswer, { readonly kind: "committed" }>,
): boolean {
  if (plan.kind !== "write" && plan.settle === null) return true;
  return (
    result.outcome !== null &&
    (result.outcome.kind === "written" || result.outcome.kind === "unchanged")
  );
}

function writtenSealsVerify(
  section: SectionRead,
  writtenKeys: readonly BlockKey[],
  input: TransactionInput,
): boolean {
  if (section.pending !== null) return false;
  const matched = input.options.matchedEntriesOf(section);
  if (matched === null) return false;
  return writtenKeys.every((key) => {
    const pair = matched.matched.find(
      (candidate) => candidate.block.key === key,
    );
    return pair !== undefined && sealOfBlock(pair.block) === pair.entry.seal;
  });
}

function rescuesStored(
  plan: WritePlan,
  receiptIds: readonly string[],
  input: TransactionInput,
): boolean {
  if (plan.rescues.length === 0) return true;
  const { selection } = input;
  const receiptsFound =
    selection === null ||
    receiptIds.every((receiptId) => {
      const receipt = readPushReceipt(selection, receiptId);
      return receipt.kind === "ok" && receipt.value !== null;
    });
  if (!receiptsFound) return false;
  const log = readWeeklyLog(input.wikiRoot, {
    archetypeTable: archetypeTableStateOf(plan.context.archetypeTable),
  });
  if (log.kind !== "valid") return false;
  return plan.rescues.every((rescue) =>
    log.rows.some(
      (row) =>
        row.kind.kind === "core" &&
        row.kind.name === "owner-note" &&
        row.evidence.some((entry) => entry.raw === rescue.locator),
    ),
  );
}

async function verifyRecordReadBack(
  plan: PublishingPlan,
  result: RecordStepAnswer,
  input: TransactionInput,
): Promise<boolean> {
  if (result.kind === "write-refused") {
    return input.isolateRecords && !result.afterWrite;
  }
  if (result.kind !== "committed") return input.isolateRecords;
  if (!commitConfirmed(plan, result)) return false;
  if (plan.kind !== "write") return true;
  const readBack = await input.options.readSection(
    plan.context.access,
    plan.recordId,
    input.options.relationship.sectionHeading,
  );
  return (
    readBack.kind === "read" &&
    writtenSealsVerify(readBack.section, plan.writtenKeys, input) &&
    rescuesStored(plan, result.receiptIds, input)
  );
}

function rescueRefusalMessage(
  plan: WritePlan,
  rescue: RescueCapture,
  refusal: CaptureWriteRefusal,
): string {
  const rerun = `brief refresh --wiki <root> --record ${plan.recordId} --rescue`;
  switch (refusal.kind) {
    case "store":
      return refusal.message;
    case "retracted":
      return refusalLine({
        problem: `The hand edit to ${rescue.heading} was kept once and its reflection was then retracted, so the same lines cannot be kept again.`,
        repair: `reword the hand-edited lines and run ${rerun}, or delete the block and run brief refresh --wiki <root> --record ${plan.recordId} to rebuild it.`,
      });
    case "epoch-stale":
      return refusalLine({
        problem: `The item store epoch changed to ${String(refusal.storeEpoch)} before the rescue was stored.`,
        repair: `run ${rerun} again.`,
      });
    case "batch-refused":
      return refusalLine({
        problem: `The item store refused the rescued edit to ${rescue.heading} (${String(refusal.findings.length)} findings).`,
        repair: `run state report, fix the item store, then run ${rerun} again.`,
      });
    default: {
      const unhandled: never = refusal;
      return unhandled;
    }
  }
}

function rescueStoreRefusal(
  plan: PublishingPlan,
  input: TransactionInput,
): RecordStepAnswer | null {
  if (plan.kind !== "write" || plan.rescues.length === 0) return null;
  const { selection } = input;
  if (selection === null) {
    return { kind: "store-refused", message: unselectedStoreMessage };
  }
  for (const rescue of plan.rescues) {
    const refusal = captureStoreRefusal(
      captureItemOf(plan, rescue, input, selection),
    );
    if (refusal !== null) {
      return {
        kind: "store-refused",
        message: rescueRefusalMessage(plan, rescue, refusal),
      };
    }
  }
  return null;
}

async function publishPlan(
  plan: PublishingPlan,
  input: TransactionInput,
  operationId: string,
): Promise<RecordStepAnswer> {
  if (plan.kind === "unchanged") {
    const outcome =
      plan.settle === null ? null : await plan.settle.commit({ operationId });
    return { kind: "committed", outcome, receiptIds: [] };
  }
  const stored = storeAndLogWrites(plan, input, operationId);
  if (!stored.ok) {
    return {
      kind: "write-refused",
      message: stored.message,
      afterWrite: stored.afterWrite,
    };
  }
  const outcome = await plan.publication.commit({
    operationId,
    writtenAt: plan.writtenAt.toISOString(),
  });
  if (outcome.kind === "refused") {
    return {
      kind: "write-refused",
      message: surfaceRefusalMessage(outcome.fault),
      afterWrite: stored.receiptIds.length > 0 || stored.logAppended,
    };
  }
  return { kind: "committed", outcome, receiptIds: stored.receiptIds };
}

export async function runBriefRefreshTransaction(
  input: TransactionInput,
): Promise<BriefRefreshTransaction> {
  const results = new Map<string, RecordStepAnswer>();
  const txOutcome = await input.options.state.transaction(
    input.stateContext,
    {
      command: input.identity,
      scope: { resources: [{ resource: "wiki", path: input.wikiRoot }] },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      const ready: PublishingPlan[] = [];
      for (const plan of input.plans) {
        const publication =
          plan.kind === "write" ? plan.publication : plan.settle;
        if (publication !== null) {
          const preflight = await publication.preflight();
          if (preflight.kind === "refused") {
            results.set(plan.recordId, {
              kind: "preflight-refused",
              fault: preflight.fault,
            });
            continue;
          }
        }
        const storeRefusal = rescueStoreRefusal(plan, input);
        if (storeRefusal !== null) {
          results.set(plan.recordId, storeRefusal);
          continue;
        }
        ready.push(plan);
      }
      if (ready.length === 0 && !input.isolateRecords) return;
      await transaction.record(
        generatedBlocksWriteEffect,
        async () => {
          for (const plan of ready) {
            results.set(
              plan.recordId,
              await publishPlan(plan, input, published.operationId),
            );
          }
        },
        async () => {
          for (const plan of ready) {
            const result = results.get(plan.recordId);
            if (result === undefined) return false;
            if (!(await verifyRecordReadBack(plan, result, input)))
              return false;
          }
          return true;
        },
      );
    },
  );
  return { txOutcome, results };
}
