import type { SectionRead } from "../../../note-surface/rules.ts";
import { readSectionStoreState } from "../../../shared/item-store/blocks.ts";
import type { ChapterKey } from "../../../shared/item-store/rules.ts";
import { parseHeaderOutcome } from "../../../shared/markdown-sections.ts";
import { sealOfBlock } from "../../../shared/section-seals.ts";
import {
  auditDraftForPlan,
  buildChapterPlan,
} from "../../chapter-plan/prepare.ts";
import { resolveChapterPlanRevision } from "../../chapter-plan/revision/rules.ts";
import {
  draftSummaryFromHeader,
  parseDraftSection,
} from "../../draft-audit/parse/rules.ts";
import type { RelationshipPlanContext } from "../../plan-prepare.ts";
import { resolveApprovedChapterForRevision } from "../../revisions/rules.ts";
import { hasBlockingSealFindings } from "../generated/prepare.ts";
import {
  buildMinuteOf,
  hasDraftGeneratedBlock,
  sectionWithoutGeneratedBlocks,
  withGeneratedBlocksPlan,
} from "../generated/rules.ts";
import { findingsRefusalText } from "../plain/rules.ts";
import {
  type ChapterApplyCommandOptions,
  type PrepareApplyOutcome,
  approvedChapterSealFindings,
  auditRefusalText,
  declaredFamilyHeaderKeys,
} from "../prepare.ts";
import { archetypeFieldMapOf } from "../read-back.ts";
import {
  readPlanContextForApply,
  planGeneratedForParsedDraft,
  preparePendingSectionSettle,
  publishSectionPlan,
  surfaceFaultOutcome,
} from "../settle.ts";
import {
  type RevisionOutcomeBase,
  type RevisionPrepareOutcome,
  mapStoreRefusalForRevision,
  refusedNonSealedChapter,
} from "./outcomes.ts";
import {
  isRevisionDraftLanded,
  planChapterRevisionSection,
} from "./plan/rules.ts";
import {
  type ChapterRevisionState,
  chapterRevisionStateOf,
  hasAnyUnmarkedBlocks,
} from "./rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

function refusedApprovedSeals(
  section: SectionRead,
  options: ChapterApplyCommandOptions,
): Extract<PrepareApplyOutcome, { readonly kind: "refused" }> | null {
  const faults = approvedChapterSealFindings({ section, options });
  if (faults.length === 0) return null;
  const label = `${String(faults.length)} finding${faults.length === 1 ? "" : "s"}`;
  return {
    kind: "refused",
    message: findingsRefusalText(
      `Approved chapter seal check refused with ${label}`,
      faults,
      refusalLine({
        problem: "An approved chapter no longer matches its seal.",
        repair:
          "run `chapter reopen --wiki <root> --record <ID> --reference <yyyy-mm> --from-edit` for an edited chapter, or run `chapter apply --wiki <root> --record <ID> --repair` for a missing chapter.",
      }),
    ),
    data: { findings: faults },
  };
}

function parseDraftAndSummary(
  draftText: string,
  context: RelationshipPlanContext,
  options: ChapterApplyCommandOptions,
) {
  const parsedDraft = parseDraftSection(
    draftText,
    options.relationship.sectionHeading,
    parseHeaderOutcome,
    { briefHeading: context.briefHeading },
  );
  const draftSummary =
    parsedDraft.kind === "invalid-header"
      ? null
      : draftSummaryFromHeader(parsedDraft.header);
  return { parsedDraft, draftSummary };
}

