import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { RecordId } from "../../note-surface/rules.ts";
import {
  type LocalDay,
  type LogWeek,
  addLocalDays,
  isoWeekOfLocalDay,
  localDayOf,
  parseLocalDay,
} from "../../shared/local-day/rules.ts";
import { textOrder } from "../../shared/text/rules.ts";
import { generatedBlockStatesInputOf } from "../chapter-apply/generated/prepare.ts";
import {
  buildMinuteOf,
  generatedBlockStatesFor,
} from "../chapter-apply/generated/rules.ts";
import { staleFactsForSection } from "../fact-tables/plan/rules.ts";
import { generatedBlockMatch } from "../generated-blocks/match/rules.ts";
import type { RelationshipPlanContext } from "../plan-prepare.ts";
import { generatedBlockReadStateOf } from "../section/provenance/read-state/rules.ts";
import { standingFactsBlockOf } from "../section/rules.ts";
import {
  buildWeeklyCheckIn,
  isoWeekLocalDaySpan,
  seenRecordsForWeek,
} from "../weekly-log/check-in/rules.ts";
import { weeklyLogPlanOf } from "../weekly-log/plan.ts";
import type { WeeklyLogRow } from "../weekly-log/rules.ts";
import type { NeedsOwner } from "./morning-line/rules.ts";
import type { RecordCount, RhythmRecordLists } from "./rules.ts";
import { noteTitleOf } from "./rules.ts";

type Sources = IngestionDeclarations["sources"];

export function recordTitleOf(context: RelationshipPlanContext): string {
  return noteTitleOf({
    level: context.noteLevel,
    title: context.section.note.context.title,
  });
}

export function briefOutOfDateOf(
  context: RelationshipPlanContext,
  now: Date,
  sources: Sources,
): RhythmRecordLists["outOfDate"][number] | null {
  const { states } = generatedBlockStatesFor(
    generatedBlockStatesInputOf({
      context,
      draftBlocks: [],
      roundedNow: buildMinuteOf(now),
      options: { sources, formatSectionFindingLine: () => "" },
      birthdays: { kind: "ok", rows: [] },
    }),
  );
  const blockOutOfDate = states.flatMap((state) => {
    if (state.kind !== "rebuild" || state.existingBlock === null) return [];
    const entry = context.section.entries.get(state.existingBlock.key);
    const plain = state.existingBlock.plain;
    if (entry === undefined || plain === null) return [];
    return [
      generatedBlockReadStateOf(state.blockKind, entry.fields) === null
        ? false
        : !generatedBlockMatch({
            existing: { plain, fields: entry.fields },
            rebuilt: state.block,
            ignoreBirthdays: true,
          }).equal,
    ];
  });
  if (blockOutOfDate.length === 0) return null;
  return { record: context.recordId, outOfDate: blockOutOfDate.includes(true) };
}

export function chapterToCloseOf(
  context: RelationshipPlanContext,
): RhythmRecordLists["chapters"][number] | null {
  const dueOn = parseLocalDay(context.plan.dueOn);
  if (!context.plan.due || dueOn === null) return null;
  return { record: context.recordId, title: recordTitleOf(context), dueOn };
}

export function ownerCountsOf(input: {
  readonly context: RelationshipPlanContext;
  readonly scheduledSources: ReadonlySet<string>;
}): NeedsOwner {
  const { context } = input;
  const plan = weeklyLogPlanOf(context, input.scheduledSources);
  const standingFacts = standingFactsBlockOf(context.parsedSection);
  return {
    suggestions: plan.pendingSuggestions.length,
    dueNextTimeNotes: plan.dueNotes.length,
    staleFacts: staleFactsForSection({
      standingFacts: standingFacts?.table ?? null,
      blockEntry: standingFacts?.blockEntry ?? null,
      today: context.today,
    }).length,
  };
}

