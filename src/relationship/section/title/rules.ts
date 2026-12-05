import { blockKeyMark } from "../../../note-surface/rules.ts";
import {
  addLocalDays,
  chapterWindowForKey,
  lastLocalDayOfWindowAfter,
} from "../../../shared/local-day/rules.ts";

const chapterKeyPrefixPattern = /^(\d{4})-(\d{2})(?:$|\s)/;
const draftClosingPattern =
  /^draft, closes ([1-9]|[12]\d|3[01]) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/;
const capitalStartPattern = /^\p{Lu}/u;

const monthNamesByKeyMonth: Readonly<Record<string, string>> = {
  "01": "January",
  "02": "February",
  "03": "March",
  "04": "April",
  "05": "May",
  "06": "June",
  "07": "July",
  "08": "August",
  "09": "September",
  "10": "October",
  "11": "November",
  "12": "December",
};

const shortMonthsByKeyMonth: Readonly<Record<string, string>> = {
  "01": "Jan",
  "02": "Feb",
  "03": "Mar",
  "04": "Apr",
  "05": "May",
  "06": "Jun",
  "07": "Jul",
  "08": "Aug",
  "09": "Sep",
  "10": "Oct",
  "11": "Nov",
  "12": "Dec",
};

const quarterNamesByKeyMonth: Readonly<Record<string, string>> = {
  "01": "Q1 Jan to Mar",
  "04": "Q2 Apr to Jun",
  "07": "Q3 Jul to Sep",
  "10": "Q4 Oct to Dec",
};

const maxDaysByShortMonth: Readonly<Record<string, number>> = {
  Jan: 31,
  Feb: 29,
  Mar: 31,
  Apr: 30,
  May: 31,
  Jun: 30,
  Jul: 31,
  Aug: 31,
  Sep: 30,
  Oct: 31,
  Nov: 30,
  Dec: 31,
};

export type ChapterLength = "month" | "quarter";

export type ChapterTitle =
  | {
      readonly kind: "approved";
      readonly key: string;
      readonly chapterLength: ChapterLength;
      readonly windowLabel: string;
      readonly isSpan: boolean;
      readonly valid: true;
    }
  | {
      readonly kind: "draft";
      readonly key: string;
      readonly chapterLength: ChapterLength;
      readonly windowLabel: string;
      readonly isSpan: boolean;
      readonly valid: true;
    }
  | {
      readonly kind: "malformed";
      readonly key: string | null;
      readonly isDraft: boolean;
      readonly reason: string;
    };

export function isChapterHeading(heading: string): boolean {
  return chapterKeyPrefixPattern.test(heading);
}

export function chapterKeyOf(headingOrKey: string): string | null {
  const matched = chapterKeyPrefixPattern.exec(headingOrKey);
  if (matched === null) return null;
  const month = matched[2] ?? "";
  if (monthNamesByKeyMonth[month] === undefined) return null;
  return `${matched[1] ?? ""}-${month}`;
}

export function isValidMomentTitle(text: string): boolean {
  return (
    text.length > 0 &&
    text.trim() === text &&
    capitalStartPattern.test(text) &&
    !text.includes("\u00b7")
  );
}

function isValidDraftClosing(text: string): boolean {
  const matched = draftClosingPattern.exec(text);
  if (matched === null) return false;
  const day = Number.parseInt(matched[1] ?? "0", 10);
  const maxDay = maxDaysByShortMonth[matched[2] ?? ""] ?? 0;
  return day >= 1 && day <= maxDay;
}

function windowLabelShape(
  windowLabel: string,
  key: string,
  month: string,
): { readonly chapterLength: ChapterLength; readonly isSpan: boolean } | null {
  const expectedMonth = monthNamesByKeyMonth[month];
  const startShort = shortMonthsByKeyMonth[month];
  if (expectedMonth === undefined || startShort === undefined) return null;
  if (windowLabel === `${key} ${expectedMonth}`) {
    return { chapterLength: "month", isSpan: false };
  }
  const expectedQuarter = quarterNamesByKeyMonth[month];
  if (
    expectedQuarter !== undefined &&
    windowLabel === `${key} ${expectedQuarter}`
  ) {
    return { chapterLength: "quarter", isSpan: false };
  }
  const monthNumber = Number.parseInt(month, 10);
  const nextMonthKey = String((monthNumber % 12) + 1).padStart(2, "0");
  const nextMonthShort = shortMonthsByKeyMonth[nextMonthKey];
  if (
    nextMonthShort !== undefined &&
    windowLabel === `${key} ${startShort} to ${nextMonthShort}`
  ) {
    return { chapterLength: "month", isSpan: true };
  }
  const quarterStart = Math.floor((monthNumber - 1) / 3) * 3 + 1;
  const nextQuarterEndKey = String(((quarterStart + 4) % 12) + 1).padStart(
    2,
    "0",
  );
  const nextQuarterEndShort = shortMonthsByKeyMonth[nextQuarterEndKey];
  if (
    nextQuarterEndShort !== undefined &&
    windowLabel === `${key} ${startShort} to ${nextQuarterEndShort}`
  ) {
    return { chapterLength: "quarter", isSpan: true };
  }
  return null;
}

