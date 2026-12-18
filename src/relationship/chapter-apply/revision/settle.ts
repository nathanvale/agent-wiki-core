import type {
  PreparedSectionPublication,
  RecordId,
} from "../../../note-surface/rules.ts";
import type { ItemStoreSelection } from "../../../shared/item-store/identity.ts";
import {
  closeReopenRequest,
  readReopenRequest,
} from "../../../shared/item-store/reopen-requests.ts";
import {
  type IsoInstant,
  type OperationId,
  type ReopenReason,
  parseIsoInstant,
  parseOperationId,
} from "../../../shared/item-store/reopen-requests/rules.ts";
import {
  type BlockSeal,
  type ChapterKey,
  type LogRowNumber,
  initialLogRowNumber,
} from "../../../shared/item-store/rules.ts";
import { parseHeaderOutcome } from "../../../shared/markdown-sections.ts";
import { sealOfBlock } from "../../../shared/section-seals.ts";
import type { ArchetypeTable } from "../../archetypes/table/rules.ts";
import {
  draftSummaryFromHeader,
  parseDraftSection,
} from "../../draft-audit/parse/rules.ts";
import { readWeeklyLogForContext } from "../../plan-prepare/inputs.ts";
import { resolveApprovedChapterForRevision } from "../../revisions/rules.ts";
import { maxLogRowNumberOf } from "../../weekly-log/rules.ts";
import { hasBlockingSealFindings } from "../generated/prepare.ts";
import { sectionWithoutGeneratedBlocks } from "../generated/rules.ts";
import type { ChapterApplyCommandOptions } from "../prepare.ts";
import { preparePendingSectionSettle } from "../settle.ts";
import {
  type CloseWrittenRevisionOutcome,
  type ReadyRevisionOutcome,
  type TransactionPreflightRefusal,
  mapStoreRefusalForRevision,
  refusedNonSealedChapter,
} from "./outcomes.ts";
import { isRevisionDraftLanded } from "./plan/rules.ts";
import { hasAnyUnmarkedBlocks } from "./rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

type LockedRevisionContextOutcome =
  | {
      readonly ok: true;
      readonly operationId: OperationId;
      readonly closedAt: IsoInstant;
      readonly revisedAfterLogRow: LogRowNumber;
    }
  | { readonly ok: false; readonly refusal: TransactionPreflightRefusal };

function readLockedRevisionCloseContext(input: {
  readonly selection: ItemStoreSelection;
  readonly wikiRoot: string;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly targetSeal: BlockSeal;
  readonly reopenOpenedAt: IsoInstant;
  readonly reopenReason: ReopenReason;
  readonly archetypeTable: ArchetypeTable | null;
  readonly rawOperationId: string;
  readonly options: ChapterApplyCommandOptions;
}): LockedRevisionContextOutcome {
  const operationId = parseOperationId(input.rawOperationId);
  if (operationId === null) {
    return {
      ok: false,
      refusal: {
        kind: "prepared-refusal",
        refusal: {
          kind: "unavailable",
          message: refusalLine({
            problem: "The state add-on returned an invalid operation ID.",
            repair: "check the state folder and run chapter apply again.",
          }),
          retryAfterMs: null,
        },
      },
    };
  }
  const clockOutcome = input.options.calendar.read();
  if (!clockOutcome.ok) {
    return {
      ok: false,
      refusal: {
        kind: "prepared-refusal",
        refusal: { kind: "precondition", message: clockOutcome.message },
      },
    };
  }
  const closedAt = parseIsoInstant(clockOutcome.instant.toISOString());
  if (closedAt === null) {
    return {
      ok: false,
      refusal: {
        kind: "prepared-refusal",
        refusal: {
          kind: "precondition",
          message: refusalLine({
            problem: "The wiki calendar did not return a valid ISO timestamp.",
            repair: "check the wiki calendar and run chapter apply again.",
          }),
        },
      },
    };
  }
  const requestOutcome = readReopenRequest({
    selection: input.selection,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
  });
  if (requestOutcome.kind === "refused") {
    return {
      ok: false,
      refusal: {
        kind: "prepared-refusal",
        refusal: mapStoreRefusalForRevision(requestOutcome),
      },
    };
  }
  const request = requestOutcome.kind === "ok" ? requestOutcome.value : null;
  if (
    request === null ||
    request.state !== "open" ||
    request.targetSeal !== input.targetSeal
  ) {
    return {
      ok: false,
      refusal: {
        kind: "prepared-refusal",
        refusal: {
          kind: "precondition",
          message: refusalLine({
            problem: `Open reopen request for chapter ${input.chapterKey} changed or was dismissed before chapter apply entered the lock.`,
            repair: `run chapter plan --wiki <root> --record ${input.recordId} --revise ${input.chapterKey} or reopen the chapter again before applying.`,
          }),
        },
      },
    };
  }
  if (
    request.openedAt !== input.reopenOpenedAt ||
    request.reason !== input.reopenReason
  ) {
    return {
      ok: false,
      refusal: {
        kind: "prepared-refusal",
        refusal: {
          kind: "precondition",
          message: refusalLine({
            problem: `Open reopen request for chapter ${input.chapterKey} changed identity before chapter apply entered the lock.`,
            repair: `rerun chapter plan --wiki <root> --record ${input.recordId} --revise ${input.chapterKey} and run chapter apply --wiki <root> --record ${input.recordId} --draft <path> for the current reopen request.`,
          }),
        },
      },
    };
  }
  const logOutcome = readWeeklyLogForContext(
    { wikiRoot: input.wikiRoot },
    input.archetypeTable,
  );
  if (!logOutcome.ok) {
    const refusal =
      logOutcome.outcome.kind === "weekly-log-problem"
        ? {
            kind: "precondition" as const,
            message: refusalLine({
              problem: "Weekly log is invalid.",
              repair:
                "fix the weekly-log finding and run `family check --wiki <root>` before running this command.",
            }),
          }
        : logOutcome.outcome;
    return {
      ok: false,
      refusal: { kind: "prepared-refusal", refusal },
    };
  }
  const revisedAfterLogRow =
    logOutcome.weeklyLog.kind === "valid"
      ? maxLogRowNumberOf(logOutcome.weeklyLog.rows)
      : initialLogRowNumber;
  return { ok: true, operationId, closedAt, revisedAfterLogRow };
}