export function needsOwnerOf(
  counts: readonly (NeedsOwner & { readonly record: RecordId })[],
): {
  readonly needsOwner: NeedsOwner;
  readonly pendingSuggestions: readonly RecordCount[];
} {
  const pendingSuggestions = counts
    .filter((entry) => entry.suggestions > 0)
    .map((entry) => ({ record: entry.record, count: entry.suggestions }))
    .toSorted((left, right) => textOrder(left.record, right.record));
  return {
    needsOwner: {
      suggestions: pendingSuggestions.reduce(
        (sum, entry) => sum + entry.count,
        0,
      ),
      dueNextTimeNotes: counts.reduce(
        (sum, entry) => sum + entry.dueNextTimeNotes,
        0,
      ),
      staleFacts: counts.reduce((sum, entry) => sum + entry.staleFacts, 0),
    },
    pendingSuggestions,
  };
}

function weekBefore(week: LogWeek): LogWeek | null {
  const span = isoWeekLocalDaySpan(week);
  if (span === null) return null;
  const day = parseLocalDay(addLocalDays(span.weekStart, -7));
  return day === null ? null : isoWeekOfLocalDay(day).week;
}

function earliestDayOf(input: {
  readonly contexts: readonly RelationshipPlanContext[];
  readonly rows: readonly WeeklyLogRow[];
  readonly timeZone: string;
}): LocalDay | null {
  const days = [
    ...input.rows.map((row) => row.date),
    ...input.contexts.flatMap((context) =>
      context.eligibleItems.map((item) =>
        localDayOf(item.occurredMilliseconds, input.timeZone),
      ),
    ),
  ].toSorted(textOrder);
  return days[0] ?? null;
}

function checkInDoneFor(input: {
  readonly week: LogWeek;
  readonly contexts: readonly RelationshipPlanContext[];
  readonly rows: readonly WeeklyLogRow[];
  readonly scheduledSources: ReadonlySet<string>;
  readonly kinds: IngestionDeclarations["kinds"];
  readonly now: Date;
  readonly timeZone: string;
  readonly reflectionSource: string;
}): boolean {
  const span = isoWeekLocalDaySpan(input.week);
  if (span === null) return true;
  const byRecord = new Map(
    input.contexts.map((context) => [context.recordId, context]),
  );
  const eligibleItems = input.contexts.flatMap(
    (context) => context.eligibleItems,
  );
  const seen = seenRecordsForWeek({
    filedRecordIds: new Set(byRecord.keys()),
    eligibleItems,
    rows: input.rows,
    reflectionSource: input.reflectionSource,
    timeZone: input.timeZone,
    ...span,
  });
  return buildWeeklyCheckIn({
    week: input.week,
    ...span,
    preparedRecords: seen.flatMap((activity) => {
      const context = byRecord.get(activity.record);
      return context === undefined
        ? []
        : [
            {
              record: activity.record,
              title: recordTitleOf(context),
              noteLevel: context.noteLevel,
              contactCount: activity.contactCount,
            },
          ];
    }),
    eligibleItems,
    rows: input.rows,
    kinds: input.kinds,
    scheduledSources: input.scheduledSources,
    reflectionSource: input.reflectionSource,
    nowMilliseconds: input.now.getTime(),
    timeZone: input.timeZone,
  }).checkInDone;
}

export function checkInOf(input: {
  readonly contexts: readonly RelationshipPlanContext[];
  readonly rows: readonly WeeklyLogRow[];
  readonly scheduledSources: ReadonlySet<string>;
  readonly kinds: IngestionDeclarations["kinds"];
  readonly now: Date;
  readonly today: LocalDay;
  readonly timeZone: string;
}): RhythmRecordLists["checkIn"] {
  const lastEnded = weekBefore(isoWeekOfLocalDay(input.today).week);
  const [first] = input.contexts;
  if (lastEnded === null || first === undefined) {
    return {
      week: lastEnded ?? isoWeekOfLocalDay(input.today).week,
      done: true,
    };
  }
  const earliest = earliestDayOf(input);
  const stopAt =
    earliest === null ? lastEnded : isoWeekOfLocalDay(earliest).week;
  const notDone: LogWeek[] = [];
  let week: LogWeek | null = lastEnded;
  while (week !== null && textOrder(week, stopAt) >= 0) {
    const done = checkInDoneFor({
      ...input,
      week,
      reflectionSource: first.reflectionSource,
    });
    if (!done) notDone.push(week);
    week = weekBefore(week);
  }
  const oldest = notDone.at(-1);
  return oldest === undefined
    ? { week: lastEnded, done: true }
    : { week: oldest, done: false };
}
