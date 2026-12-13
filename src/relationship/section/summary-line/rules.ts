import { blockKeyMark } from "../../../note-surface/rules.ts";
import { isRealIsoDay } from "../../../shared/rules.ts";
import {
  type SummaryRevision,
  isSummaryRevisionPart,
  monthNumberByName,
  parseSummaryRevisionPart,
  summaryMonthNames,
} from "../revision/rules.ts";

const monthAlternation = summaryMonthNames.join("|");
const dayShape = "(?:[1-9]|[12]\\d|3[01])";
const sameYearRangePattern = new RegExp(
  `^(${dayShape}) (${monthAlternation}) to (${dayShape}) (${monthAlternation}) (\\d{4})$`,
);
const crossYearRangePattern = new RegExp(
  `^(${dayShape}) (${monthAlternation}) (\\d{4}) to (${dayShape}) (${monthAlternation}) (\\d{4})$`,
);
const otherSuffixPattern = /^(.+) and ([1-9]\d*) other$/;
const countedEntryPattern = /^([1-9]\d*) ([a-z]+(?: [a-z]+){0,2})$/;
const pluralGapsPattern = /^([2-9]|[1-9]\d+) gaps$/;
const wrappedEmphasisPattern = /^(\*\*|__|\*|_)[\s\S]+\1$/;
const inlineEmphasisPattern = /(?:^|[\s\u00b7])(?:\*\*|__|\*|_)[^\s*_]/;

const draftDateSuffix = " so far";
const approvedByPrefix = "approved by ";
const maxSummaryNamedKinds = 3;

export type CountedKindEntry = {
  readonly count: number;
  readonly name: string;
};

export type ParsedCountedSummary = {
  readonly kinds: readonly CountedKindEntry[];
  readonly otherCount: number;
};

type ParsedFriendlyDates = {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
};

