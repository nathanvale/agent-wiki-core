import type { StateCapability } from "agent-cli-kernel";
import type { NoteSurface, SectionHeading } from "../note-surface/rules.ts";
import {
  chapterClaimsOf,
  parseRelationshipSection,
} from "../relationship/section/rules.ts";
import {
  familyFieldNamesOf,
  readArchetypeTable,
  readFamilyTable,
} from "../shared/family-table.ts";
import {
  checkErasureStored,
  checkStoreForErasure,
} from "../shared/item-store/erasure-check.ts";
import { runItemStoreErasure } from "../shared/item-store/erasure.ts";
import type { ErasureRunOutcome } from "../shared/item-store/erasure.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import { readWeeklyLog } from "../shared/weekly-log.ts";
import {
  erasureOption,
  erasurePendingOption,
  optionalBatchOption,
  prepareErasure,
  storeRefusalOutcome,
} from "./erasure-prepare.ts";
import type { ErasureCommandOutcome } from "./erasure-prepare.ts";
import { remainingErasureSteps } from "./erasure/rules.ts";
import type { ErasureNoteCounts, ErasureReplyData } from "./erasure/rules.ts";
import type { IngestionOption } from "./option.ts";
import {
  erasurePrePrepareRefusalText,
  erasureUnconfirmedRefusalText,
  pushStateRefusalMessage,
  pushStoppedRefusalMessage,
} from "./plain.ts";
import { pushStateCauseCode } from "./push-outcomes.ts";

export { erasureOption, erasurePendingOption, optionalBatchOption };

const writeEffect = "item-store.write";

async function readNoteCountsBeforeRemove(
  surface: NoteSurface,
  relationshipSectionHeading: SectionHeading | undefined,
  recordId: string | null,
): Promise<ErasureNoteCounts | undefined> {
  if (relationshipSectionHeading === undefined || recordId === null) {
    return undefined;
  }
  const readOutcome = await surface.read(recordId, relationshipSectionHeading);
  if (readOutcome.kind !== "read") return undefined;
  const parsed = parseRelationshipSection(
    {
      note: readOutcome.note,
      entries: new Map(),
      leftNote: [],
      pending: null,
    },
    relationshipSectionHeading,
  );
  if (!parsed.carriesSection) return undefined;
  let chapters = 0;
  let claims = 0;
  for (const block of parsed.blocks) {
    if (block.kind !== "chapter") continue;
    chapters += 1;
    claims += chapterClaimsOf(block).length;
  }
  return { chapters, claims };
}

