import type { BlockAppearance, ObservedAppearance } from "../rules.ts";

const shortMonths = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const monthAlternation = shortMonths.join("|");
const isoDateOnlyPattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const isoDateTimePattern =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const displayDatePattern = new RegExp(
  `^(\\d{1,2}) (${monthAlternation}) (\\d{4})$`,
);
const displayTimePattern = new RegExp(
  `^(\\d{1,2}) (${monthAlternation}) (\\d{1,2}):(\\d{2}) (am|pm)$`,
);
const commandTitleNoteSuffixPattern = new RegExp(
  ` · written (\\d{1,2} (?:${monthAlternation}) \\d{4})$`,
);
const generatedTitleNoteSuffixPattern = new RegExp(
  ` · rebuilt nightly, last (\\d{1,2} (?:${monthAlternation}) \\d{1,2}:\\d{2} (?:am|pm))$`,
);
const commandTitleNotePattern = new RegExp(
  `^written (\\d{1,2}) (${monthAlternation}) (\\d{4})$`,
);
const generatedTitleNotePattern = new RegExp(
  `^rebuilt nightly, last (\\d{1,2}) (${monthAlternation}) (\\d{1,2}):(\\d{2}) (am|pm)$`,
);
const isoDateTimeWithOffsetPattern =
  /\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))/;
const isoDateTimeInlinePattern = /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})\b/;
const isoDateInlinePattern = /\b(\d{4}-\d{2}-\d{2})\b/;

type ParsedDateParts = {
  readonly year: number;
  readonly month: number;
  readonly day: number;
};

type ParsedDateTimeParts = ParsedDateParts & {
  readonly hour24: number;
  readonly minute: number;
};

function shortMonthName(monthNumber: number): string | null {
  if (monthNumber < 1 || monthNumber > 12) return null;
  return shortMonths[monthNumber - 1] ?? null;
}