async function prepareToWriteRevision(input: {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly chapterKey: ChapterKey;
  readonly context: RelationshipPlanContext;
  readonly draftText: string;
  readonly state: Extract<ChapterRevisionState, { readonly kind: "to-write" }>;
  readonly options: ChapterApplyCommandOptions;
}): Promise<RevisionPrepareOutcome> {
  const { identity, wikiRoot, chapterKey, context, draftText, state, options } =
    input;
  const sealRefusal = refusedApprovedSeals(context.section, options);
  if (sealRefusal !== null) return sealRefusal;

  const { parsedDraft, draftSummary } = parseDraftAndSummary(
    draftText,
    context,
    options,
  );
  const roundedNow = buildMinuteOf(context.now);
  const revisionPlan = resolveChapterPlanRevision({
    mode: { kind: "revise", chapterKey },
    recordId: context.recordId,
    section: context.section,
    matched: options.matchedEntriesOf(context.section),
    reopenRequests: context.reopenRequests,
    today: context.today,
    sealOf: sealOfBlock,
  });
  if (!revisionPlan.ok) {
    return { kind: "precondition", message: revisionPlan.message };
  }
  const projection = buildChapterPlan({
    wikiRoot,
    context,
    relationship: options.relationship,
    sources: options.sources,
    revision: revisionPlan.revision,
    planOverride: revisionPlan.planOverride,
  });
  const audit = await auditDraftForPlan({
    wikiRoot,
    draftText,
    section: context.section,
    familyTable: context.familyTable,
    effectiveFamily: context.effectiveFamily,
    projection,
    weeklyLog: context.weeklyLog,
    reopenRequests: context.reopenRequests,
    relationship: options.relationship,
    briefHeading: context.briefHeading,
    sources: options.sources,
  });
  if (audit.findings.length > 0) {
    return {
      kind: "refused",
      message: auditRefusalText(audit.findings),
      data: { findings: audit.findings },
    };
  }
  const generatedPlan = await planGeneratedForParsedDraft({
    parsedDraft,
    context,
    roundedNow,
    options,
  });
  if (
    parsedDraft.kind !== "ok" ||
    generatedPlan === null ||
    hasDraftGeneratedBlock(parsedDraft.blocks, context.briefHeading)
  ) {
    return {
      kind: "refused",
      message: auditRefusalText([]),
      data: { findings: [] },
    };
  }
  const rawEditPlan = planChapterRevisionSection({
    chapterKey,
    targetBlockKey: state.entry.blockKey,
    draftBlocks: parsedDraft.blocks,
    draftSummary,
    section: context.section,
    revisionDay: context.today,
    sealOf: sealOfBlock,
    declaredHeaderKeys: declaredFamilyHeaderKeys(context),
  });
  if (
    rawEditPlan.newChapterBlockKey === null ||
    rawEditPlan.newChapterPlain === null
  ) {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `Draft did not contain revised chapter "${chapterKey}".`,
        repair: `include the revised chapter block in the draft and run chapter apply --wiki <root> --record ${context.recordId} --draft <path> --revise ${chapterKey} again.`,
      }),
    };
  }
  const editPlan = withGeneratedBlocksPlan(rawEditPlan, generatedPlan);
  const published = publishSectionPlan({
    identity,
    context,
    editPlan,
    options,
  });
  if (published.kind === "refused") {
    return surfaceFaultOutcome(published.fault);
  }
  return {
    kind: "ready-revise",
    access: context.access,
    selection: context.store.selection,
    wikiRoot,
    recordId: context.recordId,
    chapterKey,
    targetSeal: state.request.targetSeal,
    reopenOpenedAt: state.request.openedAt,
    reopenReason: state.request.reason,
    location: context.section.note.location.label,
    now: roundedNow,
    family: context.effectiveFamily,
    archetypeFields: archetypeFieldMapOf(context.composedArchetype),
    archetypeTable: context.archetypeTable,
    editPlan,
    preservedHandEditedKeys: generatedPlan.preservedHandEditedKeys,
    findings: generatedPlan.findings,
    publication: published.publication,
    readBack: {
      chapterKey,
      blockKey: state.entry.blockKey,
      targetSeal: state.request.targetSeal,
      supersededVersion: state.entry.version,
      expectedInForceVersion: state.nextVersion,
      expectedPlain: rawEditPlan.newChapterPlain,
    },
  };
}

