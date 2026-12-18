import type { PrivacyLevel, SectionRead } from "../note-surface/rules.ts";
import type {
  ProposedReopenLine,
  ReopenReason,
} from "../shared/item-store/reopen-requests/rules.ts";
import { parseChapterKey } from "../shared/item-store/rules.ts";
import type { StoreRefusalAnswer } from "../shared/item-store/store-refusals.ts";
import {
  type LocalDay,
  formatInstantInTimeZone,
} from "../shared/local-day/rules.ts";
import {
  type MatchedSectionEntries,
  sealOfBlock,
} from "../shared/section-seals.ts";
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
import {
  type ChapterPlanMode,
  type ChapterPlanRevisionContext,
  resolveChapterPlanRevision,
} from "./chapter-plan/revision/rules.ts";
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
import type { ReconfirmationItem } from "./revisions/reconfirmation/rules.ts";
import type { ProvenanceCoverageGap } from "./section/provenance/rules.ts";
import type { VolumeStem } from "./volume/plan/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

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

const reviseOption = stringOption(
  "--revise",
  "Chapter key (yyyy-mm) of one approved chapter with an open reopen request to plan or audit a revision for.",
  false,
);

type ChapterPlanCommandOptions = RelationshipPlanCommandOptions & {
  readonly matchedEntriesOf: (
    section: SectionRead,
  ) => MatchedSectionEntries | null;
};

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
    readonly reconfirm: readonly ReconfirmationItem[];
    readonly sharedKinds: readonly SharedKindEntry[];
    readonly readThrough: number;
    readonly evidenceBasis: string;
    readonly summaryStem: string;
    readonly provenanceStem: string;
    readonly summaryRevisionTail?: string;
    readonly provenanceRevisionTail?: string;
    readonly revisionReason?: ReopenReason;
    readonly originalApprovedDate?: LocalDay;
    readonly proposedLines?: readonly ProposedReopenLine[];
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

function planMessageFor(input: {
  readonly recordId: string;
  readonly plan: ChapterPlanWindow;
  readonly revision: ChapterPlanRevisionContext;
}): string {
  const span = `${input.plan.window.firstLocalDate} to ${input.plan.window.lastLocalDate}`;
  switch (input.revision.kind) {
    case "revise":
      return `Chapter revision plan for ${input.recordId}: ${input.plan.chapterKey} (${span}).`;
    case "next-chapter": {
      const status = input.plan.due
        ? "due"
        : `not due; due on ${input.plan.dueOn}`;
      return `Chapter plan for ${input.recordId}: ${input.plan.chapterKey} (${span}, ${status}).`;
    }
    default: {
      const unhandled: never = input.revision;
      return unhandled;
    }
  }
}

function parsePlanMode(
  rawRevise: string | undefined,
):
  | { readonly ok: true; readonly mode: ChapterPlanMode }
  | { readonly ok: false; readonly message: string } {
  if (rawRevise === undefined) {
    return { ok: true, mode: { kind: "next-chapter" } };
  }
  const chapterKey = parseChapterKey(rawRevise.trim());
  if (chapterKey === null) {
    return {
      ok: false,
      message: refusalLine({
        problem: "Chapter revision key must be a yyyy-mm chapter key.",
        repair: "pass --revise <yyyy-mm> and run chapter plan again.",
      }),
    };
  }
  return { ok: true, mode: { kind: "revise", chapterKey } };
}

function wireRevisionFieldsOf(revision: ChapterPlanRevisionContext): {
  readonly summaryRevisionTail?: string;
  readonly provenanceRevisionTail?: string;
  readonly revisionReason?: ReopenReason;
  readonly originalApprovedDate?: LocalDay;
  readonly proposedLines?: readonly ProposedReopenLine[];
} {
  switch (revision.kind) {
    case "next-chapter":
      return {};
    case "revise":
      return {
        summaryRevisionTail: revision.summaryRevisionTail,
        provenanceRevisionTail: revision.provenanceRevisionTail,
        revisionReason: revision.revisionReason,
        originalApprovedDate: revision.originalApprovedDate,
        ...(revision.proposedLines.length > 0
          ? { proposedLines: revision.proposedLines }
          : {}),
      };
    default: {
      const unhandled: never = revision;
      return unhandled;
    }
  }
}