export type ParsedSummaryLine =
  | {
      readonly ok: true;
      readonly firstLocalDate: string;
      readonly lastLocalDate: string;
      readonly counted: ParsedCountedSummary | null;
      readonly gapCount: number | null;
      readonly attribution: string | null;
      readonly revision: SummaryRevision;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

function toIsoDay(day: string, monthName: string, year: string): string | null {
  const month = monthNumberByName[monthName];
  if (month === undefined) return null;
  const iso = `${year}-${month}-${day.padStart(2, "0")}`;
  return isRealIsoDay(iso) ? iso : null;
}

function hasEmphasisMarks(line: string): boolean {
  const trimmed = line.trim();
  return (
    wrappedEmphasisPattern.test(trimmed) ||
    trimmed.includes("**") ||
    trimmed.includes("__") ||
    inlineEmphasisPattern.test(trimmed)
  );
}

function parseSameYearRange(range: string): ParsedFriendlyDates | null {
  const matched = sameYearRangePattern.exec(range);
  if (matched === null) return null;
  const year = matched[5] ?? "";
  const first = toIsoDay(matched[1] ?? "", matched[2] ?? "", year);
  const last = toIsoDay(matched[3] ?? "", matched[4] ?? "", year);
  return first !== null && last !== null && first <= last
    ? { firstLocalDate: first, lastLocalDate: last }
    : null;
}

function parseCrossYearRange(range: string): ParsedFriendlyDates | null {
  const matched = crossYearRangePattern.exec(range);
  if (matched === null) return null;
  const firstYear = matched[3] ?? "";
  const lastYear = matched[6] ?? "";
  if (firstYear >= lastYear) return null;
  const first = toIsoDay(matched[1] ?? "", matched[2] ?? "", firstYear);
  const last = toIsoDay(matched[4] ?? "", matched[5] ?? "", lastYear);
  return first !== null && last !== null && first <= last
    ? { firstLocalDate: first, lastLocalDate: last }
    : null;
}

function parseFriendlyDates(
  raw: string,
  isDraft: boolean,
): ParsedFriendlyDates | null {
  if (isDraft !== raw.endsWith(draftDateSuffix)) return null;
  const range = isDraft ? raw.slice(0, -draftDateSuffix.length) : raw;
  return parseSameYearRange(range) ?? parseCrossYearRange(range);
}

export function kindsInOrder(kinds: readonly CountedKindEntry[]): boolean {
  const seen = new Set<string>();
  for (let index = 0; index < kinds.length; index += 1) {
    const current = kinds[index];
    if (current === undefined) return false;
    if (seen.has(current.name)) return false;
    seen.add(current.name);
    const previous = kinds[index - 1];
    if (previous === undefined) continue;
    if (current.count > previous.count) return false;
    if (current.count === previous.count && current.name <= previous.name) {
      return false;
    }
  }
  return true;
}

export function parseCountNumber(raw: string): number | null {
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 && String(parsed) === raw
    ? parsed
    : null;
}

export function parseCountedEntry(item: string): CountedKindEntry | null {
  const matched = countedEntryPattern.exec(item);
  if (matched === null) return null;
  const count = parseCountNumber(matched[1] ?? "");
  if (count === null) return null;
  return { count, name: matched[2] ?? "" };
}

function hasUniqueKindNames(kinds: readonly CountedKindEntry[]): boolean {
  const seen = new Set<string>();
  for (const current of kinds) {
    if (seen.has(current.name)) return false;
    seen.add(current.name);
  }
  return true;
}

function parseCountedPart(
  raw: string,
  allowOutOfOrderCounted: boolean,
): ParsedCountedSummary | null {
  if (raw === "no messages") {
    return { kinds: [], otherCount: 0 };
  }
  const otherMatch = otherSuffixPattern.exec(raw);
  const listText = otherMatch === null ? raw : (otherMatch[1] ?? "");
  const otherCount =
    otherMatch === null ? 0 : parseCountNumber(otherMatch[2] ?? "");
  if (otherCount === null) return null;
  const items = listText.split(", ");
  if (items.length === 0 || items.length > maxSummaryNamedKinds) return null;
  if (otherCount > 0 && items.length !== maxSummaryNamedKinds) return null;

  const kinds: CountedKindEntry[] = [];
  for (const item of items) {
    const entry = parseCountedEntry(item);
    if (entry === null) return null;
    kinds.push(entry);
  }
  const validKinds = allowOutOfOrderCounted
    ? hasUniqueKindNames(kinds)
    : kindsInOrder(kinds);
  return validKinds ? { kinds, otherCount } : null;
}

function parseGapsPart(raw: string): number | null {
  if (raw === "no gaps") return 0;
  if (raw === "1 gap") return 1;
  const matched = pluralGapsPattern.exec(raw);
  if (matched === null) return null;
  return parseCountNumber(matched[1] ?? "");
}

function hasForbiddenAttributionCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (
      code <= 0x1f ||
      code === 0x7f ||
      code === 0x3b ||
      code === 0x7c ||
      code === 0xb7
    ) {
      return true;
    }
  }
  return false;
}

export function isValidAttribution(text: string): boolean {
  return (
    text.length > 0 &&
    text.trim() === text &&
    !hasForbiddenAttributionCharacter(text)
  );
}

function parseApprovalPart(
  raw: string,
  isDraft: boolean,
): { readonly ok: true; readonly attribution: string | null } | null {
  if (isDraft) {
    return raw === "not yet approved" ? { ok: true, attribution: null } : null;
  }
  if (!raw.startsWith(approvedByPrefix)) return null;
  const attribution = raw.slice(approvedByPrefix.length);
  return isValidAttribution(attribution) ? { ok: true, attribution } : null;
}

type ParsedMiddleParts =
  | {
      readonly ok: true;
      readonly counted: ParsedCountedSummary | null;
      readonly gapCount: number | null;
    }
  | { readonly ok: false; readonly reason: string };