function monthNumberFromShortName(name: string): number | null {
  const index = shortMonths.findIndex((month) => month === name);
  return index === -1 ? null : index + 1;
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

function isValidCalendarDate(
  year: number,
  month: number,
  day: number,
): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function offsetMinutesFrom(offset: string | undefined): number | null {
  if (offset === undefined || offset === "Z") return 0;
  const sign = offset.startsWith("-") ? -1 : 1;
  const hours = Number.parseInt(offset.slice(1, 3), 10);
  const minutes = Number.parseInt(offset.slice(4, 6), 10);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return sign * (hours * 60 + minutes);
}

function isValidHour12(hour12: number): boolean {
  return hour12 >= 1 && hour12 <= 12;
}

function isValidMinute(minute: number): boolean {
  return minute >= 0 && minute <= 59;
}

function parseCalendarDateGroups(
  matched: RegExpExecArray,
): ParsedDateParts | null {
  const year = Number.parseInt(matched[1] ?? "", 10);
  const month = Number.parseInt(matched[2] ?? "", 10);
  const day = Number.parseInt(matched[3] ?? "", 10);
  if (!isValidCalendarDate(year, month, day)) return null;
  return { year, month, day };
}

function parseIsoDateOnlyParts(trimmed: string): ParsedDateParts | null {
  const matched = isoDateOnlyPattern.exec(trimmed);
  if (matched === null) return null;
  return parseCalendarDateGroups(matched);
}

function parseIsoDateTimeParts(trimmed: string): ParsedDateTimeParts | null {
  const matched = isoDateTimePattern.exec(trimmed);
  if (matched === null) return null;
  const dateParts = parseCalendarDateGroups(matched);
  if (dateParts === null) return null;
  const hour24 = Number.parseInt(matched[4] ?? "", 10);
  const minute = Number.parseInt(matched[5] ?? "", 10);
  const second = matched[6] === undefined ? 0 : Number.parseInt(matched[6], 10);
  const offsetMinutes = offsetMinutesFrom(matched[7]);
  if (
    hour24 < 0 ||
    hour24 > 23 ||
    !isValidMinute(minute) ||
    second < 0 ||
    second > 59 ||
    offsetMinutes === null
  ) {
    return null;
  }
  const utcMs =
    Date.UTC(
      dateParts.year,
      dateParts.month - 1,
      dateParts.day,
      hour24,
      minute,
      second,
    ) -
    offsetMinutes * 60_000;
  const utcDate = new Date(utcMs);
  return {
    year: utcDate.getUTCFullYear(),
    month: utcDate.getUTCMonth() + 1,
    day: utcDate.getUTCDate(),
    hour24: utcDate.getUTCHours(),
    minute: utcDate.getUTCMinutes(),
  };
}

function formatHourMinute12(hour24: number, minute: number): string {
  const period = hour24 >= 12 ? "pm" : "am";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12)}:${padTwo(minute)} ${period}`;
}

export function formatWrittenDate(raw: string): string | null {
  const trimmed = raw.trim();
  const displayMatch = displayDatePattern.exec(trimmed);
  if (displayMatch !== null) {
    const day = Number.parseInt(displayMatch[1] ?? "", 10);
    const monthName = displayMatch[2];
    const yearText = displayMatch[3];
    const monthNumber =
      monthName === undefined ? null : monthNumberFromShortName(monthName);
    const year =
      yearText === undefined ? Number.NaN : Number.parseInt(yearText, 10);
    if (
      monthName === undefined ||
      monthNumber === null ||
      yearText === undefined ||
      !isValidCalendarDate(year, monthNumber, day)
    ) {
      return null;
    }
    return `${String(day)} ${monthName} ${yearText}`;
  }
  const isoParts =
    parseIsoDateOnlyParts(trimmed) ?? parseIsoDateTimeParts(trimmed);
  if (isoParts === null) return null;
  const monthName = shortMonthName(isoParts.month);
  if (monthName === null) return null;
  return `${String(isoParts.day)} ${monthName} ${String(isoParts.year)}`;
}

function parseDisplayRebuiltTime(trimmed: string): string | null {
  const displayMatch = displayTimePattern.exec(trimmed);
  if (displayMatch === null) return null;
  const day = Number.parseInt(displayMatch[1] ?? "", 10);
  const monthName = displayMatch[2];
  const monthNumber =
    monthName === undefined ? null : monthNumberFromShortName(monthName);
  const hour12 = Number.parseInt(displayMatch[3] ?? "", 10);
  const minute = Number.parseInt(displayMatch[4] ?? "", 10);
  const period = displayMatch[5];
  if (
    monthName === undefined ||
    monthNumber === null ||
    !isValidCalendarDate(2024, monthNumber, day) ||
    !isValidHour12(hour12) ||
    !isValidMinute(minute) ||
    period === undefined
  ) {
    return null;
  }
  return `${String(day)} ${monthName} ${String(hour12)}:${padTwo(minute)} ${period}`;
}

function parseIsoRebuiltTime(trimmed: string): string | null {
  const parts = parseIsoDateTimeParts(trimmed);
  if (parts === null) return null;
  const monthName = shortMonthName(parts.month);
  if (monthName === null) return null;
  return `${String(parts.day)} ${monthName} ${formatHourMinute12(parts.hour24, parts.minute)}`;
}

export function formatRebuiltInstant(raw: string): string | null {
  const trimmed = raw.trim();
  return parseDisplayRebuiltTime(trimmed) ?? parseIsoRebuiltTime(trimmed);
}

export function validateObsidianAppearance(
  appearance: BlockAppearance,
): string | null {
  if (appearance.kind === "command") {
    if (formatWrittenDate(appearance.writtenOn) === null) {
      return `Invalid writtenOn "${appearance.writtenOn}": provide an ISO date (YYYY-MM-DD) or display date (<d> <Mon> <yyyy>).`;
    }
  }
  if (appearance.kind === "generated") {
    if (formatRebuiltInstant(appearance.rebuiltAt) === null) {
      return `Invalid rebuiltAt "${appearance.rebuiltAt}": provide an ISO timestamp or display time (<d> <Mon> <h:mm> <am|pm>).`;
    }
  }
  return null;
}

export function parseObsidianCalloutTitle(
  calloutType: string,
  rawTitle: string,
): { readonly headingText: string; readonly titleNote: string | null } {
  if (calloutType === "info") {
    const commandMatch = commandTitleNoteSuffixPattern.exec(rawTitle);
    if (commandMatch !== null && commandMatch[1] !== undefined) {
      return {
        headingText: rawTitle.slice(0, commandMatch.index).trim(),
        titleNote: `written ${commandMatch[1]}`,
      };
    }
    const generatedMatch = generatedTitleNoteSuffixPattern.exec(rawTitle);
    if (generatedMatch !== null && generatedMatch[1] !== undefined) {
      return {
        headingText: rawTitle.slice(0, generatedMatch.index).trim(),
        titleNote: `rebuilt nightly, last ${generatedMatch[1]}`,
      };
    }
  }
  return { headingText: rawTitle.trim(), titleNote: null };
}

export function parseWrittenInstant(writtenAt: string): {
  readonly day: string;
  readonly minute: string;
} {
  const trimmed = writtenAt.trim();
  const dateTime = parseIsoDateTimeParts(trimmed);
  if (dateTime !== null) {
    const day = `${String(dateTime.year)}-${padTwo(dateTime.month)}-${padTwo(dateTime.day)}`;
    return {
      day,
      minute: `${day}T${padTwo(dateTime.hour24)}:${padTwo(dateTime.minute)}`,
    };
  }
  const dateOnly = parseIsoDateOnlyParts(trimmed);
  if (dateOnly !== null) {
    const day = `${String(dateOnly.year)}-${padTwo(dateOnly.month)}-${padTwo(dateOnly.day)}`;
    return { day, minute: day };
  }
  return {
    day: trimmed.slice(0, 10),
    minute: trimmed.slice(0, 16),
  };
}

function parseCommandDisplayDay(titleNote: string): string | null {
  const matched = commandTitleNotePattern.exec(titleNote);
  if (matched === null) return null;
  const day = Number.parseInt(matched[1] ?? "", 10);
  const month = monthNumberFromShortName(matched[2] ?? "");
  const yearText = matched[3];
  const year =
    yearText === undefined ? Number.NaN : Number.parseInt(yearText, 10);
  if (
    month === null ||
    yearText === undefined ||
    !isValidCalendarDate(year, month, day)
  ) {
    return null;
  }
  return `${yearText}-${padTwo(month)}-${padTwo(day)}`;
}

function parseGeneratedDisplayMonthMinute(titleNote: string): string | null {
  const matched = generatedTitleNotePattern.exec(titleNote);
  if (matched === null) return null;
  const day = Number.parseInt(matched[1] ?? "", 10);
  const month = monthNumberFromShortName(matched[2] ?? "");
  const hour12 = Number.parseInt(matched[3] ?? "", 10);
  const minute = Number.parseInt(matched[4] ?? "", 10);
  const period = matched[5];
  if (
    month === null ||
    !isValidCalendarDate(2024, month, day) ||
    !isValidHour12(hour12) ||
    !isValidMinute(minute) ||
    period === undefined
  ) {
    return null;
  }
  const hour24 =
    period === "am"
      ? hour12 === 12
        ? 0
        : hour12
      : hour12 === 12
        ? 12
        : hour12 + 12;
  return `${padTwo(month)}-${padTwo(day)}T${padTwo(hour24)}:${padTwo(minute)}`;
}

function isoTitleNoteMatches(
  callout: "command" | "generated",
  titleNote: string,
  expected: { readonly day: string; readonly minute: string },
): boolean {
  const withOffset = isoDateTimeWithOffsetPattern.exec(titleNote);
  if (withOffset !== null && withOffset[1] !== undefined) {
    const parsed = parseIsoDateTimeParts(withOffset[1]);
    if (parsed === null) return false;
    const utcDay = `${String(parsed.year)}-${padTwo(parsed.month)}-${padTwo(parsed.day)}`;
    return (
      `${utcDay}T${padTwo(parsed.hour24)}:${padTwo(parsed.minute)}` ===
      expected.minute
    );
  }
  const dateTime = isoDateTimeInlinePattern.exec(titleNote);
  if (
    dateTime !== null &&
    dateTime[1] !== undefined &&
    dateTime[2] !== undefined
  ) {
    return `${dateTime[1]}T${dateTime[2]}` === expected.minute;
  }
  if (callout === "generated") return false;
  const dateOnly = isoDateInlinePattern.exec(titleNote);
  if (dateOnly !== null && dateOnly[1] !== undefined) {
    return dateOnly[1] === expected.day;
  }
  return false;
}

export function requiresTitleNoteCheck(
  appearance: ObservedAppearance,
): boolean {
  if (appearance.kind !== "callout") return false;
  return (
    appearance.callout === "command" ||
    appearance.callout === "generated" ||
    appearance.callout === "info"
  );
}

export function isTitleNoteMatch(
  appearance: ObservedAppearance,
  writtenAt: string,
): boolean {
  if (appearance.kind !== "callout" || appearance.titleNote === null) {
    return false;
  }
  const expected = parseWrittenInstant(writtenAt);
  if (appearance.callout === "info") {
    const displayDay = parseCommandDisplayDay(appearance.titleNote);
    if (displayDay !== null) {
      return displayDay === expected.day;
    }
    const displayMonthMinute = parseGeneratedDisplayMonthMinute(
      appearance.titleNote,
    );
    if (displayMonthMinute !== null) {
      return displayMonthMinute === expected.minute.slice(5, 16);
    }
    return false;
  }
  if (appearance.callout === "command" || appearance.callout === "generated") {
    return isoTitleNoteMatches(
      appearance.callout,
      appearance.titleNote,
      expected,
    );
  }
  return false;
}