async function runChapterPlan(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly rawDraftPath: string | undefined;
  readonly rawReviseKey: string | undefined;
  readonly options: ChapterPlanCommandOptions;
}): Promise<ChapterPlanAnswer> {
  const modeOutcome = parsePlanMode(input.rawReviseKey);
  if (!modeOutcome.ok) {
    return { kind: "refused", message: modeOutcome.message };
  }
  const prepared = await preparePlanCommandContext({
    cli: input.cli,
    wikiRoot: input.wikiRoot,
    rawRecordId: input.rawRecordId,
    draftMode:
      input.rawDraftPath === undefined
        ? { kind: "plan-only" }
        : { kind: "audit-draft", draftPath: input.rawDraftPath },
    environment: input.options.environment,
    sources: input.options.sources,
    families: input.options.families,
    relationship: input.options.relationship,
    calendar: input.options.calendar,
    sectionAccessFor: input.options.sectionAccessFor,
    readSection: input.options.readSection,
  });
  if (prepared.kind !== "ok") return prepared;
  const { context } = prepared;
  const revisionOutcome = resolveChapterPlanRevision({
    mode: modeOutcome.mode,
    recordId: context.recordId,
    section: context.section,
    matched: input.options.matchedEntriesOf(context.section),
    reopenRequests: context.reopenRequests,
    today: context.today,
    sealOf: sealOfBlock,
  });
  if (!revisionOutcome.ok) {
    return { kind: "refused", message: revisionOutcome.message };
  }
  const projection = buildChapterPlan({
    wikiRoot: input.wikiRoot,
    context,
    relationship: input.options.relationship,
    sources: input.options.sources,
    revision: revisionOutcome.revision,
    planOverride: revisionOutcome.planOverride,
  });
  const sharedKinds = await sharedKindsForPlan({
    context,
    projection,
    relationship: input.options.relationship,
    readSection: input.options.readSection,
  });
  const draft =
    context.draftText === undefined
      ? undefined
      : await auditDraftForPlan({
          wikiRoot: input.wikiRoot,
          draftText: context.draftText,
          section: context.section,
          familyTable: context.familyTable,
          effectiveFamily: context.effectiveFamily,
          projection,
          weeklyLog: context.weeklyLog,
          reopenRequests: context.reopenRequests,
          relationship: input.options.relationship,
          briefHeading: context.briefHeading,
          sources: input.options.sources,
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
    reconfirm: projection.reconfirm,
    sharedKinds,
    readThrough: context.store.readThrough,
    evidenceBasis: projection.evidenceBasis,
    summaryStem: projection.summaryStem,
    provenanceStem: projection.provenanceStem,
    ...wireRevisionFieldsOf(projection.revision),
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
    message: planMessageFor({
      recordId: context.recordId,
      plan: projection.plan,
      revision: projection.revision,
    }),
    data,
  };
}

export function chapterPlanFor<const Cli extends string>(
  cli: Cli,
  options: ChapterPlanCommandOptions,
) {
  const identity: `${Cli}.chapter.plan` = `${cli}.chapter.plan`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["chapter", "plan"],
      summary:
        "Plan the next chapter window or a reopened chapter revision for one record without changing the wiki or item store.",
      group: "Relationships",
      noteSurface: options.noteSurface,
      plain: chapterPlanPlainLines,
    },
    {
      ...noInput,
      options: [wikiOption, recordOption, draftOption, reviseOption],
    } as const,
    (wikiRoot, parsed) =>
      runChapterPlan({
        cli,
        wikiRoot,
        rawRecordId: parsed["--record"],
        rawDraftPath: parsed["--draft"],
        rawReviseKey: parsed["--revise"],
        options,
      }),
  );
}
