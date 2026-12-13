import { basename } from "node:path";
import type { Family, FamilyTable } from "../../family-table/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type {
  PrivacyLevel,
  RecordId,
  SectionRead,
} from "../../note-surface/rules.ts";
import type { ReopenRequest } from "../../shared/item-store/reopen-requests/rules.ts";
import { parseHeaderOutcome } from "../../shared/markdown-sections.ts";
import { sealForSealedText, sealOfBlock } from "../../shared/section-seals.ts";
import {
  type PlanWeeklyLog,
  logRowRecordMapFromOutcome,
} from "../../shared/weekly-log.ts";
import { selectChapterQuestions } from "../archetypes/composed/rules.ts";
import {
  type PlanCue,
  type PlanLens,
  planArchetypeFieldsFor,
  planCuesFor,
  planLensesFor,
} from "../archetypes/plan-outputs/rules.ts";
import type {
  ArchetypeField,
  ArchetypeSection,
} from "../archetypes/table/rules.ts";
import {
  auditChapterDraft,
  type DraftAuditAnswer,
  type DraftAuditWeeklyLog,
} from "../draft-audit/rules.ts";
import {
  type StaleFactEntry,
  type UncitedFactRowEntry,
  staleFactsForSection,
  uncitedFactRowsForSection,
} from "../fact-tables/plan/rules.ts";
import {
  type ConfirmedPatternEntry,
  type PatternCandidate,
  patternCandidatesFor,
} from "../pattern/candidates/rules.ts";
import { detectorSpansFor } from "../pattern/decisions/rules.ts";
import {
  type OtherRecordSharedKindOutcome,
  type SharedKindEntry,
  readSharedKinds,
} from "../pattern/shared-kinds/read.ts";
import type {
  RelationshipPlanCommandOptions,
  RelationshipPlanContext,
} from "../plan-prepare.ts";
import { resolveNotePlanArchetypes } from "../plan-store.ts";
import {
  type WithheldRowSummary,
  projectLogRowsByPrivacy,
  withheldRowSummaries,
} from "../privacy/rules.ts";
import {
  type ReconfirmationItem,
  reconfirmationItemsFor,
} from "../revisions/reconfirmation/rules.ts";
import { logRowsProvenanceFor } from "../section/provenance/log-rows/rules.ts";
import {
  formatProvenanceStem,
  type ProvenanceCoverageGap,
} from "../section/provenance/rules.ts";
import {
  parseRelationshipSection,
  plansBlockOf,
  standingFactsBlockOf,
  supersededFactsBlockOf,
} from "../section/rules.ts";
import { formatSummaryStem } from "../section/summary-line/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import {
  type VolumeStem,
  foldDueForSection,
  volumeStemsForSection,
} from "../volume/plan/rules.ts";
import { coverageGapsForPlan, evidenceBasisForPlan } from "./evidence-basis.ts";
import type { ChapterPlanEvidenceMix } from "./evidence-mix/rules.ts";
import { selectChapterPlanEvidenceMix } from "./evidence-mix/rules.ts";
import type { ChapterPlanRevisionContext } from "./revision/rules.ts";
import {
  type ChapterPlanWindow,
  type DanglingLocatorChapter,
  approvedChaptersOf,
  danglingLocatorsFor,
  lastApprovedChapter,
  planChapterWindow,
} from "./rules.ts";

function noteNameForSection(section: SectionRead): string | null {
  const title = section.note.context.title;
  if (title !== null && title.trim() !== "") return title.trim();
  const label = section.note.location.label.trim();
  if (label === "") return null;
  const fileName = basename(label).replace(/\.md$/i, "");
  const withoutDate = fileName.replace(/^\d{4}-\d{2}-\d{2}-/, "");
  return withoutDate === "" ? null : withoutDate;
}

type ArchetypeChapterPlanOutputs = {
  readonly noteLevel: PrivacyLevel;
  readonly chapterQuestions: readonly string[];
  readonly chapterQuestionsOmitted: number;
  readonly interviewPrompts: readonly string[];
};

