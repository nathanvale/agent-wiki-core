import type { BlockKey, SectionRead } from "../../../note-surface/rules.ts";
import { scheduledSourcesOf } from "../../../shared/item-store/late-item.ts";
import {
  type LocalDay,
  addLocalDays,
  localDayOf,
  parseLocalDay,
} from "../../../shared/local-day/rules.ts";
import { sealOfBlock } from "../../../shared/section-seals.ts";
import {
  auditDraftForPlan,
  buildChapterPlan,
} from "../../chapter-plan/prepare.ts";
import type { ParsedDraftBlock } from "../../draft-audit/parse/rules.ts";
import type { DraftAuditAnswer } from "../../draft-audit/rules.ts";
import { readBirthdaysForRecord } from "../../generated-blocks/birthdays.ts";
import type { BirthdaysReadOutcome } from "../../generated-blocks/rules.ts";
import type { RelationshipPlanContext } from "../../plan-prepare.ts";
import type { ChapterApplyCommandOptions } from "../prepare.ts";
import {
  type GeneratedBlockStatesInput,
  type GeneratedBlocksApplyPlan,
  planGeneratedBlocksForApply,
} from "./rules.ts";

export function hasBlockingSealFindings(
  section: SectionRead,
  options: ChapterApplyCommandOptions,
  preservedHandEditedKeys: ReadonlySet<BlockKey> | undefined,
): boolean {
  const matched = options.matchedEntriesOf(section);
  if (matched === null) return false;
  return (
    options.sealFindingsFor(
      section.note,
      matched.matched,
      matched.missing,
      preservedHandEditedKeys === undefined
        ? undefined
        : { skipGeneratedBlockKeys: preservedHandEditedKeys },
    ).length > 0
  );
}

export async function auditDraftForApply(input: {
  readonly wikiRoot: string;
  readonly context: RelationshipPlanContext;
  readonly draftText: string;
  readonly options: ChapterApplyCommandOptions;
}): Promise<DraftAuditAnswer> {
  const { wikiRoot, context, draftText, options } = input;
  return auditDraftForPlan({
    wikiRoot,
    draftText,
    section: context.section,
    familyTable: context.familyTable,
    effectiveFamily: context.effectiveFamily,
    projection: buildChapterPlan({
      wikiRoot,
      context,
      relationship: options.relationship,
      sources: options.sources,
    }),
    weeklyLog: context.weeklyLog,
    reopenRequests: context.reopenRequests,
    relationship: options.relationship,
    briefHeading: context.briefHeading,
    sources: options.sources,
  });
}

function localDayPlus(day: LocalDay, offsetDays: number): LocalDay {
  return parseLocalDay(addLocalDays(day, offsetDays)) ?? day;
}

export function generatedBlockStatesInputOf(input: {
  readonly context: RelationshipPlanContext;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly roundedNow: Date;
  readonly options: Pick<
    ChapterApplyCommandOptions,
    "sources" | "formatSectionFindingLine"
  >;
  readonly birthdays: BirthdaysReadOutcome;
}): GeneratedBlockStatesInput {
  const { context, draftBlocks, roundedNow, options, birthdays } = input;
  return {
    recordId: context.recordId,
    briefHeading: context.briefHeading,
    roundedNow,
    timeZone: context.timeZone,
    noteLevel: context.noteLevel,
    weeklyLogRows:
      context.weeklyLog.kind === "valid" ? context.weeklyLog.rows : [],
    storeReadThrough: context.store.readThrough,
    eligibleItems: context.eligibleItems,
    scheduledSources: scheduledSourcesOf(options.sources),
    cues: context.composedArchetype?.cues ?? [],
    draftBlocks,
    section: context.section,
    birthdays,
    sealOf: sealOfBlock,
    formatFindingLine: options.formatSectionFindingLine,
  };
}

export async function generatedBlocksInputFor(input: {
  readonly context: RelationshipPlanContext;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly roundedNow: Date;
  readonly options: ChapterApplyCommandOptions;
}): Promise<GeneratedBlockStatesInput> {
  const from = localDayOf(input.roundedNow, input.context.timeZone);
  const birthdays = await readBirthdaysForRecord({
    birthdays: input.options.relationship.birthdays,
    recordId: input.context.recordId,
    from,
    to: localDayPlus(from, 30),
  });
  return generatedBlockStatesInputOf({ ...input, birthdays });
}

export async function prepareGeneratedBlocksPlan(input: {
  readonly context: RelationshipPlanContext;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly roundedNow: Date;
  readonly options: ChapterApplyCommandOptions;
}): Promise<GeneratedBlocksApplyPlan> {
  return planGeneratedBlocksForApply(await generatedBlocksInputFor(input));
}
