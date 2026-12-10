import {
  type PlainBlock,
  type PrivacyLevel,
  type RecordId,
  normalizePlainBlock,
} from "../../note-surface/rules.ts";
import type { ContactSourceName } from "../../shared/generated-blocks/rules.ts";
import {
  type LocalDay,
  type TimeZoneName,
  addLocalDays,
  localDayOf,
} from "../../shared/local-day/rules.ts";
import { textOrder } from "../../shared/text/rules.ts";
import type { ArchetypeCue } from "../archetypes/table/rules.ts";
import { projectLogRowsByPrivacy } from "../privacy/rules.ts";
import { relationshipSectionWords } from "../section/body/rules.ts";
import type { ReadThroughState } from "../section/provenance/read-through/rules.ts";
import { comingUpHeading } from "../shape/coming-up/rules.ts";
import {
  nextTimeDueDate,
  nextTimeDueDatePlaceholder,
  openRowsFor,
} from "../weekly-log/open-rows/rules.ts";
import { type WeeklyLogRow, logRowNumberOf } from "../weekly-log/rules.ts";
import {
  formatBriefText,
  formatComingUpCell,
  formatComingUpTable,
  formatGeneratedBlockFields,
  formatNextLine,
} from "./format/rules.ts";

export type BirthdayEntry = {
  readonly date: LocalDay;
  readonly contactSource: ContactSourceName;
};

export type BirthdaysReadOutcome =
  | { readonly kind: "ok"; readonly rows: readonly BirthdayEntry[] }
  | { readonly kind: "refused"; readonly reason: string };

type GeneratedScheduledItem = {
  readonly source: string;
  readonly record: RecordId;
  readonly kind: string;
  readonly locator: string;
  readonly occurredMilliseconds: number;
};

type GeneratedChapterWindow = {
  readonly key: string;
  readonly firstLocalDate: LocalDay;
  readonly lastLocalDate: LocalDay;
};

type GeneratedBlocksInput = {
  readonly recordId: RecordId;
  readonly briefHeading?: string;
  readonly now: Date;
  readonly timeZone: TimeZoneName;
  readonly noteLevel: PrivacyLevel;
  readonly allRecordRows: readonly WeeklyLogRow[];
  readonly eligibleItems: readonly GeneratedScheduledItem[];
  readonly scheduledSources: ReadonlySet<string>;
  readonly cues: readonly ArchetypeCue[];
  readonly existingChapterKeys: ReadonlySet<string>;
  readonly chapterWindows?: readonly GeneratedChapterWindow[];
  readonly birthdays?: readonly BirthdayEntry[];
  readonly readThrough: ReadThroughState;
};

type RenderedGeneratedBlock = {
  readonly heading: string;
  readonly plain: PlainBlock;
  readonly fields: string;
};

type GeneratedBlocksAnswer = {
  readonly buildMinuteMs: number;
  readonly nextTimeField: string | null;
  readonly brief: RenderedGeneratedBlock;
  readonly comingUp: RenderedGeneratedBlock;
};

type ComingUpRow = {
  readonly date: LocalDay | null;
  readonly kindOrder: 0 | 1 | 2;
  readonly what: string;
  readonly evidenceRaw: string;
};

const maxBriefLines = 5;
const birthdayWindowDays = 30;

function chapterKeyForDate(input: {
  readonly date: LocalDay;
  readonly existingChapterKeys: ReadonlySet<string>;
  readonly chapterWindows?: readonly GeneratedChapterWindow[];
}): string | null {
  if (input.chapterWindows !== undefined) {
    for (const window of input.chapterWindows) {
      if (
        window.firstLocalDate <= input.date &&
        input.date <= window.lastLocalDate &&
        input.existingChapterKeys.has(window.key)
      ) {
        return window.key;
      }
    }
  }
  const monthKey = input.date.slice(0, 7);
  return input.existingChapterKeys.has(monthKey) ? monthKey : null;
}

function rowDueDateOf(input: {
  readonly row: WeeklyLogRow;
  readonly eligibleItems: readonly GeneratedScheduledItem[];
  readonly scheduledSources: ReadonlySet<string>;
  readonly buildMinuteMs: number;
  readonly timeZone: TimeZoneName;
}): LocalDay | null {
  const { row } = input;
  if (row.kind.kind === "core" && row.kind.name === "next-time") {
    const due = nextTimeDueDate({
      row,
      eligibleItems: input.eligibleItems,
      scheduledSources: input.scheduledSources,
      nowMilliseconds: input.buildMinuteMs,
      timeZone: input.timeZone,
    });
    return due === nextTimeDueDatePlaceholder ? null : due;
  }
  switch (row.eventDate.kind) {
    case "none":
      return null;
    case "single":
      return row.eventDate.point.earliest;
    case "span":
      return row.eventDate.from.earliest;
    default: {
      const unhandled: never = row.eventDate;
      return unhandled;
    }
  }
}