type ChapterPlanProjection = {
  readonly today: string;
  readonly plan: ChapterPlanWindow;
  readonly openWindow: ChapterPlanWindow["window"];
  readonly evidenceMix: ChapterPlanEvidenceMix;
  readonly localGaps: readonly ProvenanceCoverageGap[];
  readonly danglingLocators: readonly DanglingLocatorChapter[];
  readonly staleFacts: readonly StaleFactEntry[];
  readonly uncitedFactRows: readonly UncitedFactRowEntry[];
  readonly withheldRows: readonly WithheldRowSummary[];
  readonly foldDue: readonly string[];
  readonly volumeStems: readonly VolumeStem[];
  readonly patternCandidates: readonly PatternCandidate[];
  readonly confirmedPatterns: readonly ConfirmedPatternEntry[];
  readonly reconfirm: readonly ReconfirmationItem[];
  readonly revision: ChapterPlanRevisionContext;
  readonly noteLevel: PrivacyLevel;
  readonly draftLevel: PrivacyLevel;
  readonly cues: readonly PlanCue[];
  readonly lenses: readonly PlanLens[];
  readonly archetypeFields: readonly ArchetypeField[];
  readonly archetypeSections: readonly ArchetypeSection[];
  readonly archetypeOutputs?: ArchetypeChapterPlanOutputs;
  readonly evidenceBasis: string;
  readonly summaryStem: string;
  readonly provenanceStem: string;
  readonly heldSourceLocators: ReadonlySet<string>;
};

function archetypePlanFieldsFor(context: RelationshipPlanContext): {
  readonly cues: readonly PlanCue[];
  readonly lenses: readonly PlanLens[];
  readonly archetypeFields: readonly ArchetypeField[];
  readonly archetypeSections: readonly ArchetypeSection[];
  readonly archetypeOutputs?: ArchetypeChapterPlanOutputs;
} {
  const composed = context.composedArchetype;
  const lensWording = context.archetypeTable?.lensWording;
  const cues = planCuesFor({
    composedCues: composed?.cues ?? [],
  });
  const lenses = planLensesFor({
    composedLenses: composed?.lenses ?? [],
    ...(lensWording === undefined ? {} : { lensWording }),
  });
  const archetypeFields = planArchetypeFieldsFor({
    composedFields: composed?.fields ?? [],
  });
  if (composed === null) {
    return {
      cues,
      lenses,
      archetypeFields,
      archetypeSections: [],
    };
  }
  return {
    cues,
    lenses,
    archetypeFields,
    archetypeSections: composed.sections,
    archetypeOutputs: {
      noteLevel: context.noteLevel,
      ...selectChapterQuestions(composed.questions),
      interviewPrompts: composed.prompts,
    },
  };
}

