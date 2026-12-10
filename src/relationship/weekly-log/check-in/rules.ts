import { withoutContactValues } from "../../../contact-values/rules.ts";
import type { IngestionDeclarations } from "../../../ingestion/rules.ts";
import {
  type PrivacyLevel,
  type RecordId,
  privacyLevelExceeds,
} from "../../../note-surface/rules.ts";
import {
  type LocalDay,
  type LogWeek,
  addLocalDays,
  localDayOf,
  parseIsoWeekOfLocalDay,
  parseLocalDay,
} from "../../../shared/local-day/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import type { StoredChapterPlanItem } from "../../chapter-plan/evidence-mix/rules.ts";
import { projectLogRowsByPrivacy } from "../../privacy/rules.ts";
import {
  type DueNextTimeNote,
  type PendingSuggestion,
  dueNextTimeNotes,
  openRowsFor,
  pendingSuggestionsFor,
  suggestionStatesFor,
} from "../open-rows/rules.ts";
import {
  type LogKind,
  type LogRowId,
  type WeeklyLogRow,
  logRowNumberOf,
} from "../rules.ts";

export const checkInQuestions = [
  "What stood out from your time together this week?",
  "Is there anything to follow up on or raise next time?",
  "Is there anything to go gently on for now?",
] as const;

type CheckInReflection =
  | {
      readonly localDay: LocalDay;
      readonly source: string;
      readonly kind: string;
      readonly locator: string;
      readonly withheld: true;
    }
  | {
      readonly localDay: LocalDay;
      readonly source: string;
      readonly kind: string;
      readonly locator: string;
      readonly withheld?: false;
      readonly text?: string;
    };

type CheckInWeekRow = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly kind: LogKind["name"];
  readonly what: string;
};

type CheckInRecordEntryBase = {
  readonly record: RecordId;
  readonly title: string;
  readonly contactCount: number;
  readonly rows: readonly CheckInWeekRow[];
  readonly pendingSuggestions: readonly PendingSuggestion[];
  readonly dueNotes: readonly DueNextTimeNote[];
};

type CheckInRecordEntry =
  | (CheckInRecordEntryBase & {
      readonly asked: true;
      readonly questions: typeof checkInQuestions;
      readonly captured: readonly [];
    })
  | (CheckInRecordEntryBase & {
      readonly asked: false;
      readonly questions: readonly [];
      readonly captured: readonly [CheckInReflection, ...CheckInReflection[]];
    });

export type WeeklyCheckIn = {
  readonly week: LogWeek;
  readonly weekStart: LocalDay;
  readonly weekEnd: LocalDay;
  readonly seen: readonly CheckInRecordEntry[];
  readonly checkInDone: boolean;
};

export type CheckInSeenRecord = {
  readonly record: RecordId;
  readonly contactCount: number;
};

export type PreparedCheckInRecord = {
  readonly record: RecordId;
  readonly title: string;
  readonly noteLevel: PrivacyLevel;
  readonly contactCount: number;
};

export function isoWeekLocalDaySpan(week: LogWeek): {
  readonly weekStart: LocalDay;
  readonly weekEnd: LocalDay;
} | null {
  const year = Number.parseInt(week.slice(0, 4), 10);
  const weekNumber = Number.parseInt(week.slice(6, 8), 10);
  const jan4Text = `${String(year).padStart(4, "0")}-01-04`;
  const jan4Utc = new Date(Date.UTC(year, 0, 4));
  const rawDay = jan4Utc.getUTCDay();
  const isoWeekday = rawDay === 0 ? 7 : rawDay;
  const mondayW01 = addLocalDays(jan4Text, -(isoWeekday - 1));
  const weekStart = parseLocalDay(
    addLocalDays(mondayW01, (weekNumber - 1) * 7),
  );
  if (weekStart === null) return null;
  const verified = parseIsoWeekOfLocalDay(weekStart);
  if (verified === null || verified.week !== week) return null;
  const weekEnd = parseLocalDay(addLocalDays(weekStart, 6));
  if (weekEnd === null) return null;
  return { weekStart, weekEnd };
}

function dayInRange(
  day: LocalDay,
  weekStart: LocalDay,
  weekEnd: LocalDay,
): boolean {
  return day >= weekStart && day <= weekEnd;
}

export function activeRecordIdsForWeek(input: {
  readonly eligibleItems: readonly StoredChapterPlanItem[];
  readonly rows: readonly WeeklyLogRow[];
  readonly reflectionSource: string;
  readonly weekStart: LocalDay;
  readonly weekEnd: LocalDay;
  readonly timeZone: string;
}): readonly RecordId[] {
  const active = new Set<RecordId>();
  for (const item of input.eligibleItems) {
    if (item.source === input.reflectionSource) continue;
    const eventDay = localDayOf(item.occurredMilliseconds, input.timeZone);
    if (!dayInRange(eventDay, input.weekStart, input.weekEnd)) continue;
    active.add(item.record);
  }
  for (const row of input.rows) {
    if (!dayInRange(row.date, input.weekStart, input.weekEnd)) continue;
    active.add(row.record);
  }
  return [...active].toSorted(textOrder);
}