function readLogRowCountBeforeRemove(
  wikiRoot: string,
  recordId: string | null,
): number | undefined {
  if (recordId === null) return undefined;
  const familyTableOutcome = readFamilyTable(wikiRoot);
  const archetypeTable = readArchetypeTable(
    wikiRoot,
    familyTableOutcome.ok
      ? { familyFieldNames: familyFieldNamesOf(familyTableOutcome.table) }
      : {},
  );
  const outcome = readWeeklyLog(wikiRoot, { archetypeTable });
  switch (outcome.kind) {
    case "valid":
      return outcome.rows.filter((row) => row.record === recordId).length;
    case "invalid":
      return outcome.validRows.filter((row) => row.record === recordId).length;
    case "no-folder":
    case "unreadable":
      return undefined;
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function unconfirmedErasureOutcome(input: {
  readonly finalResult: ErasureRunOutcome | null;
  readonly mode: "erase" | "resume-erase";
  readonly requestId: ErasureReplyData["requestId"];
  readonly transaction: Extract<
    ErasureCommandOutcome,
    { readonly kind: "unconfirmed" }
  >["transaction"];
}): ErasureCommandOutcome {
  const { finalResult, mode, requestId, transaction } = input;
  if (
    finalResult !== null &&
    finalResult.kind === "refused" &&
    finalResult.requestPersisted === false
  ) {
    return {
      kind: "unconfirmed",
      message: erasurePrePrepareRefusalText(finalResult.message, mode),
      diagnosticReason: finalResult.reason,
      transaction,
    };
  }
  if (finalResult !== null && finalResult.kind === "erasure-refused") {
    return {
      kind: "unconfirmed",
      message: finalResult.message,
      diagnosticReason: "erasure-refused",
      transaction,
    };
  }
  return {
    kind: "unconfirmed",
    message: erasureUnconfirmedRefusalText(requestId),
    diagnosticReason:
      finalResult?.kind === "refused" ? finalResult.reason : "unconfirmed",
    transaction,
  };
}

export async function runErasureCommand(input: {
  readonly cli: string;
  readonly identity: string;
  readonly wikiRoot: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly state: IngestionOption["state"];
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly surface: NoteSurface;
  readonly relationshipSectionHeading?: SectionHeading;
  readonly erasurePath?: string;
  readonly continueRequestId?: string;
}): Promise<ErasureCommandOutcome> {
  const prepared = prepareErasure(input);
  if (!prepared.ok) return prepared.outcome;
  const ready = prepared.ready;
  const recordForCounts =
    ready.kind === "erase" ? ready.record : ready.plannedRecord;
  const noteCounts = await readNoteCountsBeforeRemove(
    input.surface,
    input.relationshipSectionHeading,
    recordForCounts,
  );
  const logRows = readLogRowCountBeforeRemove(input.wikiRoot, recordForCounts);

  const txState: {
    result: ErasureRunOutcome | null;
    confirmed: boolean;
  } = { result: null, confirmed: false };

  const erasureMode =
    ready.kind === "erase"
      ? ({
          kind: "erase",
          requestId: ready.requestId,
          record: ready.record,
          peopleListRows: ready.peopleListRows,
        } as const)
      : ({
          kind: "resume-erase",
          requestId: ready.requestId,
        } as const);

  const txOutcome = await input.state.transaction(
    input.stateContext,
    {
      command: input.identity,
      scope: {
        resources: [
          { resource: "item-store", path: ready.selection.path },
          { resource: "item-store", key: ready.selection.storeId },
        ],
      },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      const rechecked = checkStoreForErasure(ready.selection, erasureMode);
      if (
        rechecked.kind === "erasure-refused" ||
        rechecked.kind === "refused"
      ) {
        txState.result = rechecked;
        return;
      }
      await transaction.record(
        writeEffect,
        () => {
          txState.result = runItemStoreErasure({
            selection: ready.selection,
            operationId: published.operationId,
            mode: erasureMode,
          });
          return Promise.resolve();
        },
        () => {
          if (txState.result === null || txState.result.kind !== "ok") {
            txState.confirmed = false;
            return Promise.resolve(false);
          }
          txState.confirmed = checkErasureStored(
            ready.selection,
            ready.requestId,
            published.operationId,
          );
          return Promise.resolve(txState.confirmed);
        },
      );
    },
  );

  if (txOutcome.kind !== "ran") {
    const causeCode = pushStateCauseCode(txOutcome.kind);
    return {
      kind: "refused",
      causeCode,
      message: pushStateRefusalMessage(causeCode),
      data: null,
      diagnosticReason: txOutcome.kind,
    };
  }
  const finalResult = txState.result;
  if (txOutcome.proof.transactionState === "unchanged") {
    if (finalResult === null) {
      return {
        kind: "refused",
        causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
        message: pushStoppedRefusalMessage(),
        data: null,
        diagnosticReason: "unchanged",
      };
    }
    if (finalResult.kind === "erasure-refused") {
      return {
        kind: "refused",
        causeCode: "DOMAIN_INGESTION_ERASURE_REFUSED",
        message: finalResult.message,
        data: { findings: finalResult.findings },
        diagnosticReason: "erasure-refused",
      };
    }
    if (finalResult.kind === "refused") {
      return storeRefusalOutcome(finalResult);
    }
  }
  if (
    txOutcome.proof.transactionState !== "completed" ||
    !txState.confirmed ||
    finalResult === null ||
    finalResult.kind !== "ok"
  ) {
    return unconfirmedErasureOutcome({
      finalResult,
      mode: ready.kind,
      requestId: ready.requestId,
      transaction: txOutcome.proof,
    });
  }
  const replyData: ErasureReplyData = {
    requestId: finalResult.requestId,
    storeEpoch: finalResult.storeEpoch,
    phasesCompleted: finalResult.phasesCompleted,
    remainingOwnerSteps: remainingErasureSteps,
    ...(noteCounts === undefined ? {} : { noteCounts }),
    ...(logRows === undefined ? {} : { logRows }),
  };
  return {
    kind: "completed",
    message: `Completed erasure (store epoch ${String(finalResult.storeEpoch)}).`,
    data: replyData,
    transaction: txOutcome.proof,
  };
}
