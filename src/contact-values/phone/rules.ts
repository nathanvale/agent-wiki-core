import { isAsciiDigit, isAsciiLetter } from "../ascii/rules.ts";

export type PhoneScanMode = "note-body" | "strict";

export type Span = { readonly start: number; readonly end: number };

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
  prevHasOpenBracket: boolean,
  mode: PhoneScanMode,
): number {
  let cursor = prevHasOpenBracket && text[from] === ")" ? from + 1 : from;
  cursor = skipJoiner(text, cursor, mode);
  if (text[cursor] === "(") cursor += 1;
  if (cursor > from && isAsciiDigit(text[cursor] ?? "")) return cursor;
  return -1;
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
    cursor = first.nextIndex;
    if (first.group === null) continue;
    const run: DigitGroup[] = [first.group];
    let lastGroup = first.group;
    while (cursor < text.length) {
      const nextStart = readNextGroupStart(
        text,
        lastGroup.end,
        lastGroup.hasOpenBracket,
        mode,
      );
      if (nextStart === -1) break;
      const next = readDigitGroup(
        text,
        nextStart,
        mode,
        text.slice(lastGroup.end, nextStart),
      );
      cursor = next.nextIndex;
      if (next.group === null) break;
      run.push(next.group);
      lastGroup = next.group;
    }
    runs.push(run);
  }
  return runs;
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

function multiGroupSpanStart(text: string, firstGroup: DigitGroup): number {
  const bracketed = isBracketedGroup(firstGroup);
  if (firstGroup.plusIndex !== null) {
    if (text[firstGroup.plusIndex + 1] === "(" && !bracketed) {
      return firstGroup.start;
    }
    return bracketed && text[firstGroup.plusIndex - 1] === "("
      ? firstGroup.plusIndex - 1
      : firstGroup.plusIndex;
  }
  return bracketed ? firstGroup.start - 1 : firstGroup.start;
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
  const start = multiGroupSpanStart(text, firstGroup);
  const end = isBracketedGroup(lastGroup) ? lastGroup.end + 1 : lastGroup.end;
  return text.slice(start, end);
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

function insideContactSource(
  span: Span,
  contactSources: readonly Span[],
): boolean {
  let low = 0;
  let high = contactSources.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const source = contactSources[mid];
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
  let found: number | null = null;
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
      !insideContactSource(span, contactSources) &&
      isNoteBodyPhoneNumber(candidate, plusPrefix)
    ) {
      found = last;
    }
  }
  return found;
}

function longestStrictGroupIndex(
  groups: readonly DigitGroup[],
  first: number,
): number | null {
  let found: number | null = null;
  let digitCount = 0;
  for (let last = first; last < groups.length; last += 1) {
    digitCount += groups[last]?.digits.length ?? 0;
    if (digitCount > longestStrictPhoneDigits) break;
    if (digitCount >= shortestStrictPhoneDigits) found = last;
  }
  return found;
}

export function scanPhoneValues(
  originalText: string,
  cleanedText: string,
  mode: PhoneScanMode,
  contactSources: readonly Span[],
): string[] {
  const runs = scanPhoneRuns(cleanedText, mode);
  const found: string[] = [];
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
      found.push(phoneSpanText(originalText, groups, first, last));
      first = last + 1;
    }
  }
  return found;
}