async function preparePublishedOrLandedRevision(input: {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly chapterKey: ChapterKey;
  readonly context: RelationshipPlanContext;
  readonly draftText: string;
  readonly state: Extract<
    ChapterRevisionState,
    { readonly kind: "published-open" | "landed" }
  >;
  readonly options: ChapterApplyCommandOptions;
}): Promise<RevisionPrepareOutcome> {
  const { identity, wikiRoot, chapterKey, context, draftText, state, options } =
    input;
  const targetSealRefusal = refusedNonSealedChapter({
    recordId: context.recordId,
    chapterKey,
    section: context.section,
    noteState: state.noteState,
    options,
  });
  if (targetSealRefusal !== null) return targetSealRefusal;
  const otherSealRefusal = refusedApprovedSeals(context.section, options);
  if (otherSealRefusal !== null) return otherSealRefusal;

  const { parsedDraft, draftSummary } = parseDraftAndSummary(
    draftText,
    context,
    options,
  );
  const roundedNow = buildMinuteOf(context.now);
  const declaredHeaderKeys = declaredFamilyHeaderKeys(context);
  const generatedPlan = await planGeneratedForParsedDraft({
    parsedDraft,
    context,
    roundedNow,
    options,
  });
  const strippedSection = sectionWithoutGeneratedBlocks(
    context.section,
    context.briefHeading,
  );
  const landed =
    parsedDraft.kind === "ok" &&
    generatedPlan !== null &&
    isRevisionDraftLanded({
      chapterKey,
      draftBlocks: parsedDraft.blocks,
      hasUnmarkedBlocks: hasAnyUnmarkedBlocks({
        draft: parsedDraft,
        section: strippedSection,
      }),
      draftSummary,
      section: strippedSection,
      sealOf: sealOfBlock,
      hasAnySealFinding: hasBlockingSealFindings(
        context.section,
        options,
        generatedPlan.preservedHandEditedKeys,
      ),
      declaredHeaderKeys,
    });
  if (!landed || generatedPlan === null) {
    return {
      kind: "precondition",
      message:
        state.kind === "published-open"
          ? refusalLine({
              problem: `Chapter ${chapterKey} revision is already published on the note, but this draft differs from the written draft.`,
              repair: `run chapter apply --wiki <root> --record ${context.recordId} --draft <path> --revise ${chapterKey} with the exact draft that was written to finish closing the reopen request.`,
            })
          : refusalLine({
              problem: `Chapter ${chapterKey} has no open reopen request for record "${context.recordId}" and this draft differs from the landed revision.`,
              repair: `run chapter reopen --wiki <root> --record ${context.recordId} --reference ${chapterKey} --because-file <path> to start a new revision.`,
            }),
    };
  }
  const base: RevisionOutcomeBase = {
    access: context.access,
    selection: context.store.selection,
    wikiRoot,
    recordId: context.recordId,
    location: context.section.note.location.label,
    now: roundedNow,
    family: context.effectiveFamily,
    archetypeFields: archetypeFieldMapOf(context.composedArchetype),
    preservedHandEditedKeys: generatedPlan.preservedHandEditedKeys,
    findings: generatedPlan.findings,
    readBack: {
      chapterKey,
      blockKey: state.entry.blockKey,
      targetSeal: state.request.targetSeal,
      supersededVersion: state.supersededVersion,
      expectedInForceVersion: state.entry.version,
      expectedPlain: state.entry.plainText,
    },
  };
  if (state.kind === "published-open") {
    return {
      ...base,
      kind: "close-published-revision",
      chapterKey,
      targetSeal: state.request.targetSeal,
      reopenOpenedAt: state.request.openedAt,
      reopenReason: state.request.reason,
      draftText,
      privacy: context.noteLevel,
      briefHeading: context.briefHeading,
      archetypeTable: context.archetypeTable,
      declaredHeaderKeys,
    };
  }
  const settled = preparePendingSectionSettle({
    access: context.access,
    section: context.section,
    privacy: context.noteLevel,
    commandIdentity: identity,
    publishSection: options.publishSection,
  });
  if (settled?.kind === "refused") {
    return surfaceFaultOutcome(settled.fault);
  }
  return {
    ...base,
    kind: "unchanged-revise",
    publication: settled?.publication ?? null,
  };
}

export async function prepareChapterRevision(input: {
  readonly cli: string;
  readonly identity: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly rawDraftPath: string;
  readonly chapterKey: ChapterKey;
  readonly options: ChapterApplyCommandOptions;
}): Promise<RevisionPrepareOutcome> {
  const {
    cli,
    identity,
    wikiRoot,
    rawRecordId,
    rawDraftPath,
    chapterKey,
    options,
  } = input;
  const loaded = await readPlanContextForApply({
    cli,
    wikiRoot,
    rawRecordId,
    rawDraftPath,
    options,
  });
  if (!loaded.ok) return loaded.outcome;
  const { context } = loaded;
  const storedState = readSectionStoreState(
    context.store.selection,
    context.recordId,
    options.relationship.sectionHeading,
  );
  if (storedState.kind === "refused") {
    return mapStoreRefusalForRevision(storedState);
  }
  const storedEntries =
    storedState.kind === "ok" ? storedState.value.entries : [];
  const request =
    context.reopenRequests.find(
      (entry) =>
        entry.recordId === context.recordId && entry.chapterKey === chapterKey,
    ) ?? null;
  const resolved = resolveApprovedChapterForRevision({
    section: context.section,
    matched: options.matchedEntriesOf(context.section),
    chapterKey,
    sealOf: sealOfBlock,
  });
  const state = chapterRevisionStateOf({
    recordId: context.recordId,
    chapterKey,
    request,
    resolved,
    storedEntries,
  });
  switch (state.kind) {
    case "ineligible":
      return { kind: "precondition", message: state.message };
    case "to-write":
      return prepareToWriteRevision({
        identity,
        wikiRoot,
        chapterKey,
        context,
        draftText: context.draftText ?? "",
        state,
        options,
      });
    case "published-open":
    case "landed":
      return preparePublishedOrLandedRevision({
        identity,
        wikiRoot,
        chapterKey,
        context,
        draftText: context.draftText ?? "",
        state,
        options,
      });
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }
}
