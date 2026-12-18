import { z } from "zod";
import { isRealIsoDay } from "../rules.ts";
import { refusalLine } from "../refusal-line.ts";

const timeZoneNameBrand: unique symbol = Symbol("TimeZoneName");
export type TimeZoneName = string & { readonly [timeZoneNameBrand]: true };

const leapDayPattern =
  "(?:[0-9]{2}(?:0[48]|[2468][048]|[13579][26])|(?:[02468][048]|[13579][26])00)-02-29";
const regularDayPattern =
  "[0-9]{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12][0-9]|3[01])|(?:0[469]|11)-(?:0[1-9]|[12][0-9]|30)|02-(?:0[1-9]|1[0-9]|2[0-8]))";
const localDayPattern = new RegExp(
  `^(?:${leapDayPattern}|${regularDayPattern})$`,
);

const localDayShape = z.string().regex(localDayPattern).brand<"LocalDay">();

export type LocalDay = z.infer<typeof localDayShape>;

const ianaSlashTimeZonePattern =
  /^[A-Za-z_][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+$/;
const offsetTimeZonePattern = /^(?:GMT|UTC)[+-]/i;
const formatterCacheLimit = 64;
const searchMarginMilliseconds = 18 * 60 * 60 * 1000;

const localDayFormatters = new Map<string, Intl.DateTimeFormat>();
const instantFormatters = new Map<string, Intl.DateTimeFormat>();

function setCachedFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  timeZone: string,
  formatter: Intl.DateTimeFormat,
): void {
  if (cache.size >= formatterCacheLimit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) {
      cache.delete(oldest);
    }
  }
  cache.set(timeZone, formatter);
}

function localDayFormatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = localDayFormatters.get(timeZone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  setCachedFormatter(localDayFormatters, timeZone, formatter);
  return formatter;
}

function instantFormatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = instantFormatters.get(timeZone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  });
  setCachedFormatter(instantFormatters, timeZone, formatter);
  return formatter;
}