function planMatchPriority(row: WeeklyLogRow, day: LocalDay): 0 | 1 | null {
  if (
    row.kind.kind !== "core" ||
    (row.kind.name !== "plan" && row.kind.name !== "booking")
  ) {
    return null;
  }
  switch (row.eventDate.kind) {
    case "none":
      return null;
    case "single":
      if (
        row.eventDate.point.kind === "day" &&
        row.eventDate.point.earliest === day
      ) {
        return 0;
      }
      return row.eventDate.point.earliest <= day &&
        day <= row.eventDate.point.latest
        ? 1
        : null;
    case "span":
      return row.eventDate.from.earliest <= day &&
        day <= row.eventDate.through.latest
        ? 1
        : null;
    default: {
      const unhandled: never = row.eventDate;
      return unhandled;
    }
  }
}

function matchPlanRowForDay(
  openRows: readonly WeeklyLogRow[],
  day: LocalDay,
): WeeklyLogRow | null {
  let best: { readonly row: WeeklyLogRow; readonly priority: 0 | 1 } | null =
    null;
  for (const row of openRows) {
    const priority = planMatchPriority(row, day);
    if (priority === null) continue;
    if (
      best === null ||
      priority < best.priority ||
      (priority === best.priority &&
        logRowNumberOf(row.id) > logRowNumberOf(best.row.id))
    ) {
      best = { row, priority };
    }
  }
  return best?.row ?? null;
}

function pickRowForCue(input: {
  readonly openRows: readonly WeeklyLogRow[];
  readonly kinds: ReadonlySet<string>;
  readonly dueDateByRowId: ReadonlyMap<string, LocalDay | null>;
}): WeeklyLogRow | null {
  const candidates = input.openRows.filter((row) =>
    input.kinds.has(row.kind.name),
  );
  if (candidates.length === 0) return null;
  return (
    candidates.toSorted((left, right) => {
      const leftDue = input.dueDateByRowId.get(left.id) ?? null;
      const rightDue = input.dueDateByRowId.get(right.id) ?? null;
      if (leftDue !== null && rightDue === null) return -1;
      if (leftDue === null && rightDue !== null) return 1;
      if (leftDue !== null && rightDue !== null && leftDue !== rightDue) {
        return textOrder(leftDue, rightDue);
      }
      return logRowNumberOf(right.id) - logRowNumberOf(left.id);
    })[0] ?? null
  );
}

function compareComingUpRows(left: ComingUpRow, right: ComingUpRow): number {
  if (left.date !== null && right.date === null) return -1;
  if (left.date === null && right.date !== null) return 1;
  if (left.date !== null && right.date !== null && left.date !== right.date) {
    return textOrder(left.date, right.date);
  }
  if (left.kindOrder !== right.kindOrder) {
    return left.kindOrder - right.kindOrder;
  }
  const whatOrder = textOrder(left.what, right.what);
  if (whatOrder !== 0) return whatOrder;
  return textOrder(left.evidenceRaw, right.evidenceRaw);
}

function cueQueueFrom(
  cues: readonly ArchetypeCue[],
): readonly { readonly label: string; readonly kinds: ReadonlySet<string> }[] {
  const queue: {
    readonly label: string;
    readonly kinds: ReadonlySet<string>;
  }[] = [];
  const seen = new Set<string>(["Next"]);
  for (const cue of cues) {
    if (seen.has(cue.label) || cue.label === "Open loop") continue;
    seen.add(cue.label);
    queue.push({ label: cue.label, kinds: new Set(cue.kinds) });
  }
  queue.push({ label: "Open loop", kinds: new Set(["commitment"]) });
  return queue;
}

