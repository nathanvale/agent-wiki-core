import { isAsciiDigit, isAsciiLetter } from "../ascii/rules.ts";

export type PhoneScanMode = "note-body" | "strict";

export type Span = { readonly start: number; readonly end: number };

export type PhoneValue = { readonly value: string; readonly digitSpan: Span };

type DigitGroup = {
  readonly start: number;
  readonly end: number;
  readonly digits: string;
  readonly separatorBefore: string;
  readonly hasOpenBracket: boolean;
  readonly hasCloseBracket: boolean;
  readonly plusIndex: number | null;
};

const unicodeLetterOrDigit = /^[\p{L}\p{N}]$/u;
const unicodeSpace = /^\p{Zs}$/u;

const internationalDigits = /^[1-9]\d{7,14}$/;
const domesticNumberShapes: readonly RegExp[] = [
  /^04\d{8}$/,
  /^0[2378]\d{8}$/,
  /^1[38]00\d{6}$/,
  /^07\d{9}$/,
];
const longestNoteBodyPhoneDigits = 17;
const shortestStrictPhoneDigits = 8;
const longestStrictPhoneDigits = 15;

function isHorizontalSpace(ch: string): boolean {
  if (ch === " " || ch === "\t") return true;
  if (ch.length === 0 || ch.charCodeAt(0) < 128) return false;
  return unicodeSpace.test(ch);
}

function isNoteBodyJoinerChar(ch: string): boolean {
  return isHorizontalSpace(ch) || ch === "." || ch === "-";
}

function isStrictJoinerChar(ch: string): boolean {
  return isNoteBodyJoinerChar(ch) || ch === "_";
}

function isForbiddenTouch(
  text: string,
  index: number,
  mode: PhoneScanMode,
): boolean {
  if (index < 0 || index >= text.length) return false;
  const ch = text[index] ?? "";
  if (mode === "note-body" && ch === "_") return true;
  const code = ch.charCodeAt(0);
  if (code < 128) return isAsciiLetter(ch) || isAsciiDigit(ch);
  return unicodeLetterOrDigit.test(ch);
}

function leadingPrefixForFirstGroup(
  text: string,
  digitStart: number,
): { readonly plusIndex: number | null; readonly hasOpenBracket: boolean } {
  const prev = text[digitStart - 1] ?? "";
  if (prev === "(") {
    return {
      plusIndex: text[digitStart - 2] === "+" ? digitStart - 2 : null,
      hasOpenBracket: true,
    };
  }
  if (prev === "+") {
    return {
      plusIndex: digitStart - 1,
      hasOpenBracket: text[digitStart - 2] === "(",
    };
  }
  return { plusIndex: null, hasOpenBracket: false };
}

function readDigitGroup(
  text: string,
  start: number,
  mode: PhoneScanMode,
  separatorBefore: string | null,
): { readonly group: DigitGroup | null; readonly nextIndex: number } {
  let end = start;
  while (end < text.length && isAsciiDigit(text[end] ?? "")) end += 1;
  if (isForbiddenTouch(text, end, mode)) {
    return { group: null, nextIndex: end };
  }
  const isFirst = separatorBefore === null;
  const prefix = isFirst
    ? leadingPrefixForFirstGroup(text, start)
    : { plusIndex: null, hasOpenBracket: text[start - 1] === "(" };
  const leftCheckIndex = (prefix.plusIndex ?? start) - 1;
  if (isFirst && isForbiddenTouch(text, leftCheckIndex, mode)) {
    return { group: null, nextIndex: end };
  }
  return {
    group: {
      start,
      end,
      digits: text.slice(start, end),
      separatorBefore: separatorBefore ?? "",
      hasOpenBracket: prefix.hasOpenBracket,
      hasCloseBracket: text[end] === ")",
      plusIndex: prefix.plusIndex,
    },
    nextIndex: end,
  };
}

function skipNoteBodyHorizontal(text: string, start: number): number {
  let cursor = start;
  while (cursor < text.length && isNoteBodyJoinerChar(text[cursor] ?? "")) {
    cursor += 1;
  }
  return cursor;
}

function skipLineBreak(text: string, start: number): number {
  if (text[start] === "\r" && text[start + 1] === "\n") return start + 2;
  if (text[start] === "\n") return start + 1;
  return start;
}

function skipJoiner(text: string, start: number, mode: PhoneScanMode): number {
  if (mode === "strict") {
    return isStrictJoinerChar(text[start] ?? "") ? start + 1 : start;
  }
  const afterFirst = skipNoteBodyHorizontal(text, start);
  const afterBreak = skipLineBreak(text, afterFirst);
  return skipNoteBodyHorizontal(text, afterBreak);
}

