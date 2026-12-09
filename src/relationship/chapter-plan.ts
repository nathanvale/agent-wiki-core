import type { PrivacyLevel } from "../note-surface/rules.ts";
import type { StoreRefusalAnswer } from "../shared/item-store/store-refusals.ts";
import { formatInstantInTimeZone } from "../shared/local-day/rules.ts";
import {
  noInput,
  stringOption,
  wikiOption,
  wikiStoreReadCommand,
} from "../shared/wiki-command.ts";
import type { PlanCue, PlanLens } from "./archetypes/plan-outputs/rules.ts";
import type { ArchetypeSelectionSource } from "./archetypes/selection/rules.ts";
import type {
  ArchetypeField,
  ArchetypeName,
} from "./archetypes/table/rules.ts";
import type { ChapterPlanEvidenceMix } from "./chapter-plan/evidence-mix/rules.ts";
import { chapterPlanPlainLines } from "./chapter-plan/plain/rules.ts";
import {
  auditDraftForPlan,
  buildChapterPlan,
  sharedKindsForPlan,
} from "./chapter-plan/prepare.ts";
import type {
  ChapterPlanWindow,
  DanglingLocatorChapter,
} from "./chapter-plan/rules.ts";
import type { DraftAuditAnswer } from "./draft-audit/rules.ts";
import type {
  StaleFactEntry,
  UncitedFactRowEntry,
} from "./fact-tables/plan/rules.ts";
import type {
  ConfirmedPatternEntry,
  PatternCandidate,
} from "./pattern/candidates/rules.ts";
import type { SharedKindEntry } from "./pattern/shared-kinds/read.ts";
import {
  type RelationshipPlanCommandOptions,
  preparePlanCommandContext,
} from "./plan-prepare.ts";
import type { WithheldRowSummary } from "./privacy/rules.ts";
import type { ProvenanceCoverageGap } from "./section/provenance/rules.ts";
import type { VolumeStem } from "./volume/plan/rules.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const draftOption = stringOption(
  "--draft",
  "Path to a draft relationship section file in plain form to audit against the plan.",
  false,
);

type ChapterPlanData = ChapterPlanWindow &
  ChapterPlanEvidenceMix & {
    readonly summaryNow: string | null;
    readonly cutoff: string;
    readonly coverageGaps: readonly ProvenanceCoverageGap[];
    readonly danglingLocators: readonly DanglingLocatorChapter[];
    readonly staleFacts: readonly StaleFactEntry[];
    readonly uncitedFactRows: readonly UncitedFactRowEntry[];
    readonly withheldRows: readonly WithheldRowSummary[];
    readonly foldDue: readonly string[];
    readonly volumeStems: readonly VolumeStem[];
    readonly patternCandidates: readonly PatternCandidate[];
    readonly confirmedPatterns: readonly ConfirmedPatternEntry[];
    readonly sharedKinds: readonly SharedKindEntry[];
    readonly readThrough: number;
    readonly evidenceBasis: string;
    readonly summaryStem: string;
    readonly provenanceStem: string;
    readonly archetypes: readonly ArchetypeName[];
    readonly archetypesFrom: ArchetypeSelectionSource;
    readonly draftLevel: PrivacyLevel;
    readonly cues: readonly PlanCue[];
    readonly lenses: readonly PlanLens[];
    readonly archetypeFields: readonly ArchetypeField[];
    readonly noteLevel?: PrivacyLevel;
    readonly chapterQuestions?: readonly string[];
    readonly chapterQuestionsOmitted?: number;
    readonly interviewPrompts?: readonly string[];
    readonly draft?: DraftAuditAnswer;
  };

type ChapterPlanAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: ChapterPlanData;
    }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer;

function readSummaryNow(
  headerFields: Readonly<Record<string, unknown>>,
): string | null {
  const raw = Object.hasOwn(headerFields, "summary")
    ? headerFields["summary"]
    : undefined;
  return typeof raw === "string" ? raw : null;
}