export function seenRecordsForWeek(input: {
  readonly filedRecordIds: ReadonlySet<RecordId>;
  readonly eligibleItems: readonly StoredChapterPlanItem[];
  readonly rows: readonly WeeklyLogRow[];
  readonly reflectionSource: string;
  readonly weekStart: LocalDay;
  readonly weekEnd: LocalDay;
  readonly timeZone: string;
}): readonly CheckInSeenRecord[] {
  const contactCounts = new Map<RecordId, number>();
  const seenRecords = new Set<RecordId>();
  for (const item of input.eligibleItems) {
    if (item.source === input.reflectionSource) continue;
    if (!input.filedRecordIds.has(item.record)) continue;
    const eventDay = localDayOf(item.occurredMilliseconds, input.timeZone);
    if (!dayInRange(eventDay, input.weekStart, input.weekEnd)) continue;
    seenRecords.add(item.record);
    contactCounts.set(item.record, (contactCounts.get(item.record) ?? 0) + 1);
  }
  for (const row of input.rows) {
    if (!input.filedRecordIds.has(row.record)) continue;
    if (!dayInRange(row.date, input.weekStart, input.weekEnd)) continue;
    seenRecords.add(row.record);
  }
  return [...seenRecords]
    .map((record) => ({
      record,
      contactCount: contactCounts.get(record) ?? 0,
    }))
    .toSorted(
      (left, right) =>
        right.contactCount - left.contactCount ||
        textOrder(left.record, right.record),
    );
}

function reflectionMatchesWeek(input: {
  readonly eventDay: LocalDay;
  readonly refersTo: { readonly from: string; readonly through: string } | null;
  readonly weekStart: LocalDay;
  readonly weekEnd: LocalDay;
}): boolean {
  if (dayInRange(input.eventDay, input.weekStart, input.weekEnd)) {
    return true;
  }
  if (input.refersTo === null) return false;
  return (
    input.refersTo.from <= input.weekEnd &&
    input.refersTo.through >= input.weekStart
  );
}

function withheldOwnerNoteLocators(input: {
  readonly recordRows: readonly WeeklyLogRow[];
  readonly withheldIds: ReadonlySet<LogRowId>;
}): ReadonlySet<string> {
  const locators = new Set<string>();
  for (const row of input.recordRows) {
    if (row.kind.kind !== "core" || row.kind.name !== "owner-note") continue;
    if (!input.withheldIds.has(row.id)) continue;
    for (const entry of row.evidence) {
      if (entry.kind === "locator") locators.add(entry.raw);
    }
  }
  return locators;
}

function isReflectionWithheld(input: {
  readonly item: StoredChapterPlanItem;
  readonly kinds: IngestionDeclarations["kinds"];
  readonly noteLevel: PrivacyLevel;
  readonly withheldOwnerNoteLocators: ReadonlySet<string>;
}): boolean {
  if (input.withheldOwnerNoteLocators.has(input.item.locator)) return true;
  const kindDeclaration = Object.hasOwn(input.kinds, input.item.kind)
    ? input.kinds[input.item.kind]
    : undefined;
  if (kindDeclaration === undefined) return true;
  return (
    kindDeclaration.holds === "strictest" &&
    privacyLevelExceeds("strictest", input.noteLevel)
  );
}

function reflectionEntryFor(input: {
  readonly item: StoredChapterPlanItem;
  readonly eventDay: LocalDay;
  readonly kinds: IngestionDeclarations["kinds"];
  readonly noteLevel: PrivacyLevel;
  readonly withheldOwnerNoteLocators: ReadonlySet<string>;
}): CheckInReflection {
  const { item, eventDay } = input;
  if (isReflectionWithheld(input)) {
    return {
      localDay: eventDay,
      source: item.source,
      kind: item.kind,
      locator: item.locator,
      withheld: true,
    };
  }
  return {
    localDay: eventDay,
    source: item.source,
    kind: item.kind,
    locator: item.locator,
    ...(item.text !== null ? { text: item.text } : {}),
  };
}

