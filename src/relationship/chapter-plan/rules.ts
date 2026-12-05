import type {
  ChapterWindowSpan,
  ParsedProvenanceWindow,
} from "../section/provenance/fields/rules.ts";
import type {
  ParsedChapterBlock,
  ParsedRelationshipSection,
} from "../section/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";

const lookbackDays = 183;
const millisecondsPerDay = 86_400_000;

type ChapterLengthSetting = NonNullable<RelationshipSettings["chapterLength"]>;

export type ChapterPlanWindow = {
  readonly window: ParsedProvenanceWindow;
  readonly chapterKey: string;
  readonly due: boolean;
  readonly dueOn: string;
  readonly chapterLength: ChapterLengthSetting;
  readonly skippedSpan: ChapterWindowSpan | null;
};

type CalendarDateParts = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
};

function parseCalendarDate(isoDay: string): CalendarDateParts {
  const year = Number.parseInt(isoDay.slice(0, 4), 10);
  const month = Number.parseInt(isoDay.slice(5, 7), 10);
  const day = Number.parseInt(isoDay.slice(8, 10), 10);
  return { year, month, day };
}

function formatCalendarDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addCalendarDays(isoDay: string, deltaDays: number): string {
  const { year, month, day } = parseCalendarDate(isoDay);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatCalendarDate(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

function daysBetween(earlierIsoDay: string, laterIsoDay: string): number {
  const start = parseCalendarDate(earlierIsoDay);
  const end = parseCalendarDate(laterIsoDay);
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endMs - startMs) / millisecondsPerDay);
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function calendarWindowSpan(
  startYear: number,
  startMonth: number,
  chapterLength: ChapterLengthSetting,
): ChapterWindowSpan {
  const spanMonths = chapterLength === "monthly" ? 1 : 3;
  const endMonth = startMonth + spanMonths - 1;
  return {
    firstLocalDate: formatCalendarDate(startYear, startMonth, 1),
    lastLocalDate: formatCalendarDate(
      startYear,
      endMonth,
      lastDayOfMonth(startYear, endMonth),
    ),
  };
}

function calendarWindowContaining(
  isoDay: string,
  chapterLength: ChapterLengthSetting,
): ChapterWindowSpan {
  const { year, month } = parseCalendarDate(isoDay);
  const startMonth =
    chapterLength === "monthly" ? month : Math.floor((month - 1) / 3) * 3 + 1;
  return calendarWindowSpan(year, startMonth, chapterLength);
}

function nextWindowStart(
  year: number,
  month: number,
  chapterLength: ChapterLengthSetting,
): { readonly year: number; readonly month: number } {
  const step = chapterLength === "monthly" ? 1 : 3;
  const nextMonth = month + step;
  return nextMonth > 12
    ? { year: year + 1, month: nextMonth - 12 }
    : { year, month: nextMonth };
}

function firstCalendarWindowAfter(
  previousLastLocalDate: string,
  chapterLength: ChapterLengthSetting,
): ChapterWindowSpan {
  const dayAfter = addCalendarDays(previousLastLocalDate, 1);
  const containing = calendarWindowContaining(dayAfter, chapterLength);
  if (containing.firstLocalDate === dayAfter) {
    return containing;
  }
  const { year, month } = parseCalendarDate(containing.firstLocalDate);
  const next = nextWindowStart(year, month, chapterLength);
  return calendarWindowSpan(next.year, next.month, chapterLength);
}

function earliestWindowWithinLookback(
  today: string,
  chapterLength: ChapterLengthSetting,
): ChapterWindowSpan {
  const earliestAllowedEnd = addCalendarDays(today, -lookbackDays);
  return calendarWindowContaining(earliestAllowedEnd, chapterLength);
}

type LatestApprovedChapter = {
  readonly window: ChapterWindowSpan;
  readonly readThrough: number | null;
};

function approvedChapterOf(
  block: ParsedChapterBlock,
): LatestApprovedChapter | null {
  if (block.isDraft) return null;
  if (block.entry !== null) {
    if (block.provenance?.approved !== true) return null;
    const provenanceWindow = block.provenance.window;
    return provenanceWindow === null
      ? null
      : {
          window: {
            firstLocalDate: provenanceWindow.firstLocalDate,
            lastLocalDate: provenanceWindow.lastLocalDate,
          },
          readThrough: block.provenance.readThrough,
        };
  }
  if (block.summaryLine !== null && block.summaryLine.ok) {
    return {
      window: {
        firstLocalDate: block.summaryLine.firstLocalDate,
        lastLocalDate: block.summaryLine.lastLocalDate,
      },
      readThrough: null,
    };
  }
  return null;
}

export function lastApprovedChapter(
  parsed: ParsedRelationshipSection,
): LatestApprovedChapter | null {
  let latest: LatestApprovedChapter | null = null;
  for (const block of parsed.blocks) {
    if (block.kind !== "chapter") continue;
    const candidate = approvedChapterOf(block);
    if (candidate === null) continue;
    if (
      latest === null ||
      candidate.window.lastLocalDate > latest.window.lastLocalDate ||
      (candidate.window.lastLocalDate === latest.window.lastLocalDate &&
        candidate.window.firstLocalDate > latest.window.firstLocalDate)
    ) {
      latest = candidate;
    }
  }
  return latest;
}

export function planChapterWindow(input: {
  readonly today: string;
  readonly timeZone: string;
  readonly chapterLength: ChapterLengthSetting;
  readonly latestApprovedWindow: ChapterWindowSpan | null;
}): ChapterPlanWindow {
  const { today, timeZone, chapterLength, latestApprovedWindow } = input;
  let chapterWindow: ChapterWindowSpan;
  let skippedSpan: ChapterWindowSpan | null = null;

  if (latestApprovedWindow === null) {
    chapterWindow = earliestWindowWithinLookback(today, chapterLength);
  } else {
    const candidate = firstCalendarWindowAfter(
      latestApprovedWindow.lastLocalDate,
      chapterLength,
    );
    if (daysBetween(candidate.lastLocalDate, today) > lookbackDays) {
      chapterWindow = earliestWindowWithinLookback(today, chapterLength);
      skippedSpan = {
        firstLocalDate: addCalendarDays(latestApprovedWindow.lastLocalDate, 1),
        lastLocalDate: addCalendarDays(chapterWindow.firstLocalDate, -1),
      };
    } else {
      chapterWindow = candidate;
    }
  }

  const due = chapterWindow.lastLocalDate < today;
  const dueOn = addCalendarDays(chapterWindow.lastLocalDate, 1);
  const effectiveLastLocalDate = due
    ? chapterWindow.lastLocalDate
    : today < chapterWindow.firstLocalDate
      ? chapterWindow.firstLocalDate
      : today;

  return {
    window: {
      firstLocalDate: chapterWindow.firstLocalDate,
      lastLocalDate: effectiveLastLocalDate,
      timeZone,
    },
    chapterKey: chapterWindow.firstLocalDate.slice(0, 7),
    due,
    dueOn,
    chapterLength,
    skippedSpan,
  };
}

function readRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

function readStringField(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

export function chapterPlanPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = readRecord(envelope.result.data);
  if (data === null) return [];
  const window = readRecord(data["window"]);
  if (window === null) return [];
  const firstLocalDate = readStringField(window, "firstLocalDate");
  const lastLocalDate = readStringField(window, "lastLocalDate");
  const timeZone = readStringField(window, "timeZone");
  const chapterKey = readStringField(data, "chapterKey");
  const chapterLength = readStringField(data, "chapterLength");
  const cutoff = readStringField(data, "cutoff");
  const dueOn = readStringField(data, "dueOn");
  const due = typeof data["due"] === "boolean" ? data["due"] : null;
  if (
    firstLocalDate === null ||
    lastLocalDate === null ||
    timeZone === null ||
    chapterKey === null ||
    chapterLength === null ||
    cutoff === null ||
    dueOn === null ||
    due === null
  ) {
    return [];
  }
  const lines = [
    `Window: ${firstLocalDate} to ${lastLocalDate} (${timeZone}) [${chapterKey}, ${chapterLength}]`,
    `Cutoff: ${cutoff}`,
    due ? "Status: due" : `Status: not due (closes ${dueOn})`,
  ];
  const skipped = readRecord(data["skippedSpan"]);
  if (skipped !== null) {
    const skippedFirst = readStringField(skipped, "firstLocalDate");
    const skippedLast = readStringField(skipped, "lastLocalDate");
    if (skippedFirst !== null && skippedLast !== null) {
      lines.push(`Skipped span: ${skippedFirst} to ${skippedLast}`);
    }
  }
  return lines;
}