export async function preflightReadyRevision(input: {
  readonly prepared: ReadyRevisionOutcome;
  readonly rawOperationId: string;
  readonly options: ChapterApplyCommandOptions;
}): Promise<LockedRevisionContextOutcome> {
  const locked = readLockedRevisionCloseContext({
    selection: input.prepared.selection,
    wikiRoot: input.prepared.wikiRoot,
    recordId: input.prepared.recordId,
    chapterKey: input.prepared.chapterKey,
    targetSeal: input.prepared.targetSeal,
    reopenOpenedAt: input.prepared.reopenOpenedAt,
    reopenReason: input.prepared.reopenReason,
    archetypeTable: input.prepared.archetypeTable,
    rawOperationId: input.rawOperationId,
    options: input.options,
  });
  if (!locked.ok) return locked;
  const preflight = await input.prepared.publication.preflight();
  if (preflight.kind === "refused") {
    return {
      ok: false,
      refusal: { kind: "surface-fault", fault: preflight.fault },
    };
  }
  return locked;
}

export async function preflightWrittenRevision(input: {
  readonly identity: string;
  readonly prepared: CloseWrittenRevisionOutcome;
  readonly rawOperationId: string;
  readonly options: ChapterApplyCommandOptions;
}): Promise<
  | {
      readonly ok: true;
      readonly operationId: OperationId;
      readonly closedAt: IsoInstant;
      readonly revisedAfterLogRow: LogRowNumber;
      readonly settlePublication: PreparedSectionPublication | null;
    }
  | { readonly ok: false; readonly refusal: TransactionPreflightRefusal }