function capturedReflectionsForRecord(input: {
  readonly recordId: RecordId;
  readonly noteLevel: PrivacyLevel;
  readonly withheldOwnerNoteLocators: ReadonlySet<string>;
  readonly eligibleItems: readonly StoredChapterPlanItem[];
  readonly kinds: IngestionDeclarations["kinds"];
  readonly reflectionSource: string;
  readonly weekStart: LocalDay;
  readonly weekEnd: LocalDay;
  readonly timeZone: string;
}): readonly CheckInReflection[] {
  const matched: {
    readonly localDay: LocalDay;
    readonly occurredMilliseconds: number;
    readonly locator: string;
    readonly entry: CheckInReflection;
  }[] = [];
  for (const item of input.eligibleItems) {
    if (item.record !== input.recordId) continue;
    if (item.source !== input.reflectionSource) continue;
    const eventDay = localDayOf(item.occurredMilliseconds, input.timeZone);
    if (
      !reflectionMatchesWeek({
        eventDay,
        refersTo: item.refersTo,
        weekStart: input.weekStart,
        weekEnd: input.weekEnd,
      })
    ) {
      continue;
    }
    matched.push({
      localDay: eventDay,
      occurredMilliseconds: item.occurredMilliseconds,
      locator: item.locator,
      entry: reflectionEntryFor({
        item,
        eventDay,
        kinds: input.kinds,
        noteLevel: input.noteLevel,
        withheldOwnerNoteLocators: input.withheldOwnerNoteLocators,
      }),
    });
  }
  return matched
    .toSorted(
      (left, right) =>
        textOrder(left.localDay, right.localDay) ||
        left.occurredMilliseconds - right.occurredMilliseconds ||
        textOrder(left.locator, right.locator),
    )
    .map((item) => item.entry);
}

function weekRowsForRecord(input: {
  readonly visibleRows: readonly WeeklyLogRow[];
  readonly weekStart: LocalDay;
  readonly weekEnd: LocalDay;
}): readonly CheckInWeekRow[] {
  return input.visibleRows
    .filter((row) => dayInRange(row.date, input.weekStart, input.weekEnd))
    .toSorted(
      (left, right) => logRowNumberOf(left.id) - logRowNumberOf(right.id),
    )
    .map((row) => ({
      id: row.id,
      date: row.date,
      kind: row.kind.name,
      what: withoutContactValues(row.what, { mode: "note-body" }),
    }));
}

export function buildWeeklyCheckIn(input: {
  readonly week: LogWeek;
  readonly weekStart: LocalDay;
  readonly weekEnd: LocalDay;
  readonly preparedRecords: readonly PreparedCheckInRecord[];
  readonly eligibleItems: readonly StoredChapterPlanItem[];
  readonly rows: readonly WeeklyLogRow[];
  readonly kinds: IngestionDeclarations["kinds"];
  readonly scheduledSources: ReadonlySet<string>;
  readonly reflectionSource: string;
  readonly nowMilliseconds: number;
  readonly timeZone: string;
}): WeeklyCheckIn {
  const seen: CheckInRecordEntry[] = [];
  for (const entry of input.preparedRecords) {
    const recordRows = input.rows.filter((row) => row.record === entry.record);
    const projection = projectLogRowsByPrivacy({
      rows: recordRows,
      noteLevel: entry.noteLevel,
    });
    const openRows = openRowsFor({
      rows: projection.visible,
      allRecordRows: recordRows,
    });
    const dueNotes = dueNextTimeNotes({
      openRows,
      eligibleItems: input.eligibleItems,
      scheduledSources: input.scheduledSources,
      nowMilliseconds: input.nowMilliseconds,
      timeZone: input.timeZone,
    });
    const pendingSuggestions = pendingSuggestionsFor(
      suggestionStatesFor({
        rows: projection.visible,
        allRecordRows: recordRows,
      }),
    );
    const rows = weekRowsForRecord({
      visibleRows: projection.visible,
      weekStart: input.weekStart,
      weekEnd: input.weekEnd,
    });
    const captured = capturedReflectionsForRecord({
      recordId: entry.record,
      noteLevel: entry.noteLevel,
      withheldOwnerNoteLocators: withheldOwnerNoteLocators({
        recordRows,
        withheldIds: projection.withheldIds,
      }),
      eligibleItems: input.eligibleItems,
      kinds: input.kinds,
      reflectionSource: input.reflectionSource,
      weekStart: input.weekStart,
      weekEnd: input.weekEnd,
      timeZone: input.timeZone,
    });
    const base: CheckInRecordEntryBase = {
      record: entry.record,
      title: entry.title,
      contactCount: entry.contactCount,
      rows,
      pendingSuggestions,
      dueNotes,
    };
    const [firstCaptured, ...restCaptured] = captured;
    if (firstCaptured === undefined) {
      seen.push({
        ...base,
        asked: true,
        questions: checkInQuestions,
        captured: [],
      });
    } else {
      seen.push({
        ...base,
        asked: false,
        questions: [],
        captured: [firstCaptured, ...restCaptured],
      });
    }
  }
  return {
    week: input.week,
    weekStart: input.weekStart,
    weekEnd: input.weekEnd,
    seen,
    checkInDone: seen.every((record) => !record.asked),
  };
}