function parseSingleMiddlePart(
  raw: string,
  allowOutOfOrderCounted: boolean,
): ParsedMiddleParts {
  const gapCount = parseGapsPart(raw);
  if (gapCount !== null) {
    return { ok: true, counted: null, gapCount };
  }
  const counted = parseCountedPart(raw, allowOutOfOrderCounted);
  if (counted !== null) {
    return { ok: true, counted, gapCount: null };
  }
  return {
    ok: false,
    reason:
      "the summary line's middle part must be a well-formed counted or gaps part",
  };
}

function parseMiddleParts(
  parts: readonly string[],
  allowOutOfOrderCounted: boolean,
): ParsedMiddleParts {
  if (parts.length === 2) {
    return { ok: true, counted: null, gapCount: null };
  }
  if (parts.length === 3) {
    return parseSingleMiddlePart(parts[1] ?? "", allowOutOfOrderCounted);
  }
  const counted = parseCountedPart(parts[1] ?? "", allowOutOfOrderCounted);
  if (counted === null) {
    return {
      ok: false,
      reason: "the summary line's counted part is not well formed",
    };
  }
  const gapCount = parseGapsPart(parts[2] ?? "");
  if (gapCount === null) {
    return {
      ok: false,
      reason:
        'the summary line\'s gaps part must be "no gaps", "1 gap" or "<N> gaps"',
    };
  }
  return { ok: true, counted, gapCount };
}

type SplitRevisionOutcome =
  | {
      readonly ok: true;
      readonly parts: readonly string[];
      readonly revision: SummaryRevision;
    }
  | { readonly ok: false; readonly reason: string };

function splitSummaryRevisionPart(
  allParts: readonly string[],
  isDraft: boolean,
): SplitRevisionOutcome {
  const lastPart = allParts.at(-1) ?? "";
  if (allParts.length < 2 || !isSummaryRevisionPart({ raw: lastPart })) {
    return { ok: true, parts: allParts, revision: { kind: "none" } };
  }
  if (isDraft) {
    return {
      ok: false,
      reason: "a draft summary line must not carry a revised date",
    };
  }
  const revisedDate = parseSummaryRevisionPart({ raw: lastPart });
  if (revisedDate === null) {
    return {
      ok: false,
      reason:
        'the summary line\'s revised part must be "revised <day> <Mon> <year>"',
    };
  }
  return {
    ok: true,
    parts: allParts.slice(0, -1),
    revision: { kind: "revised", revisedDate },
  };
}

export function parseSummaryLine(
  line: string,
  options: {
    readonly isDraft: boolean;
    readonly allowOutOfOrderCounted?: boolean;
    readonly allowSingleMiddlePart?: boolean;
  },
): ParsedSummaryLine {
  const {
    isDraft,
    allowOutOfOrderCounted = false,
    allowSingleMiddlePart = false,
  } = options;
  if (hasEmphasisMarks(line)) {
    return {
      ok: false,
      reason: "the summary line must be plain text with no emphasis marks",
    };
  }
  const split = splitSummaryRevisionPart(line.split(blockKeyMark), isDraft);
  if (!split.ok) return split;
  const { parts, revision } = split;
  const validPartCount =
    parts.length === 2 ||
    parts.length === 4 ||
    (allowSingleMiddlePart && parts.length === 3);
  if (!validPartCount) {
    return {
      ok: false,
      reason:
        "the summary line must hold dates and approval, with counted and gaps parts both present or both absent",
    };
  }
  const dates = parseFriendlyDates(parts[0] ?? "", isDraft);
  if (dates === null) {
    return {
      ok: false,
      reason: isDraft
        ? 'the draft summary line must open with friendly dates followed by "so far"'
        : "the summary line must open with valid friendly dates",
    };
  }
  const middle = parseMiddleParts(parts, allowOutOfOrderCounted);
  if (!middle.ok) return middle;
  const approval = parseApprovalPart(parts.at(-1) ?? "", isDraft);
  if (approval === null) {
    return {
      ok: false,
      reason: isDraft
        ? 'the draft summary line must end with "not yet approved"'
        : 'the summary line must end with "approved by <attribution>"',
    };
  }
  return {
    ok: true,
    firstLocalDate: dates.firstLocalDate,
    lastLocalDate: dates.lastLocalDate,
    counted: middle.counted,
    gapCount: middle.gapCount,
    attribution: approval.attribution,
    revision,
  };
}