function readNextGroupStart(
  text: string,
  from: number,
  openBracketDepth: number,
  mode: PhoneScanMode,
): { readonly nextStart: number; readonly nextOpenBracketDepth: number } {
  let cursor = from;
  let depth = openBracketDepth;
  if (depth > 0 && text[cursor] === ")") {
    cursor += 1;
    depth -= 1;
  }
  cursor = skipJoiner(text, cursor, mode);
  if (text[cursor] === "(") {
    cursor += 1;
    depth += 1;
  }
  if (cursor > from && isAsciiDigit(text[cursor] ?? "")) {
    return { nextStart: cursor, nextOpenBracketDepth: depth };
  }
  return { nextStart: -1, nextOpenBracketDepth: depth };
}

function readPhoneRun(
  text: string,
  firstGroup: DigitGroup,
  mode: PhoneScanMode,
): { readonly groups: DigitGroup[]; readonly nextIndex: number } {
  const run: DigitGroup[] = [firstGroup];
  let lastGroup = firstGroup;
  let cursor = firstGroup.end;
  let openBracketDepth = firstGroup.hasOpenBracket ? 1 : 0;
  while (cursor < text.length) {
    const step = readNextGroupStart(
      text,
      lastGroup.end,
      openBracketDepth,
      mode,
    );
    if (step.nextStart === -1) break;
    const next = readDigitGroup(
      text,
      step.nextStart,
      mode,
      text.slice(lastGroup.end, step.nextStart),
    );
    cursor = next.nextIndex;
    if (next.group === null) break;
    run.push(next.group);
    lastGroup = next.group;
    openBracketDepth = step.nextOpenBracketDepth;
  }
  return { groups: run, nextIndex: cursor };
}

function scanPhoneRuns(text: string, mode: PhoneScanMode): DigitGroup[][] {
  const runs: DigitGroup[][] = [];
  let cursor = 0;
  while (cursor < text.length) {
    if (!isAsciiDigit(text[cursor] ?? "")) {
      cursor += 1;
      continue;
    }
    const first = readDigitGroup(text, cursor, mode, null);
    if (first.group === null) {
      cursor = first.nextIndex;
      continue;
    }
    const run = readPhoneRun(text, first.group, mode);
    runs.push(run.groups);
    cursor = run.nextIndex;
  }
  return runs;
}

type BracketBalance = {
  readonly unmatchedCloses: number;
  readonly openInside: number;
};

function bracketBalance(
  groups: readonly DigitGroup[],
  first: number,
  last: number,
): BracketBalance {
  let unmatchedCloses = 0;
  let openInside = 0;
  for (let index = first + 1; index <= last; index += 1) {
    const sep = groups[index]?.separatorBefore ?? "";
    if (sep.startsWith(")")) {
      if (openInside > 0) {
        openInside -= 1;
      } else {
        unmatchedCloses += 1;
      }
    }
    if (sep.endsWith("(")) {
      openInside += 1;
    }
  }
  return { unmatchedCloses, openInside };
}

function hasBalancedBrackets(
  groups: readonly DigitGroup[],
  first: number,
  last: number,
): boolean {
  const firstGroup = groups[first];
  const lastGroup = groups[last];
  if (firstGroup === undefined || lastGroup === undefined) return false;
  const { unmatchedCloses, openInside } = bracketBalance(groups, first, last);
  if (unmatchedCloses > 1 || openInside > 1) return false;
  if (unmatchedCloses === 1 && !firstGroup.hasOpenBracket) return false;
  if (openInside === 1 && !lastGroup.hasCloseBracket) return false;
  return true;
}

function isBracketedGroup(group: DigitGroup): boolean {
  return group.hasOpenBracket && group.hasCloseBracket;
}

function singleGroupSpanText(text: string, group: DigitGroup): string {
  if (group.plusIndex !== null && text[group.plusIndex + 1] === "(") {
    return isBracketedGroup(group)
      ? text.slice(group.plusIndex, group.end + 1)
      : text.slice(group.start, group.end);
  }
  return text.slice(group.plusIndex ?? group.start, group.end);
}

function multiGroupSpanStart(
  text: string,
  firstGroup: DigitGroup,
  includeOpen: boolean,
): number {
  if (firstGroup.plusIndex !== null) {
    return includeOpen && text[firstGroup.plusIndex - 1] === "("
      ? firstGroup.plusIndex - 1
      : firstGroup.plusIndex;
  }
  return includeOpen ? firstGroup.start - 1 : firstGroup.start;
}

function multiGroupSpanBounds(
  text: string,
  firstGroup: DigitGroup,
  lastGroup: DigitGroup,
  balance: BracketBalance,
): Span {
  const includeOpen =
    balance.unmatchedCloses === 1 && firstGroup.hasOpenBracket;
  const includeClose = balance.openInside === 1 && lastGroup.hasCloseBracket;
  const end = includeClose ? lastGroup.end + 1 : lastGroup.end;
  if (firstGroup.plusIndex !== null && text[firstGroup.plusIndex + 1] === "(") {
    if (includeOpen) return { start: firstGroup.plusIndex, end };
    if (!includeClose && lastGroup.hasCloseBracket) {
      return { start: firstGroup.plusIndex, end: lastGroup.end + 1 };
    }
    return { start: firstGroup.start, end };
  }
  return { start: multiGroupSpanStart(text, firstGroup, includeOpen), end };
}