export function buildChapterPlan(input: {
  readonly wikiRoot: string;
  readonly context: RelationshipPlanContext;
  readonly relationship: RelationshipSettings;
  readonly sources: IngestionDeclarations["sources"];
  readonly revision?: ChapterPlanRevisionContext;
  readonly planOverride?: ChapterPlanWindow | null;
}): ChapterPlanProjection {
  const { context } = input;
  const activePlan = input.planOverride ?? context.plan;
  const revision: ChapterPlanRevisionContext = input.revision ?? {
    kind: "next-chapter",
  };
  const standingFactsBlock = standingFactsBlockOf(context.parsedSection);
  const plansBlock = plansBlockOf(context.parsedSection);
  const supersededFactsBlock = supersededFactsBlockOf(context.parsedSection);
  const noteLevel = context.noteLevel;
  const recordWeeklyLogRows =
    context.weeklyLog.kind === "valid"
      ? context.weeklyLog.rows.filter((row) => row.record === context.recordId)
      : [];
  const logProjection = projectLogRowsByPrivacy({
    rows: recordWeeklyLogRows,
    noteLevel,
  });
  const staleFacts = staleFactsForSection({
    standingFacts: standingFactsBlock?.table ?? null,
    blockEntry: standingFactsBlock?.blockEntry ?? null,
    today: context.today,
  });
  const uncitedFactRows = uncitedFactRowsForSection({
    rows: logProjection.visible,
    recordId: context.recordId,
    window: activePlan.window,
    blockEntries: [
      standingFactsBlock?.blockEntry ?? null,
      plansBlock?.blockEntry ?? null,
      supersededFactsBlock?.blockEntry ?? null,
    ],
    noteLevel,
    withdrawnIds: logProjection.withdrawnIds,
  });
  const foldDue = foldDueForSection({
    parsed: context.parsedSection,
    today: context.today,
  });
  const volumeStems = volumeStemsForSection({
    parsed: context.parsedSection,
    foldDue,
    today: context.today,
  });
  const detectorSpans = detectorSpansFor({
    approvedChapters: context.approvedChapters,
    openWindow: context.plan.window,
  });
  const { patternCandidates, confirmedPatterns } = patternCandidatesFor({
    recordId: context.recordId,
    rows: recordWeeklyLogRows,
    logProjection,
    spans: detectorSpans,
  });
  const { items: reconfirm } = reconfirmationItemsFor({
    recordId: context.recordId,
    parsedSection: context.parsedSection,
    leftNote: context.section.leftNote,
    recordRows: recordWeeklyLogRows,
    spans: detectorSpans,
    reopenRequests: context.reopenRequests,
    withheldIds: logProjection.withheldIds,
    withdrawnIds: logProjection.withdrawnIds,
  });
  const danglingLocators = danglingLocatorsFor(
    context.parsedSection,
    context.heldSourceLocators,
  );
  const selectedEvidence = selectChapterPlanEvidenceMix({
    items: context.eligibleItems,
    recordId: context.recordId,
    window: activePlan.window,
    timeZone: activePlan.window.timeZone,
    cutoffMilliseconds: context.now.getTime(),
    sources: input.sources,
    writtenSources: input.relationship.writtenSources,
    reflectionSource: context.reflectionSource,
    latestApprovedReadThrough: context.latestApproved?.readThrough ?? null,
    approvedChapters: context.approvedChapters,
    chapterLength: activePlan.chapterLength,
  });
  const gaps = coverageGapsForPlan({
    coverage: context.store.coverage,
    sources: input.sources,
    reflectionSource: context.reflectionSource,
    recordId: context.recordId,
    peopleListRows: context.peopleListRows,
    window: activePlan.window,
    today: context.today,
  });
  const evidenceBasis = evidenceBasisForPlan({
    storeId: context.store.storeId,
    storeEpoch: context.store.storeEpoch,
    recordId: context.recordId,
    window: activePlan.window,
    readThrough: context.store.readThrough,
    sources: input.sources,
    reflectionSource: context.reflectionSource,
    writtenSources: input.relationship.writtenSources,
    basisItems: selectedEvidence.basisItems,
    instantGaps: gaps.instantGaps,
  });
  const summaryStem = formatSummaryStem({
    firstLocalDate: activePlan.window.firstLocalDate,
    lastLocalDate: activePlan.window.lastLocalDate,
    soFar: !activePlan.due,
    counted: selectedEvidence.evidenceMix.counted,
    gapCount: gaps.localGaps.length,
  });
  const logRows = logRowsProvenanceFor({
    hasWeeklyLog: context.weeklyLog.kind === "valid",
    rows:
      logProjection.totalRowCount === 0
        ? []
        : [...logProjection.visible, ...logProjection.withheld],
    recordId: context.recordId,
    window: activePlan.window,
  });
  const provenanceStem = formatProvenanceStem({
    window: activePlan.window,
    skippedSpan: activePlan.skippedSpan,
    counted: selectedEvidence.evidenceMix.counted,
    writtenEpisodes: selectedEvidence.evidenceMix.contactEpisodes.written,
    otherEpisodes: selectedEvidence.evidenceMix.contactEpisodes.other,
    reflections: selectedEvidence.reflectionCount,
    rememberedLater: selectedEvidence.rememberedLaterCount,
    logRows,
    ...(context.composedArchetype === null
      ? {}
      : { archetypeVersions: context.composedArchetype.versions }),
    coverageGaps: gaps.localGaps,
    readThrough: context.store.readThrough,
    evidenceBasis,
  });
  const archetypePlan = archetypePlanFieldsFor(context);
  return {
    today: context.today,
    plan: activePlan,
    openWindow: context.plan.window,
    evidenceMix: selectedEvidence.evidenceMix,
    localGaps: gaps.localGaps,
    danglingLocators,
    staleFacts,
    uncitedFactRows,
    withheldRows: withheldRowSummaries(logProjection),
    foldDue,
    volumeStems,
    patternCandidates,
    confirmedPatterns,
    reconfirm,
    revision,
    noteLevel,
    draftLevel: noteLevel,
    ...archetypePlan,
    evidenceBasis,
    summaryStem,
    provenanceStem,
    heldSourceLocators: context.heldSourceLocators,
  };
}

function draftAuditWeeklyLogFromPlan(
  weeklyLog: PlanWeeklyLog,
): DraftAuditWeeklyLog {
  switch (weeklyLog.kind) {
    case "no-folder":
      return { kind: "no-folder" };
    case "valid":
      return {
        kind: "ready",
        logRowRecords: logRowRecordMapFromOutcome(weeklyLog),
        rows: weeklyLog.rows,
      };
    default: {
      const unhandled: never = weeklyLog;
      return unhandled;
    }
  }
}

