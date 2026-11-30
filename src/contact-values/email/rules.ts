import { isAsciiDigit, isAsciiLetter } from "../ascii/rules.ts";

export type EmailCandidate = {
  readonly start: number;
  readonly end: number;
  readonly value: string;
  readonly tld: string;
};

type DomainLabel = {
  readonly nextCursor: number;
  readonly lastAlnum: number;
  readonly letterPrefixEnd: number;
};

export const nonEmailFileSuffixes = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "pdf",
  "md",
  "txt",
  "json",
  "ts",
  "js",
  "css",
  "html",
]);

function isEmailLocalChar(ch: string): boolean {
  return (
    isAsciiLetter(ch) ||
    isAsciiDigit(ch) ||
    ch === "_" ||
    ch === "%" ||
    ch === "+" ||
    ch === "-"
  );
}

function isDomainLabelChar(ch: string): boolean {
  return isAsciiLetter(ch) || isAsciiDigit(ch) || ch === "-";
}

function scanEmailLocalStart(
  text: string,
  at: number,
  minStart: number,
): number {
  let cursor = at - 1;
  if (cursor < minStart || !isEmailLocalChar(text[cursor] ?? "")) return -1;
  while (cursor >= minStart) {
    const ch = text[cursor] ?? "";
    if (isEmailLocalChar(ch)) {
      cursor -= 1;
      continue;
    }
    if (
      ch === "." &&
      cursor - 1 >= minStart &&
      isEmailLocalChar(text[cursor - 1] ?? "")
    ) {
      cursor -= 1;
      continue;
    }
    break;
  }
  return cursor + 1;
}

function readDomainLabel(text: string, start: number): DomainLabel {
  let cursor = start;
  let letterPrefixEnd = start;
  let inLetterPrefix = true;
  let lastAlnum = start;
  while (cursor < text.length) {
    const ch = text[cursor] ?? "";
    if (!isDomainLabelChar(ch)) break;
    if (inLetterPrefix && isAsciiLetter(ch)) {
      letterPrefixEnd = cursor + 1;
    } else {
      inLetterPrefix = false;
    }
    if (ch !== "-") lastAlnum = cursor + 1;
    cursor += 1;
  }
  return { nextCursor: cursor, lastAlnum, letterPrefixEnd };
}

function scanEmailDomain(
  text: string,
  start: number,
): { readonly end: number; readonly tld: string } | null {
  let cursor = start;
  let labelCount = 0;
  let bestEnd = -1;
  let bestTld = "";
  while (cursor < text.length) {
    const first = text[cursor] ?? "";
    if (!isAsciiLetter(first) && !isAsciiDigit(first)) break;
    const labelStart = cursor;
    const label = readDomainLabel(text, labelStart);
    cursor = label.nextCursor;
    if (labelCount >= 1 && label.letterPrefixEnd - labelStart >= 2) {
      bestEnd = label.letterPrefixEnd;
      bestTld = text.slice(labelStart, label.letterPrefixEnd);
    }
    if (cursor !== label.lastAlnum || text[cursor] !== ".") break;
    cursor += 1;
    labelCount += 1;
  }
  if (bestEnd === -1) return null;
  return { end: bestEnd, tld: bestTld };
}

export function scanEmailCandidates(text: string): EmailCandidate[] {
  const candidates: EmailCandidate[] = [];
  let minLocalStart = 0;
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const at = text.indexOf("@", searchFrom);
    if (at === -1) break;
    const localStart = scanEmailLocalStart(text, at, minLocalStart);
    if (localStart === -1) {
      searchFrom = at + 1;
      continue;
    }
    const domain = scanEmailDomain(text, at + 1);
    if (domain === null) {
      searchFrom = at + 1;
      continue;
    }
    candidates.push({
      start: localStart,
      end: domain.end,
      value: text.slice(localStart, domain.end),
      tld: domain.tld,
    });
    minLocalStart = domain.end;
    searchFrom = domain.end;
  }
  return candidates;
}
