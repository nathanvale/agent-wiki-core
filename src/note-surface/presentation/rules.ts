import type { ObservedAppearance } from "../rules.ts";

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
const isoDatePrefixPattern = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/;
const isoDateTimePattern =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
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
  /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})\b/;
const isoDateTimeInlinePattern = /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})\b/;
const isoDateInlinePattern = /\b(\d{4}-\d{2}-\d{2})\b/;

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

function formatUtcMinuteDisplay(isoUtc: string): string | null {
  const month = shortMonthName(Number.parseInt(isoUtc.slice(5, 7), 10));
  const day = Number.parseInt(isoUtc.slice(8, 10), 10);
  const hour24 = Number.parseInt(isoUtc.slice(11, 13), 10);
  const minute = isoUtc.slice(14, 16);
  if (
    month === null ||
    Number.isNaN(day) ||
    Number.isNaN(hour24) ||
    minute.length !== 2
  ) {
    return null;
  }
  const period = hour24 >= 12 ? "pm" : "am";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(day)} ${month} ${String(hour12)}:${minute} ${period}`;
}

export function formatWrittenDate(raw: string): string | null {
  const trimmed = raw.trim();
  const displayMatch = displayDatePattern.exec(trimmed);
  if (displayMatch !== null) {
    const day = Number.parseInt(displayMatch[1] ?? "", 10);
    const month = displayMatch[2];
    const year = displayMatch[3];
    if (day < 1 || day > 31 || month === undefined || year === undefined) {
      return null;
    }
    return `${String(day)} ${month} ${year}`;
  }
  const matched = isoDatePrefixPattern.exec(trimmed);
  if (matched === null) return null;
  const year = matched[1];
  const month = shortMonthName(Number.parseInt(matched[2] ?? "", 10));
  const day = Number.parseInt(matched[3] ?? "", 10);
  if (year === undefined || month === null || day < 1 || day > 31) {
    return null;
  }
  return `${String(day)} ${month} ${year}`;
}

function isValidDay(day: number): boolean {
  return day >= 1 && day <= 31;
}

function isValidHour12(hour12: number): boolean {
  return hour12 >= 1 && hour12 <= 12;
}

function isValidMinute(minute: number): boolean {
  return minute >= 0 && minute <= 59;
}

function formatHourMinute12(hour24: number, minute: number): string {
  const period = hour24 >= 12 ? "pm" : "am";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12)}:${padTwo(minute)} ${period}`;
}

function parseDisplayRebuiltTime(trimmed: string): string | null {
  const displayMatch = displayTimePattern.exec(trimmed);
  if (displayMatch === null) return null;
  const day = Number.parseInt(displayMatch[1] ?? "", 10);
  const month = displayMatch[2];
  const hour12 = Number.parseInt(displayMatch[3] ?? "", 10);
  const minute = Number.parseInt(displayMatch[4] ?? "", 10);
  const period = displayMatch[5];
  if (
    !isValidDay(day) ||
    !isValidHour12(hour12) ||
    !isValidMinute(minute) ||
    month === undefined ||
    period === undefined
  ) {
    return null;
  }
  return `${String(day)} ${month} ${String(hour12)}:${padTwo(minute)} ${period}`;
}

function parseIsoRebuiltTime(trimmed: string): string | null {
  const matched = isoDateTimePattern.exec(trimmed);
  if (matched === null) return null;
  if (matched[6] !== undefined) {
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed)
      ? null
      : formatUtcMinuteDisplay(new Date(parsed).toISOString());
  }
  const month = shortMonthName(Number.parseInt(matched[2] ?? "", 10));
  const day = Number.parseInt(matched[3] ?? "", 10);
  const hour24 = Number.parseInt(matched[4] ?? "", 10);
  const minute = Number.parseInt(matched[5] ?? "", 10);
  if (
    month === null ||
    !isValidDay(day) ||
    hour24 < 0 ||
    hour24 > 23 ||
    !isValidMinute(minute)
  ) {
    return null;
  }
  return `${String(day)} ${month} ${formatHourMinute12(hour24, minute)}`;
}

export function formatRebuiltTime(raw: string): string | null {
  const trimmed = raw.trim();
  return parseDisplayRebuiltTime(trimmed) ?? parseIsoRebuiltTime(trimmed);
}

export function unwrapObsidianCalloutTitle(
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

export function writtenTimeParts(writtenAt: string): {
  readonly day: string;
  readonly minute: string;
} {
  const parsed = Date.parse(writtenAt);
  const iso = Number.isNaN(parsed) ? writtenAt : new Date(parsed).toISOString();
  return {
    day: iso.slice(0, 10),
    minute: iso.slice(0, 16),
  };
}

function parseCommandDisplayDay(titleNote: string): string | null {
  const matched = commandTitleNotePattern.exec(titleNote);
  if (matched === null) return null;
  const day = Number.parseInt(matched[1] ?? "", 10);
  const month = monthNumberFromShortName(matched[2] ?? "");
  const year = matched[3];
  if (month === null || day < 1 || day > 31 || year === undefined) return null;
  return `${year}-${padTwo(month)}-${padTwo(day)}`;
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
    day < 1 ||
    day > 31 ||
    hour12 < 1 ||
    hour12 > 12 ||
    minute < 0 ||
    minute > 59 ||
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
  if (withOffset !== null) {
    const parsed = Date.parse(withOffset[0]);
    if (Number.isNaN(parsed)) return false;
    return new Date(parsed).toISOString().slice(0, 16) === expected.minute;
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

export function titleNoteMatchesWrittenAt(
  appearance: ObservedAppearance,
  writtenAt: string,
): boolean {
  if (appearance.kind !== "callout" || appearance.titleNote === null) {
    return false;
  }
  const expected = writtenTimeParts(writtenAt);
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