export function isTimeZoneName(value: string): boolean {
  if (value !== "UTC") {
    if (
      !ianaSlashTimeZonePattern.test(value) ||
      offsetTimeZonePattern.test(value)
    ) {
      return false;
    }
  }
  try {
    localDayFormatterFor(value);
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

export function isLocalDay(value: string): boolean {
  return isRealIsoDay(value);
}

const timeZoneNameSchema = z.custom<TimeZoneName>(
  (value) => typeof value === "string" && isTimeZoneName(value),
);

const weeklyLogFileKeySchema = z
  .string()
  .regex(/^\d{4}$/)
  .brand<"WeeklyLogFileKey">();

const logWeekSchema = z
  .string()
  .regex(/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/)
  .brand<"LogWeek">();

export type WeeklyLogFileKey = z.infer<typeof weeklyLogFileKeySchema>;
export type LogWeek = z.infer<typeof logWeekSchema>;

export function parseWeeklyLogFileKey(value: unknown): WeeklyLogFileKey | null {
  const parsed = weeklyLogFileKeySchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseLogWeek(value: unknown): LogWeek | null {
  const parsed = logWeekSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseTimeZoneName(value: string): TimeZoneName | null {
  const parsed = timeZoneNameSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseLocalDay(value: string): LocalDay | null {
  const parsed = localDayShape.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function assertValidTimeZone(timeZone: string): void {
  if (typeof timeZone !== "string" || !isTimeZoneName(timeZone)) {
    throw new Error(
      refusalLine({
        problem: `Invalid time zone "${String(timeZone)}".`,
        repair:
          'pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon").',
      }),
    );
  }
}

function parseInstantMilliseconds(instant: Date | number | string): number {
  const epochMilliseconds =
    instant instanceof Date
      ? instant.getTime()
      : typeof instant === "number"
        ? instant
        : typeof instant === "string"
          ? Date.parse(instant)
          : Number.NaN;
  if (!Number.isFinite(epochMilliseconds)) {
    throw new Error(
      refusalLine({
        problem: `Invalid instant "${String(instant)}".`,
        repair:
          "pass a valid Date, finite epoch milliseconds, or an ISO-8601 instant string.",
      }),
    );
  }
  return epochMilliseconds;
}

function partsMapFor(
  formatter: Intl.DateTimeFormat,
  epochMilliseconds: number,
): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const part of formatter.formatToParts(new Date(epochMilliseconds))) {
    map.set(part.type, part.value);
  }
  return map;
}

function formatLocalDayFromFormatter(
  formatter: Intl.DateTimeFormat,
  epochMilliseconds: number,
): string {
  const parts = partsMapFor(formatter, epochMilliseconds);
  const year = parts.get("year");
  const paddedYear = year === undefined ? "" : year.padStart(4, "0");
  return `${paddedYear}-${parts.get("month") ?? ""}-${parts.get("day") ?? ""}`;
}

export function localDayOf(
  instant: Date | number | string,
  timeZone: string,
): LocalDay {
  assertValidTimeZone(timeZone);
  const epochMilliseconds = parseInstantMilliseconds(instant);
  const day = formatLocalDayFromFormatter(
    localDayFormatterFor(timeZone),
    epochMilliseconds,
  );
  const parsed = localDayShape.safeParse(day);
  if (!parsed.success) {
    throw new Error(
      refusalLine({
        problem: `Formatted local day "${day}" is not a valid ISO day.`,
        repair: "pass a valid instant and time zone to localDayOf.",
      }),
    );
  }
  return parsed.data;
}

export function formatInstantInTimeZone(
  instant: Date | number | string,
  timeZone: string,
): string {
  assertValidTimeZone(timeZone);
  const epochMilliseconds = parseInstantMilliseconds(instant);
  const parts = partsMapFor(instantFormatterFor(timeZone), epochMilliseconds);
  const offsetName = parts.get("timeZoneName") ?? "";
  const suffix =
    timeZone === "UTC"
      ? "Z"
      : offsetName === "GMT" || offsetName === "UTC"
        ? "+00:00"
        : offsetName.replace(/^(?:GMT|UTC)/, "");
  return `${parts.get("year") ?? ""}-${parts.get("month") ?? ""}-${parts.get("day") ?? ""}T${parts.get("hour") ?? ""}:${parts.get("minute") ?? ""}:${parts.get("second") ?? ""}${suffix}`;
}

const millisecondsPerDay = 86_400_000;

type LocalDaySpan = {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
};

type ChapterWindowLength = "monthly" | "quarterly";

function parseLocalDayParts(localDay: string): {
  readonly year: number;
  readonly month: number;
  readonly day: number;
} {
  return {
    year: Number.parseInt(localDay.slice(0, 4), 10),
    month: Number.parseInt(localDay.slice(5, 7), 10),
    day: Number.parseInt(localDay.slice(8, 10), 10),
  };
}

function formatLocalDayParts(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function addLocalDays(localDay: string, deltaDays: number): string {
  const { year, month, day } = parseLocalDayParts(localDay);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatLocalDayParts(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
  );
}

export function daysBetweenLocalDays(
  earlierLocalDay: string,
  laterLocalDay: string,
): number {
  const start = parseLocalDayParts(earlierLocalDay);
  const end = parseLocalDayParts(laterLocalDay);
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endMs - startMs) / millisecondsPerDay);
}

function lastLocalDayInMonth(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return formatLocalDayParts(year, month, lastDay);
}

function chapterWindowSpan(
  startYear: number,
  startMonth: number,
  chapterLength: ChapterWindowLength,
): LocalDaySpan {
  const spanMonths = chapterLength === "monthly" ? 1 : 3;
  const endMonth = startMonth + spanMonths - 1;
  return {
    firstLocalDate: formatLocalDayParts(startYear, startMonth, 1),
    lastLocalDate: lastLocalDayInMonth(startYear, endMonth),
  };
}

export function chapterWindowForKey(
  chapterKey: string,
  chapterLength: ChapterWindowLength,
): LocalDaySpan {
  const year = Number.parseInt(chapterKey.slice(0, 4), 10);
  const startMonth = Number.parseInt(chapterKey.slice(5, 7), 10);
  return chapterWindowSpan(year, startMonth, chapterLength);
}

export function chapterWindowForLocalDay(
  localDay: string,
  chapterLength: ChapterWindowLength,
): LocalDaySpan {
  const { year, month } = parseLocalDayParts(localDay);
  const startMonth =
    chapterLength === "monthly" ? month : Math.floor((month - 1) / 3) * 3 + 1;
  return chapterWindowSpan(year, startMonth, chapterLength);
}

export function lastLocalDayOfWindowAfter(
  previousLastLocalDate: string,
  chapterLength: ChapterWindowLength,
): string {
  const dayAfter = addLocalDays(previousLastLocalDate, 1);
  const currentWindow = chapterWindowForLocalDay(dayAfter, chapterLength);
  if (currentWindow.firstLocalDate === dayAfter) {
    return currentWindow.lastLocalDate;
  }
  const { year, month } = parseLocalDayParts(currentWindow.firstLocalDate);
  const step = chapterLength === "monthly" ? 1 : 3;
  const nextMonth = month + step;
  const nextStart =
    nextMonth > 12
      ? { year: year + 1, month: nextMonth - 12 }
      : { year, month: nextMonth };
  return chapterWindowSpan(nextStart.year, nextStart.month, chapterLength)
    .lastLocalDate;
}

export function firstInstantOfLocalDay(
  localDay: string,
  timeZone: string,
): Date {
  if (typeof localDay !== "string" || !isRealIsoDay(localDay)) {
    throw new Error(
      refusalLine({
        problem: `Invalid local day "${String(localDay)}".`,
        repair: "pass a real calendar date in YYYY-MM-DD format.",
      }),
    );
  }
  assertValidTimeZone(timeZone);
  const formatter = localDayFormatterFor(timeZone);
  const utcMidnight = Date.parse(`${localDay}T00:00:00.000Z`);
  let low = utcMidnight - searchMarginMilliseconds;
  let high = utcMidnight + searchMarginMilliseconds;

  while (low < high) {
    const mid = Math.floor(low + (high - low) / 2);
    const midDay = formatLocalDayFromFormatter(formatter, mid);
    if (midDay < localDay) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return new Date(low);
}

function utcDateOf(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

export function parseIsoWeekOfLocalDay(localDay: LocalDay): {
  readonly fileKey: WeeklyLogFileKey;
  readonly week: LogWeek;
} | null {
  const { year, month, day } = parseLocalDayParts(localDay);
  const utc = utcDateOf(year, month, day);
  const rawDay = utc.getUTCDay();
  const isoWeekday = rawDay === 0 ? 7 : rawDay;
  const thursday = utcDateOf(year, month, day + (4 - isoWeekday));
  const isoWeekYear = thursday.getUTCFullYear();
  if (isoWeekYear < 0 || isoWeekYear > 9999) {
    return null;
  }
  const weekYearStart = utcDateOf(isoWeekYear, 1, 1);
  const dayOfYear =
    Math.floor(
      (thursday.getTime() - weekYearStart.getTime()) / millisecondsPerDay,
    ) + 1;
  const isoWeekNumber = Math.ceil(dayOfYear / 7);
  const rawFileKey = String(isoWeekYear).padStart(4, "0");
  const rawWeek = `${rawFileKey}-W${String(isoWeekNumber).padStart(2, "0")}`;
  const fileKey = weeklyLogFileKeySchema.parse(rawFileKey);
  const week = logWeekSchema.parse(rawWeek);
  return { fileKey, week };
}

export function isoWeekOfLocalDay(localDay: LocalDay): {
  readonly fileKey: WeeklyLogFileKey;
  readonly week: LogWeek;
} {
  const iso = parseIsoWeekOfLocalDay(localDay);
  if (iso === null) {
    throw new Error(
      `Local day "${localDay}" falls outside the representable four-digit ISO week-year range.`,
    );
  }
  return iso;
}