export async function sharedKindsForPlan(input: {
  readonly context: RelationshipPlanContext;
  readonly projection: Pick<
    ChapterPlanProjection,
    "patternCandidates" | "confirmedPatterns"
  >;
  readonly relationship: RelationshipSettings;
  readonly readSection: RelationshipPlanCommandOptions["readSection"];
}): Promise<readonly SharedKindEntry[]> {
  if (input.context.weeklyLog.kind !== "valid") return [];
  const targetCandidateKinds = [
    ...input.projection.patternCandidates.map((entry) => entry.kind),
    ...input.projection.confirmedPatterns.map((entry) => entry.kind),
  ];
  const readOtherRecordState = async (
    otherRecordId: RecordId,
  ): Promise<OtherRecordSharedKindOutcome> => {
    const sectionOutcome = await input.readSection(
      input.context.access,
      otherRecordId,
      input.relationship.sectionHeading,
    );
    if (sectionOutcome.kind === "refused") {
      return { kind: "refused" };
    }
    const archetypeOutcome = resolveNotePlanArchetypes({
      recordId: otherRecordId,
      filed: input.context.filed,
      section: sectionOutcome.section,
      familyTable: input.context.familyTable,
      archetypeTable: input.context.archetypeTable,
      relationship: input.relationship,
    });
    if (!archetypeOutcome.ok) {
      return { kind: "refused" };
    }
    const parsedSection = parseRelationshipSection(
      sectionOutcome.section,
      input.relationship.sectionHeading,
      { sealOf: sealOfBlock },
    );
    const approvedChapters = approvedChaptersOf(
      parsedSection,
      sectionOutcome.section.leftNote,
    );
    const latestApproved = lastApprovedChapter(
      parsedSection,
      sectionOutcome.section.leftNote,
    );
    const otherPlan = planChapterWindow({
      today: input.context.today,
      timeZone: input.context.timeZone,
      chapterLength:
        archetypeOutcome.noteChapterLength ??
        archetypeOutcome.composedArchetype?.chapterLength ??
        input.relationship.chapterLength ??
        "quarterly",
      latestApprovedWindow: latestApproved?.window ?? null,
    });
    return {
      kind: "readable",
      noteLevel: archetypeOutcome.noteLevel,
      spans: detectorSpansFor({
        approvedChapters,
        openWindow: otherPlan.window,
      }),
    };
  };
  return readSharedKinds({
    targetRecordId: input.context.recordId,
    targetNoteLevel: input.context.noteLevel,
    targetCandidateKinds,
    weeklyLogRows: input.context.weeklyLog.rows,
    readOtherRecordState,
  });
}

export async function auditDraftForPlan(input: {
  readonly wikiRoot: string;
  readonly draftText: string;
  readonly section: SectionRead;
  readonly familyTable: FamilyTable | null;
  readonly effectiveFamily: Family | null;
  readonly projection: ChapterPlanProjection;
  readonly weeklyLog: PlanWeeklyLog;
  readonly reopenRequests: readonly ReopenRequest[];
  readonly relationship: RelationshipSettings;
  readonly briefHeading?: string;
  readonly sources: IngestionDeclarations["sources"];
}): Promise<DraftAuditAnswer> {
  const rawFamily = input.section.note.context.headerFields["family"];
  const familyName =
    input.effectiveFamily?.family ??
    (typeof rawFamily === "string" && rawFamily.trim() !== ""
      ? rawFamily.trim()
      : null);
  return auditChapterDraft({
    draftText: input.draftText,
    section: input.section,
    mode: input.projection.revision,
    plan: input.projection.plan,
    openWindow: input.projection.openWindow,
    summaryStem: input.projection.summaryStem,
    provenanceStem: input.projection.provenanceStem,
    today: input.projection.today,
    relationship: input.relationship,
    ...(input.briefHeading === undefined
      ? {}
      : { briefHeading: input.briefHeading }),
    declaredSources: new Set(Object.keys(input.sources)),
    heldSourceLocators: input.projection.heldSourceLocators,
    staleFacts: input.projection.staleFacts,
    uncitedFactRows: input.projection.uncitedFactRows,
    foldDue: input.projection.foldDue,
    noteLevel: input.projection.noteLevel,
    archetypeSections: input.projection.archetypeSections,
    activeLenses: input.projection.lenses,
    weeklyLog: draftAuditWeeklyLogFromPlan(input.weeklyLog),
    reopenRequests: input.reopenRequests,
    summaryMaxLength: input.familyTable?.summaryMaxLength ?? null,
    isPersonRecord: familyName === "person",
    noteName: noteNameForSection(input.section),
    parseHeader: parseHeaderOutcome,
    sealOf: sealOfBlock,
    sealForText: sealForSealedText,
  });
}