> {
  const { identity, prepared, options } = input;
  const locked = readLockedRevisionCloseContext({
    selection: prepared.selection,
    wikiRoot: prepared.wikiRoot,
    recordId: prepared.recordId,
    chapterKey: prepared.chapterKey,
    targetSeal: prepared.targetSeal,
    reopenOpenedAt: prepared.reopenOpenedAt,
    reopenReason: prepared.reopenReason,
    archetypeTable: prepared.archetypeTable,
    rawOperationId: input.rawOperationId,
    options,
  });
  if (!locked.ok) return locked;

  const sectionOutcome = await options.readSection(
    prepared.access,
    prepared.recordId,
    options.relationship.sectionHeading,
  );
  if (sectionOutcome.kind === "refused") {
    return {
      ok: false,
      refusal: { kind: "surface-fault", fault: sectionOutcome.fault },
    };
  }
  const lockedSection = sectionOutcome.section;
  const resolved = resolveApprovedChapterForRevision({
    section: lockedSection,
    matched: options.matchedEntriesOf(lockedSection),
    chapterKey: prepared.chapterKey,
    sealOf: sealOfBlock,
  });
  if (!resolved.ok) {
    return {
      ok: false,
      refusal: {
        kind: "prepared-refusal",
        refusal: {
          kind: "precondition",
          message: refusalLine({
            problem: `Chapter ${prepared.chapterKey} is no longer available as a sealed approved chapter.`,
            repair: "inspect the note with family check before retrying.",
          }),
        },
      },
    };
  }
  const nonSealed = refusedNonSealedChapter({
    recordId: prepared.recordId,
    chapterKey: prepared.chapterKey,
    section: lockedSection,
    noteState: resolved.noteState,
    options,
  });
  if (nonSealed !== null) {
    return {
      ok: false,
      refusal: { kind: "prepared-refusal", refusal: nonSealed },
    };
  }
  const parsedDraft = parseDraftSection(
    prepared.draftText,
    options.relationship.sectionHeading,
    parseHeaderOutcome,
    { briefHeading: prepared.briefHeading },
  );
  const draftSummary =
    parsedDraft.kind === "invalid-header"
      ? null
      : draftSummaryFromHeader(parsedDraft.header);
  const strippedSection = sectionWithoutGeneratedBlocks(
    lockedSection,
    prepared.briefHeading,
  );
  const stillLanded =
    parsedDraft.kind === "ok" &&
    isRevisionDraftLanded({
      chapterKey: prepared.chapterKey,
      draftBlocks: parsedDraft.blocks,
      hasUnmarkedBlocks: hasAnyUnmarkedBlocks({
        draft: parsedDraft,
        section: strippedSection,
      }),
      draftSummary,
      section: strippedSection,
      sealOf: sealOfBlock,
      hasAnySealFinding: hasBlockingSealFindings(
        lockedSection,
        options,
        prepared.preservedHandEditedKeys,
      ),
      declaredHeaderKeys: prepared.declaredHeaderKeys,
    });
  if (!stillLanded) {
    return {
      ok: false,
      refusal: {
        kind: "prepared-refusal",
        refusal: {
          kind: "precondition",
          message: refusalLine({
            problem: `Chapter ${prepared.chapterKey} changed before the reopen request closed.`,
            repair: "inspect the note and pass the exact written draft again.",
          }),
        },
      },
    };
  }
  const settled = preparePendingSectionSettle({
    access: prepared.access,
    section: lockedSection,
    privacy: prepared.privacy,
    commandIdentity: identity,
    publishSection: options.publishSection,
  });
  if (settled?.kind === "refused") {
    return {
      ok: false,
      refusal: { kind: "surface-fault", fault: settled.fault },
    };
  }
  if (settled !== null) {
    const preflight = await settled.publication.preflight();
    if (preflight.kind === "refused") {
      return {
        ok: false,
        refusal: { kind: "surface-fault", fault: preflight.fault },
      };
    }
  }
  return {
    ...locked,
    settlePublication: settled?.publication ?? null,
  };
}

export function closeRevisionReopen(input: {
  readonly selection: ItemStoreSelection;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly targetSeal: BlockSeal;
  readonly revisedAfterLogRow: LogRowNumber;
  readonly closedAt: IsoInstant;
  readonly operationId: OperationId;
  readonly options: ChapterApplyCommandOptions;
}): { readonly ok: true } | { readonly ok: false; readonly repair: string } {
  const closeFn =
    input.options.reopenStoreSeam?.closeReopenRequest ?? closeReopenRequest;
  const closed = closeFn({
    selection: input.selection,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
    nowIso: input.closedAt,
    operationId: input.operationId,
    mode: {
      kind: "revision",
      expectedTargetSeal: input.targetSeal,
      revisedAfterLogRow: input.revisedAfterLogRow,
    },
  });
  if (closed.kind === "refused") {
    return { ok: false, repair: closed.message };
  }
  if (closed.value.kind === "refused") {
    return {
      ok: false,
      repair: `Reopen request for chapter ${input.chapterKey} could not be closed (${closed.value.reason}).`,
    };
  }
  return { ok: true };
}