function phoneSpanText(
  text: string,
  groups: readonly DigitGroup[],
  first: number,
  last: number,
): string {
  const firstGroup = groups[first];
  const lastGroup = groups[last];
  if (firstGroup === undefined || lastGroup === undefined) return "";
  if (first === last) return singleGroupSpanText(text, firstGroup);
  const balance = bracketBalance(groups, first, last);
  const bounds = multiGroupSpanBounds(text, firstGroup, lastGroup, balance);
  return text.slice(bounds.start, bounds.end);
}

function northAmericanShape(groups: readonly DigitGroup[]): boolean {
  const [area, exchange, line] = groups;
  if (groups.length !== 3 || area === undefined || exchange === undefined)
    return false;
  if (line === undefined || !/^[2-9]\d{2}$/.test(area.digits)) return false;
  if (exchange.digits.length !== 3 || line.digits.length !== 4) return false;
  if (/^\)[ .-]?$/.test(exchange.separatorBefore))
    return area.hasOpenBracket && /^[ .-]$/.test(line.separatorBefore);
  return (
    /^[.-]$/.test(exchange.separatorBefore) &&
    exchange.separatorBefore === line.separatorBefore
  );
}

function isNoteBodyPhoneNumber(
  groups: readonly DigitGroup[],
  plusPrefix: boolean,
): boolean {
  const digits = groups.map((group) => group.digits).join("");
  if (plusPrefix) return internationalDigits.test(digits);
  if (digits.startsWith("00")) return internationalDigits.test(digits.slice(2));
  return (
    domesticNumberShapes.some((shape) => shape.test(digits)) ||
    northAmericanShape(groups)
  );
}

export function liesWhollyInside(
  span: Span,
  sortedSpans: readonly Span[],
): boolean {
  let low = 0;
  let high = sortedSpans.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const source = sortedSpans[mid];
    if (source === undefined) return false;
    if (span.start < source.start) {
      high = mid - 1;
    } else if (span.start >= source.end) {
      low = mid + 1;
    } else {
      return span.end <= source.end;
    }
  }
  return false;
}

function longestNoteBodyGroupIndex(
  groups: readonly DigitGroup[],
  first: number,
  contactSources: readonly Span[],
): number | null {
  let balancedFound: number | null = null;
  let unbalancedFound: number | null = null;
  let digitCount = 0;
  const plusPrefix = groups[first]?.plusIndex !== null;
  for (let last = first; last < groups.length; last += 1) {
    digitCount += groups[last]?.digits.length ?? 0;
    if (digitCount > longestNoteBodyPhoneDigits) break;
    const candidate = groups.slice(first, last + 1);
    const span = {
      start: candidate[0]?.start ?? 0,
      end: candidate.at(-1)?.end ?? 0,
    };
    if (
      liesWhollyInside(span, contactSources) ||
      !isNoteBodyPhoneNumber(candidate, plusPrefix)
    ) {
      continue;
    }
    if (hasBalancedBrackets(groups, first, last)) {
      balancedFound = last;
    } else {
      unbalancedFound = last;
    }
  }
  return balancedFound ?? unbalancedFound;
}

function longestStrictGroupIndex(
  groups: readonly DigitGroup[],
  first: number,
): number | null {
  let balancedFound: number | null = null;
  let unbalancedFound: number | null = null;
  let digitCount = 0;
  for (let last = first; last < groups.length; last += 1) {
    digitCount += groups[last]?.digits.length ?? 0;
    if (digitCount > longestStrictPhoneDigits) break;
    if (digitCount < shortestStrictPhoneDigits) continue;
    if (hasBalancedBrackets(groups, first, last)) {
      balancedFound = last;
    } else {
      unbalancedFound = last;
    }
  }
  return balancedFound ?? unbalancedFound;
}

export function scanPhoneValues(
  originalText: string,
  cleanedText: string,
  mode: PhoneScanMode,
  contactSources: readonly Span[],
): PhoneValue[] {
  const runs = scanPhoneRuns(cleanedText, mode);
  const found: PhoneValue[] = [];
  for (const groups of runs) {
    let first = 0;
    while (first < groups.length) {
      const last =
        mode === "strict"
          ? longestStrictGroupIndex(groups, first)
          : longestNoteBodyGroupIndex(groups, first, contactSources);
      if (last === null) {
        first += 1;
        continue;
      }
      found.push({
        value: phoneSpanText(originalText, groups, first, last),
        digitSpan: {
          start: groups[first]?.start ?? 0,
          end: groups[last]?.end ?? 0,
        },
      });
      first = last + 1;
    }
  }
  return found;
}