export function parseChapterTitle(heading: string): ChapterTitle {
  const keyMatch = chapterKeyPrefixPattern.exec(heading);
  if (keyMatch === null) {
    return {
      kind: "malformed",
      key: null,
      isDraft: false,
      reason: "the chapter title must open with a chapter key (yyyy-mm)",
    };
  }
  const month = keyMatch[2] ?? "";
  const key = `${keyMatch[1] ?? ""}-${month}`;
  const separatorIndex = heading.indexOf(blockKeyMark);
  const rawSuffix =
    separatorIndex === -1
      ? ""
      : heading.slice(separatorIndex + blockKeyMark.length);
  const isDraft = rawSuffix.startsWith("draft, closes");
  if (monthNamesByKeyMonth[month] === undefined) {
    return {
      kind: "malformed",
      key: null,
      isDraft,
      reason: `chapter key "${key}" does not name a calendar month`,
    };
  }
  const parts = heading.split(blockKeyMark);
  if (parts.length !== 2) {
    return {
      kind: "malformed",
      key,
      isDraft,
      reason:
        'a chapter title must hold "<yyyy-mm> <month or quarter> · <moment title>" with a single " · " separator',
    };
  }
  const windowLabel = parts[0] ?? "";
  const suffixPart = parts[1] ?? "";
  const labelShape = windowLabelShape(windowLabel, key, month);
  if (labelShape === null) {
    return {
      kind: "malformed",
      key,
      isDraft,
      reason: `window label "${windowLabel}" does not match chapter key "${key}"`,
    };
  }
  const { chapterLength, isSpan } = labelShape;
  if (isValidDraftClosing(suffixPart)) {
    return {
      kind: "draft",
      key,
      chapterLength,
      windowLabel,
      isSpan,
      valid: true,
    };
  }
  if (isDraft) {
    return {
      kind: "malformed",
      key,
      isDraft: true,
      reason:
        'a draft chapter title must end with "draft, closes <d Mon>" using a valid day and short month',
    };
  }
  if (!isValidMomentTitle(suffixPart)) {
    return {
      kind: "malformed",
      key,
      isDraft: false,
      reason:
        "the moment title must be non-empty, start with a capital letter, and hold no middle dot",
    };
  }
  return {
    kind: "approved",
    key,
    chapterLength,
    windowLabel,
    isSpan,
    valid: true,
  };
}

const quarterStartMonths = new Set(["01", "04", "07", "10"]);

function isCalendarWindowStart(
  localDay: string,
  chapterLength: "monthly" | "quarterly",
): boolean {
  if (!localDay.endsWith("-01")) return false;
  if (chapterLength === "monthly") return true;
  return quarterStartMonths.has(localDay.slice(5, 7));
}

function formatSpanWindowLabel(
  firstLocalDate: string,
  lastLocalDate: string,
): string {
  const key = firstLocalDate.slice(0, 7);
  const startShort = shortMonthsByKeyMonth[firstLocalDate.slice(5, 7)] ?? "";
  const endShort = shortMonthsByKeyMonth[lastLocalDate.slice(5, 7)] ?? "";
  return `${key} ${startShort} to ${endShort}`;
}

export function windowLabelForWindow(
  window: {
    readonly firstLocalDate: string;
    readonly lastLocalDate: string;
  },
  chapterLength: "monthly" | "quarterly",
): string {
  const key = window.firstLocalDate.slice(0, 7);
  const startMonth = window.firstLocalDate.slice(5, 7);
  if (isCalendarWindowStart(window.firstLocalDate, chapterLength)) {
    const calendar = chapterWindowForKey(key, chapterLength);
    if (window.lastLocalDate === calendar.lastLocalDate) {
      if (chapterLength === "monthly") {
        return `${key} ${monthNamesByKeyMonth[startMonth] ?? ""}`;
      }
      const quarterName = quarterNamesByKeyMonth[startMonth];
      if (quarterName !== undefined) {
        return `${key} ${quarterName}`;
      }
    }
  }
  return formatSpanWindowLabel(window.firstLocalDate, window.lastLocalDate);
}

export function spanWindowLabelFor(
  firstLocalDate: string,
  lastLocalDate: string,
): string | null {
  const previousDay = addLocalDays(firstLocalDate, -1);
  const isMonthlySpan =
    !isCalendarWindowStart(firstLocalDate, "monthly") &&
    lastLocalDate === lastLocalDayOfWindowAfter(previousDay, "monthly");
  const isQuarterlySpan =
    !isCalendarWindowStart(firstLocalDate, "quarterly") &&
    lastLocalDate === lastLocalDayOfWindowAfter(previousDay, "quarterly");
  if (!isMonthlySpan && !isQuarterlySpan) return null;
  return formatSpanWindowLabel(firstLocalDate, lastLocalDate);
}