function planMessageFor(recordId: string, plan: ChapterPlanWindow): string {
  const span = `${plan.window.firstLocalDate} to ${plan.window.lastLocalDate}`;
  const status = plan.due ? "due" : `not due; due on ${plan.dueOn}`;
  return `Chapter plan for ${recordId}: ${plan.chapterKey} (${span}, ${status}).`;
}

async function runChapterPlan(
  cli: string,
  wikiRoot: string,
  rawRecordId: string,
  rawDraftPath: string | undefined,
  options: RelationshipPlanCommandOptions,
): Promise<ChapterPlanAnswer> {
  const prepared = await preparePlanCommandContext({
    cli,
    wikiRoot,
    rawRecordId,
    draftMode:
      rawDraftPath === undefined
        ? { kind: "plan-only" }
        : { kind: "audit-draft", draftPath: rawDraftPath },
    environment: options.environment,
    sources: options.sources,
    families: options.families,
    relationship: options.relationship,
    calendar: options.calendar,
    sectionAccessFor: options.sectionAccessFor,
    readSection: options.readSection,
  });
  if (prepared.kind !== "ok") return prepared;
  const { context } = prepared;
  const projection = buildChapterPlan({
    wikiRoot,
    context,
    relationship: options.relationship,
    sources: options.sources,
  });
  const sharedKinds = await sharedKindsForPlan({
    context,
    projection,
    relationship: options.relationship,
    readSection: options.readSection,
  });
  const draft =
    context.draftText === undefined
      ? undefined
      : await auditDraftForPlan({
          wikiRoot,
          draftText: context.draftText,
          section: context.section,
          familyTable: context.familyTable,
          effectiveFamily: context.effectiveFamily,
          projection,
          weeklyLog: context.weeklyLog,
          relationship: options.relationship,
          briefHeading: context.briefHeading,
          sources: options.sources,
        });
  const data: ChapterPlanData = {
    ...projection.plan,
    ...projection.evidenceMix,
    summaryNow: readSummaryNow(context.section.note.context.headerFields),
    cutoff: formatInstantInTimeZone(context.now, context.timeZone),
    coverageGaps: projection.localGaps,
    danglingLocators: projection.danglingLocators,
    staleFacts: projection.staleFacts,
    uncitedFactRows: projection.uncitedFactRows,
    withheldRows: projection.withheldRows,
    foldDue: projection.foldDue,
    volumeStems: projection.volumeStems,
    patternCandidates: projection.patternCandidates,
    confirmedPatterns: projection.confirmedPatterns,
    sharedKinds,
    readThrough: context.store.readThrough,
    evidenceBasis: projection.evidenceBasis,
    summaryStem: projection.summaryStem,
    provenanceStem: projection.provenanceStem,
    archetypes: context.archetypes,
    archetypesFrom: context.archetypesFrom,
    draftLevel: projection.draftLevel,
    cues: projection.cues,
    lenses: projection.lenses,
    archetypeFields: projection.archetypeFields,
    ...(projection.archetypeOutputs === undefined
      ? {}
      : projection.archetypeOutputs),
    ...(draft === undefined ? {} : { draft }),
  };
  return {
    kind: "ok",
    message: planMessageFor(context.recordId, projection.plan),
    data,
  };
}

export function chapterPlanFor<const Cli extends string>(
  cli: Cli,
  options: RelationshipPlanCommandOptions,
) {
  const identity: `${Cli}.chapter.plan` = `${cli}.chapter.plan`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["chapter", "plan"],
      summary:
        "Plan the next chapter window for one record without changing the wiki or item store.",
      noteSurface: options.noteSurface,
      plain: chapterPlanPlainLines,
    },
    { ...noInput, options: [wikiOption, recordOption, draftOption] } as const,
    (wikiRoot, parsed) =>
      runChapterPlan(
        cli,
        wikiRoot,
        parsed["--record"],
        parsed["--draft"],
        options,
      ),
  );
}
