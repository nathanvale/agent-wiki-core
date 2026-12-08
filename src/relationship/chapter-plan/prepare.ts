import { basename } from "node:path";
import { placementOf } from "../../family-table/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { SectionRead } from "../../note-surface/rules.ts";
import { readFamilyTable } from "../../shared/family-table.ts";
import { parseHeaderOutcome } from "../../shared/markdown-sections.ts";
import { sealForSealedText, sealOfBlock } from "../../shared/section-seals.ts";
import {
  logRowRecordMapFromOutcome,
  readWeeklyLog,
  weeklyLogReadFailureText,
} from "../../shared/weekly-log.ts";
import {
  auditChapterDraft,
  type DraftAuditAnswer,
  type DraftAuditWeeklyLog,
} from "../draft-audit/rules.ts";
import type { RelationshipPlanContext } from "../plan-prepare.ts";
import {
  formatProvenanceStem,
  type ProvenanceCoverageGap,
} from "../section/provenance/rules.ts";
import { formatSummaryStem } from "../section/summary-line/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { coverageGapsForPlan, evidenceBasisForPlan } from "./evidence-basis.ts";
import type { ChapterPlanEvidenceMix } from "./evidence-mix/rules.ts";
import { selectChapterPlanEvidenceMix } from "./evidence-mix/rules.ts";
import type { ChapterPlanWindow, DanglingLocatorChapter } from "./rules.ts";
import { danglingLocatorsFor } from "./rules.ts";

function summaryMaxLengthForWiki(wikiRoot: string): number | null {
  const loaded = readFamilyTable(wikiRoot);
  return loaded.ok ? loaded.table.summaryMaxLength : null;
}

export function effectiveFamilyForSection(
  wikiRoot: string,
  section: SectionRead,
): string | null {
  const rawFamily = section.note.context.headerFields["family"];
  const explicitFamily =
    typeof rawFamily === "string" && rawFamily.trim() !== ""
      ? rawFamily.trim()
      : null;
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) return explicitFamily;
  const placement = placementOf(
    { path: section.note.location.label, family: explicitFamily },
    loaded.table,
  );
  return (
    placement.effectiveFamily?.family ??
    placement.expectedFamily ??
    explicitFamily
  );
}

function noteNameForSection(section: SectionRead): string | null {
  const title = section.note.context.title;
  if (title !== null && title.trim() !== "") return title.trim();
  const label = section.note.location.label.trim();
  if (label === "") return null;
  const fileName = basename(label).replace(/\.md$/i, "");
  const withoutDate = fileName.replace(/^\d{4}-\d{2}-\d{2}-/, "");
  return withoutDate === "" ? null : withoutDate;
}

type ChapterPlanProjection = {
  readonly today: string;
  readonly plan: ChapterPlanWindow;
  readonly evidenceMix: ChapterPlanEvidenceMix;
  readonly localGaps: readonly ProvenanceCoverageGap[];
  readonly danglingLocators: readonly DanglingLocatorChapter[];
  readonly evidenceBasis: string;
  readonly summaryStem: string;
  readonly provenanceStem: string;
  readonly heldSourceLocators: ReadonlySet<string>;
};

