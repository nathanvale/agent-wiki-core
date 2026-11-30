export type ContactValueKind = "phone" | "email";

export type ContactValue = {
  readonly kind: ContactValueKind;
  readonly value: string;
};

export type ContactValueOptions =
  | {
      readonly mode: "note-body";
      readonly adapterPrefixes?: readonly string[];
    }
  | {
      readonly mode: "strict";
    };

type DigitGroup = {
  readonly start: number;
  readonly end: number;
  readonly digits: string;
  readonly separatorBefore: string;
};

type Span = { readonly start: number; readonly end: number };

const digitGroup = /\d+/g;

const day = "(?:0?[1-9]|[12]\\d|3[01])";
const month = "(?:0?[1-9]|1[0-2])";
const year = "(?:19|20)\\d{2}";
const noteBodyDatePatterns: readonly RegExp[] = [
  new RegExp(`(?<!\\p{N})${day}([-/. ])${month}\\1${year}(?!\\p{N})`, "gu"),
  new RegExp(`(?<!\\p{N})${year}([-/.])${month}\\1${day}(?!\\p{N})`, "gu"),
];
const webAddressPattern = /https?:\/\/[^\s)]+/g;

const uuidPattern =
  /(?<![0-9A-Fa-f])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f])/g;
const isoDateTimePattern =
  /(?<!\p{N})(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?(?!\p{N})/gu;

const noteBodySeparator = String.raw`(?:[\p{Zs}\t.()\-]*\r?\n[\p{Zs}\t.()\-]*|[\p{Zs}\t.()\-]+)`;
const noteBodyDigitRun = new RegExp(
  String.raw`(?<![\p{L}\p{N}_+])(?:(\+)\(?)?\d+(?:${noteBodySeparator}\d+)*(?![\p{L}\p{N}_])`,
  "gu",
);

const strictSeparator = String.raw`(?:\)[\p{Zs}\t.\-_]|[\p{Zs}\t.\-_]\(|[\p{Zs}\t.\-_()])`;
const strictDigitRun = new RegExp(
  String.raw`(?<![\p{L}\p{N}+])(?:(\+)\(?)?\d+(?:${strictSeparator}\d+)*(?![\p{L}\p{N}])`,
  "gu",
);

const emailBody =
  "[A-Za-z0-9_%+-]+(?:\\.[A-Za-z0-9_%+-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\\.([A-Za-z]{2,})";
const noteBodyEmailPattern = new RegExp(
  `(?<![A-Za-z0-9_%+-])${emailBody}(?![A-Za-z0-9_-])`,
  "g",
);
const strictEmailPattern = new RegExp(
  `(?<![A-Za-z0-9_%+-])${emailBody}(?![A-Za-z0-9])`,
  "g",
);

const nonEmailFileSuffixes = new Set([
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function blanked(text: string, patterns: readonly RegExp[]): string {
  let cleaned = text;
  for (const pattern of patterns) {
    cleaned = cleaned.replace(pattern, (token) => "#".repeat(token.length));
  }
  return cleaned;
}

function contactSourceDigits(
  text: string,
  adapterPrefixes: readonly string[] | undefined,
): Span[] {
  if (adapterPrefixes === undefined) return [];
  const prefixes = adapterPrefixes.filter((prefix) => prefix.length > 0);
  if (prefixes.length === 0) return [];
  const alternation = prefixes.map(escapeRegExp).join("|");
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_-])(?:${alternation}):(\\d+)(?=[.,;:!?]?(?:[\\s)\\]]|$))`,
    "giu",
  );
  const spans: Span[] = [];
  for (const match of text.matchAll(pattern)) {
    const digits = match[1];
    if (digits === undefined) continue;
    const end = match.index + match[0].length;
    spans.push({ start: end - digits.length, end });
  }
  return spans;
}

function northAmericanShape(
  groups: readonly DigitGroup[],
  hasOpeningBracket: boolean,
): boolean {
  const [area, exchange, line] = groups;
  if (groups.length !== 3 || area === undefined || exchange === undefined)
    return false;
  if (line === undefined || !/^[2-9]\d{2}$/.test(area.digits)) return false;
  if (exchange.digits.length !== 3 || line.digits.length !== 4) return false;
  if (/^\)[ .-]?$/.test(exchange.separatorBefore))
    return hasOpeningBracket && /^[ .-]$/.test(line.separatorBefore);
  return (
    /^[.-]$/.test(exchange.separatorBefore) &&
    exchange.separatorBefore === line.separatorBefore
  );
}

function isNoteBodyPhoneNumber(
  groups: readonly DigitGroup[],
  plusPrefix: boolean,
  hasOpeningBracket: boolean,
): boolean {
  const digits = groups.map((group) => group.digits).join("");
  if (plusPrefix) return internationalDigits.test(digits);
  if (digits.startsWith("00")) return internationalDigits.test(digits.slice(2));
  return (
    domesticNumberShapes.some((shape) => shape.test(digits)) ||
    northAmericanShape(groups, hasOpeningBracket)
  );
}

function groupsOf(run: string, offset: number): DigitGroup[] {
  const groups: DigitGroup[] = [];
  let previousEnd = 0;
  for (const match of run.matchAll(digitGroup)) {
    groups.push({
      start: offset + match.index,
      end: offset + match.index + match[0].length,
      digits: match[0],
      separatorBefore: run.slice(previousEnd, match.index),
    });
    previousEnd = match.index + match[0].length;
  }
  return groups;
}

function insideContactSource(
  span: Span,
  contactSources: readonly Span[],
): boolean {
  return contactSources.some(
    (source) => source.start <= span.start && span.end <= source.end,
  );
}

function longestPhoneFrom(
  text: string,
  groups: readonly DigitGroup[],
  first: number,
  plusPrefix: boolean,
  contactSources: readonly Span[],
): number | null {
  let found: number | null = null;
  let digitCount = 0;
  const firstStart = groups[first]?.start ?? 0;
  const hasOpeningBracket = text[firstStart - 1] === "(";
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
      isNoteBodyPhoneNumber(candidate, plusPrefix, hasOpeningBracket)
    )
      found = last;
  }
  return found;
}

function phoneSpansInRun(
  text: string,
  groups: readonly DigitGroup[],
  plusPrefix: boolean,
  contactSources: readonly Span[],
): Span[] {
  const spans: Span[] = [];
  let first = 0;
  while (first < groups.length) {
    const last = longestPhoneFrom(
      text,
      groups,
      first,
      plusPrefix && first === 0,
      contactSources,
    );
    const start = groups[first]?.start ?? 0;
    if (last === null) {
      first += 1;
      continue;
    }
    spans.push({ start, end: groups[last]?.end ?? start });
    first = last + 1;
  }
  return spans;
}

function withBalancedOpeningBracket(
  text: string,
  start: number,
  end: number,
): string {
  const slice = text.slice(start, end);
  if (text[start - 1] === "(" && slice.includes(")")) {
    return text.slice(start - 1, end);
  }
  return slice;
}

function noteBodyValues(
  text: string,
  adapterPrefixes: readonly string[] | undefined,
): ContactValue[] {
  const contactSources = contactSourceDigits(text, adapterPrefixes);
  const cleaned = blanked(text, [webAddressPattern, ...noteBodyDatePatterns]);
  const found: ContactValue[] = [];
  for (const run of cleaned.matchAll(noteBodyDigitRun)) {
    const plusPrefix = run[1] === "+";
    const groups = groupsOf(run[0], run.index);
    for (const span of phoneSpansInRun(
      text,
      groups,
      plusPrefix,
      contactSources,
    )) {
      const withPlus =
        plusPrefix && span.start === groups[0]?.start ? run.index : span.start;
      found.push({
        kind: "phone",
        value: withBalancedOpeningBracket(text, withPlus, span.end),
      });
    }
  }
  for (const match of cleaned.matchAll(noteBodyEmailPattern)) {
    const suffix = (match[1] ?? "").toLowerCase();
    if (!nonEmailFileSuffixes.has(suffix)) {
      found.push({ kind: "email", value: match[0] });
    }
  }
  return found;
}

function strictSpansInRun(groups: readonly DigitGroup[]): Span[] {
  const spans: Span[] = [];
  let first = 0;
  while (first < groups.length) {
    let last: number | null = null;
    let digitCount = 0;
    for (let cursor = first; cursor < groups.length; cursor += 1) {
      digitCount += groups[cursor]?.digits.length ?? 0;
      if (digitCount > longestStrictPhoneDigits) break;
      if (digitCount >= shortestStrictPhoneDigits) last = cursor;
    }
    if (last === null) {
      first += 1;
      continue;
    }
    const start = groups[first]?.start ?? 0;
    spans.push({ start, end: groups[last]?.end ?? start });
    first = last + 1;
  }
  return spans;
}

function strictValues(text: string): ContactValue[] {
  const cleaned = blanked(text, [uuidPattern, isoDateTimePattern]);
  const found: ContactValue[] = [];
  for (const run of cleaned.matchAll(strictDigitRun)) {
    const plusPrefix = run[1] === "+";
    const groups = groupsOf(run[0], run.index);
    for (const span of strictSpansInRun(groups)) {
      const start =
        plusPrefix && span.start === groups[0]?.start ? run.index : span.start;
      found.push({
        kind: "phone",
        value: withBalancedOpeningBracket(text, start, span.end),
      });
    }
  }
  for (const match of cleaned.matchAll(strictEmailPattern)) {
    found.push({ kind: "email", value: match[0] });
  }
  return found;
}

export function contactValues(
  text: string,
  options: ContactValueOptions,
): readonly ContactValue[] {
  if (options.mode === "strict") return strictValues(text);
  return noteBodyValues(text, options.adapterPrefixes);
}
