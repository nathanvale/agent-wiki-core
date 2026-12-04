import { blockKeyMark } from "../../../note-surface/rules.ts";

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
      readonly valid: true;
    }
  | {
      readonly kind: "draft";
      readonly key: string;
      readonly chapterLength: ChapterLength;
      readonly windowLabel: string;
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

function windowLabelLength(
  windowLabel: string,
  key: string,
  month: string,
): ChapterLength | null {
  const expectedMonth = monthNamesByKeyMonth[month];
  if (expectedMonth === undefined) return null;
  if (windowLabel === `${key} ${expectedMonth}`) return "month";
  const expectedQuarter = quarterNamesByKeyMonth[month];
  return expectedQuarter !== undefined &&
    windowLabel === `${key} ${expectedQuarter}`
    ? "quarter"
    : null;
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
  const chapterLength = windowLabelLength(windowLabel, key, month);
  if (chapterLength === null) {
    return {
      kind: "malformed",
      key,
      isDraft,
      reason: `window label "${windowLabel}" does not match chapter key "${key}"`,
    };
  }
  if (isValidDraftClosing(suffixPart)) {
    return { kind: "draft", key, chapterLength, windowLabel, valid: true };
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
  return { kind: "approved", key, chapterLength, windowLabel, valid: true };
}