function buildBriefBlock(input: {
  readonly briefHeading: string;
  readonly nextItem: GeneratedScheduledItem | null;
  readonly openRows: readonly WeeklyLogRow[];
  readonly dueDateByRowId: ReadonlyMap<string, LocalDay | null>;
  readonly timeZone: TimeZoneName;
  readonly cues: readonly ArchetypeCue[];
  readonly existingChapterKeys: ReadonlySet<string>;
  readonly chapterWindows?: readonly GeneratedChapterWindow[];
  readonly readThrough: ReadThroughState;
}): {
  readonly nextTimeField: string | null;
  readonly brief: RenderedGeneratedBlock;
} {
  const lines: string[] = [];
  const evidence = new Map<number, readonly string[]>();
  const chapterOption =
    input.chapterWindows === undefined
      ? {}
      : { chapterWindows: input.chapterWindows };
  let nextTimeField: string | null;
  if (input.nextItem === null) {
    const formatted = formatNextLine({
      day: null,
      planWhat: null,
      chapterKey: null,
    });
    lines.push(formatted.line);
    nextTimeField = formatted.nextTimeField;
  } else {
    const nextDay = localDayOf(
      input.nextItem.occurredMilliseconds,
      input.timeZone,
    );
    const planRow = matchPlanRowForDay(input.openRows, nextDay);
    const chapterKey = chapterKeyForDate({
      date: planRow?.date ?? nextDay,
      existingChapterKeys: input.existingChapterKeys,
      ...chapterOption,
    });
    const formatted = formatNextLine({
      day: nextDay,
      planWhat: planRow?.what ?? null,
      chapterKey,
    });
    lines.push(formatted.line);
    nextTimeField = formatted.nextTimeField;
    evidence.set(
      1,
      planRow === null
        ? [input.nextItem.locator]
        : [input.nextItem.locator, `log ${planRow.id}`],
    );
  }
  for (const cue of cueQueueFrom(input.cues)) {
    if (lines.length >= maxBriefLines) break;
    const row = pickRowForCue({
      openRows: input.openRows,
      kinds: cue.kinds,
      dueDateByRowId: input.dueDateByRowId,
    });
    if (row === null) continue;
    const chapterKey = chapterKeyForDate({
      date: row.date,
      existingChapterKeys: input.existingChapterKeys,
      ...chapterOption,
    });
    const linkSuffix =
      chapterKey === null ? "" : ` ([${chapterKey}](#^c-${chapterKey}))`;
    lines.push(`- **${cue.label}:** ${formatBriefText(row.what)}${linkSuffix}`);
    evidence.set(lines.length, [`log ${row.id}`]);
  }
  return {
    nextTimeField,
    brief: {
      heading: input.briefHeading,
      plain: normalizePlainBlock(
        [`### ${input.briefHeading}`, ...lines].join("\n"),
      ),
      fields: formatGeneratedBlockFields({
        evidenceByPosition: evidence,
        readThrough: input.readThrough,
      }),
    },
  };
}

export function buildGeneratedBlocks(
  input: GeneratedBlocksInput,
): GeneratedBlocksAnswer {
  const buildMinuteMs = Math.floor(input.now.getTime() / 60_000) * 60_000;
  const today = localDayOf(buildMinuteMs, input.timeZone);
  const birthdayEnd = addLocalDays(today, birthdayWindowDays);
  const briefHeading =
    input.briefHeading ?? relationshipSectionWords.briefHeading;
  const recordRows = input.allRecordRows.filter(
    (row) => row.record === input.recordId,
  );
  const { visible } = projectLogRowsByPrivacy({
    rows: recordRows,
    noteLevel: input.noteLevel,
  });
  const openRows = openRowsFor({ rows: visible, allRecordRows: recordRows });
  const futureScheduledItems = input.eligibleItems
    .filter(
      (item) =>
        item.record === input.recordId &&
        input.scheduledSources.has(item.source) &&
        item.occurredMilliseconds > buildMinuteMs,
    )
    .toSorted(
      (left, right) =>
        left.occurredMilliseconds - right.occurredMilliseconds ||
        textOrder(left.locator, right.locator),
    );
  const dueDateByRowId = new Map<string, LocalDay | null>(
    openRows.map((row) => [
      row.id,
      rowDueDateOf({
        row,
        eligibleItems: input.eligibleItems,
        scheduledSources: input.scheduledSources,
        buildMinuteMs,
        timeZone: input.timeZone,
      }),
    ]),
  );
  const { nextTimeField, brief } = buildBriefBlock({
    briefHeading,
    nextItem: futureScheduledItems[0] ?? null,
    openRows,
    dueDateByRowId,
    timeZone: input.timeZone,
    cues: input.cues,
    existingChapterKeys: input.existingChapterKeys,
    ...(input.chapterWindows === undefined
      ? {}
      : { chapterWindows: input.chapterWindows }),
    readThrough: input.readThrough,
  });
  const comingUpRows: ComingUpRow[] = [
    ...futureScheduledItems.map(
      (item): ComingUpRow => ({
        date: localDayOf(item.occurredMilliseconds, input.timeZone),
        kindOrder: 0,
        what: formatComingUpCell(item.kind),
        evidenceRaw: item.locator,
      }),
    ),
    ...openRows.map(
      (row): ComingUpRow => ({
        date: dueDateByRowId.get(row.id) ?? null,
        kindOrder: 1,
        what: formatComingUpCell(row.what),
        evidenceRaw: `log ${row.id}`,
      }),
    ),
    ...(input.birthdays ?? [])
      .filter((entry) => entry.date >= today && entry.date <= birthdayEnd)
      .map(
        (entry): ComingUpRow => ({
          date: entry.date,
          kindOrder: 2,
          what: "Birthday",
          evidenceRaw: `contact ${entry.contactSource}`,
        }),
      ),
  ].toSorted(compareComingUpRows);
  const comingUpEvidence = new Map<number, readonly string[]>(
    comingUpRows.map((row, index) => [index + 1, [row.evidenceRaw]]),
  );
  return {
    buildMinuteMs,
    nextTimeField,
    brief,
    comingUp: {
      heading: comingUpHeading,
      plain: normalizePlainBlock(
        formatComingUpTable({ heading: comingUpHeading, rows: comingUpRows }),
      ),
      fields: formatGeneratedBlockFields({
        evidenceByPosition: comingUpEvidence,
        readThrough: input.readThrough,
      }),
    },
  };
}
