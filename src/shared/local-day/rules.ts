import { isRealIsoDay } from "../rules.ts";

const ianaSlashTimeZonePattern =
  /^[A-Za-z_][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+$/;
const offsetTimeZonePattern = /^(?:GMT|UTC)[+-]/i;
const formatterCacheLimit = 64;
const searchMarginMilliseconds = 18 * 60 * 60 * 1000;

const localDayFormatters = new Map<string, Intl.DateTimeFormat>();

function localDayFormatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = localDayFormatters.get(timeZone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  if (localDayFormatters.size >= formatterCacheLimit) {
    const oldest = localDayFormatters.keys().next().value;
    if (oldest !== undefined) {
      localDayFormatters.delete(oldest);
    }
  }
  localDayFormatters.set(timeZone, formatter);
  return formatter;
}

export function isValidTimeZone(timeZone: string): boolean {
  if (timeZone !== "UTC") {
    if (
      !ianaSlashTimeZonePattern.test(timeZone) ||
      offsetTimeZonePattern.test(timeZone)
    ) {
      return false;
    }
  }
  try {
    localDayFormatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

function assertValidTimeZone(timeZone: string): void {
  if (typeof timeZone !== "string" || !isValidTimeZone(timeZone)) {
    throw new Error(
      `Invalid time zone "${String(timeZone)}". Repair: pass "UTC" or an IANA time zone name containing "/" accepted by Intl (such as "Europe/Lisbon").`,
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
      `Invalid instant "${String(instant)}". Repair: pass a valid Date, finite epoch milliseconds, or an ISO-8601 instant string.`,
    );
  }
  return epochMilliseconds;
}

function formatLocalDayFromFormatter(
  formatter: Intl.DateTimeFormat,
  epochMilliseconds: number,
): string {
  const parts = formatter.formatToParts(new Date(epochMilliseconds));
  let year = "";
  let month = "";
  let day = "";
  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
  }
  return `${year}-${month}-${day}`;
}

export function localDayOf(
  instant: Date | number | string,
  timeZone: string,
): string {
  assertValidTimeZone(timeZone);
  const epochMilliseconds = parseInstantMilliseconds(instant);
  return formatLocalDayFromFormatter(
    localDayFormatterFor(timeZone),
    epochMilliseconds,
  );
}

export function firstInstantOfLocalDay(
  localDay: string,
  timeZone: string,
): Date {
  if (typeof localDay !== "string" || !isRealIsoDay(localDay)) {
    throw new Error(
      `Invalid local day "${String(localDay)}". Repair: pass a real calendar date in YYYY-MM-DD format.`,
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