function formatFriendlyDateParts(isoDay: string): {
  readonly year: string;
  readonly dayAndMonth: string;
} {
  const year = isoDay.slice(0, 4);
  const monthIndex = Number.parseInt(isoDay.slice(5, 7), 10) - 1;
  const day = String(Number.parseInt(isoDay.slice(8, 10), 10));
  const monthName = summaryMonthNames[monthIndex] ?? "";
  return { year, dayAndMonth: `${day} ${monthName}` };
}

function formatFriendlyDatesPart(
  firstLocalDate: string,
  lastLocalDate: string,
  soFar: boolean,
): string {
  const first = formatFriendlyDateParts(firstLocalDate);
  const last = formatFriendlyDateParts(lastLocalDate);
  const range =
    first.year === last.year
      ? `${first.dayAndMonth} to ${last.dayAndMonth} ${first.year}`
      : `${first.dayAndMonth} ${first.year} to ${last.dayAndMonth} ${last.year}`;
  return soFar ? `${range}${draftDateSuffix}` : range;
}

function formatSummaryCountedPart(
  counted: readonly CountedKindEntry[],
): string {
  if (counted.length === 0) return "no messages";
  if (counted.length <= maxSummaryNamedKinds) {
    return counted
      .map((entry) => `${String(entry.count)} ${entry.name}`)
      .join(", ");
  }
  const head = counted
    .slice(0, maxSummaryNamedKinds)
    .map((entry) => `${String(entry.count)} ${entry.name}`)
    .join(", ");
  const otherCount = counted
    .slice(maxSummaryNamedKinds)
    .reduce((total, entry) => total + entry.count, 0);
  return `${head} and ${String(otherCount)} other`;
}

function formatSummaryGapsPart(gapCount: number): string {
  if (gapCount === 0) return "no gaps";
  if (gapCount === 1) return "1 gap";
  return `${String(gapCount)} gaps`;
}

export function formatSummaryStem(input: {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
  readonly soFar: boolean;
  readonly counted: readonly CountedKindEntry[];
  readonly gapCount: number;
}): string {
  return [
    formatFriendlyDatesPart(
      input.firstLocalDate,
      input.lastLocalDate,
      input.soFar,
    ),
    formatSummaryCountedPart(input.counted),
    formatSummaryGapsPart(input.gapCount),
  ].join(blockKeyMark);
}

function countedSummaryEquals(
  left: ParsedCountedSummary | null,
  right: ParsedCountedSummary | null,
): boolean {
  if (left === null || right === null) return left === right;
  if (
    left.otherCount !== right.otherCount ||
    left.kinds.length !== right.kinds.length
  ) {
    return false;
  }
  return left.kinds.every(
    (entry, index) =>
      entry.count === right.kinds[index]?.count &&
      entry.name === right.kinds[index]?.name,
  );
}

export function summaryLineStemMatch(
  parsed: Extract<ParsedSummaryLine, { readonly ok: true }>,
  summaryStem: string,
): boolean {
  const expected = parseSummaryLine(
    `${summaryStem}${blockKeyMark}${approvedByPrefix}plan`,
    { isDraft: false },
  );
  if (!expected.ok) return false;
  return (
    parsed.firstLocalDate === expected.firstLocalDate &&
    parsed.lastLocalDate === expected.lastLocalDate &&
    parsed.gapCount === expected.gapCount &&
    countedSummaryEquals(parsed.counted, expected.counted)
  );
}