export function buildChapterPlan(input: {
  readonly context: RelationshipPlanContext;
  readonly relationship: RelationshipSettings;
  readonly sources: IngestionDeclarations["sources"];
}): ChapterPlanProjection {
  const { context } = input;
  const danglingLocators = danglingLocatorsFor(
    context.parsedSection,
    context.heldSourceLocators,
  );
  const selectedEvidence = selectChapterPlanEvidenceMix({
    items: context.eligibleItems,
    recordId: context.recordId,
    window: context.plan.window,
    timeZone: context.timeZone,
    cutoffMilliseconds: context.now.getTime(),
    sources: input.sources,
    writtenSources: input.relationship.writtenSources,
    reflectionSource: context.reflectionSource,
    latestApprovedReadThrough: context.latestApproved?.readThrough ?? null,
    approvedChapters: context.approvedChapters,
    chapterLength: context.plan.chapterLength,
  });
  const gaps = coverageGapsForPlan({
    coverage: context.store.coverage,
    sources: input.sources,
    reflectionSource: context.reflectionSource,
    recordId: context.recordId,
    peopleListRows: context.peopleListRows,
    window: context.plan.window,
    today: context.today,
  });
  const evidenceBasis = evidenceBasisForPlan({
    storeId: context.store.storeId,
    storeEpoch: context.store.storeEpoch,
    recordId: context.recordId,
    window: context.plan.window,
    readThrough: context.store.readThrough,
    sources: input.sources,
    reflectionSource: context.reflectionSource,
    writtenSources: input.relationship.writtenSources,
    basisItems: selectedEvidence.basisItems,
    instantGaps: gaps.instantGaps,
  });
  const summaryStem = formatSummaryStem({
    firstLocalDate: context.plan.window.firstLocalDate,
    lastLocalDate: context.plan.window.lastLocalDate,
    soFar: !context.plan.due,
    counted: selectedEvidence.evidenceMix.counted,
    gapCount: gaps.localGaps.length,
  });
  const provenanceStem = formatProvenanceStem({
    window: context.plan.window,
    skippedSpan: context.plan.skippedSpan,
    counted: selectedEvidence.evidenceMix.counted,
    writtenEpisodes: selectedEvidence.evidenceMix.contactEpisodes.written,
    otherEpisodes: selectedEvidence.evidenceMix.contactEpisodes.other,
    reflections: selectedEvidence.reflectionCount,
    rememberedLater: selectedEvidence.rememberedLaterCount,
    coverageGaps: gaps.localGaps,
    readThrough: context.store.readThrough,
    evidenceBasis,
  });
  return {
    today: context.today,
    plan: context.plan,
    evidenceMix: selectedEvidence.evidenceMix,
    localGaps: gaps.localGaps,
    danglingLocators,
    evidenceBasis,
    summaryStem,
    provenanceStem,
    heldSourceLocators: context.heldSourceLocators,
  };
}

function draftAuditWeeklyLogFor(wikiRoot: string): DraftAuditWeeklyLog {
  const outcome = readWeeklyLog(wikiRoot);
  switch (outcome.kind) {
    case "no-folder":
      return { kind: "ready", logRowRecords: new Map() };
    case "valid":
      return {
        kind: "ready",
        logRowRecords: logRowRecordMapFromOutcome(outcome),
      };
    case "invalid": {
      const first = outcome.findings[0];
      return {
        kind: "invalid",
        detail: `Weekly log is invalid (${first.detail}). Repair: fix the weekly-log finding and run \`family check\` before approving this draft.`,
      };
    }
    case "unreadable":
      return {
        kind: "unreadable",
        detail: weeklyLogReadFailureText(outcome.failure),
      };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function auditDraftForPlan(input: {
  readonly wikiRoot: string;
  readonly draftText: string;
  readonly section: SectionRead;
  readonly projection: ChapterPlanProjection;
  readonly relationship: RelationshipSettings;
  readonly sources: IngestionDeclarations["sources"];
}): DraftAuditAnswer {
  return auditChapterDraft({
    draftText: input.draftText,
    section: input.section,
    plan: input.projection.plan,
    summaryStem: input.projection.summaryStem,
    provenanceStem: input.projection.provenanceStem,
    today: input.projection.today,
    relationship: input.relationship,
    declaredSources: new Set(Object.keys(input.sources)),
    heldSourceLocators: input.projection.heldSourceLocators,
    weeklyLog: draftAuditWeeklyLogFor(input.wikiRoot),
    summaryMaxLength: summaryMaxLengthForWiki(input.wikiRoot),
    isPersonRecord:
      effectiveFamilyForSection(input.wikiRoot, input.section) === "person",
    noteName: noteNameForSection(input.section),
    parseHeader: parseHeaderOutcome,
    sealOf: sealOfBlock,
    sealForText: sealForSealedText,
  });
}
