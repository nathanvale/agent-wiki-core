const monthLookup: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export const calendarWordSet: ReadonlySet<string> = new Set([
  ...Object.keys(monthLookup),
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "mon",
  "tue",
  "tues",
  "wed",
  "thu",
  "thur",
  "thurs",
  "fri",
  "sat",
  "sun",
]);

export const firstPersonWords: ReadonlySet<string> = new Set([
  "I",
  "I'm",
  "I've",
  "I'd",
  "I'll",
  "I’m",
  "I’ve",
  "I’d",
  "I’ll",
]);

const monthAlternation =
  "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";

export const isoDayPattern =
  /\b(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/g;
const isoMonthPattern = /\b(\d{4})-(0[1-9]|1[0-2])\b/g;
const dayMonthPattern = new RegExp(
  `\\b([1-9]|[12]\\d|3[01])\\s+(${monthAlternation})(?:\\s+(\\d{4}))?\\b`,
  "gi",
);
const monthDayPattern = new RegExp(
  `\\b(${monthAlternation})\\s+([1-9]|[12]\\d|3[01])(?:,?\\s+(\\d{4}))?\\b`,
  "gi",
);

export type DraftDateEntry = {
  readonly kind: "date";
  readonly raw: string;
  readonly start: number;
  readonly end: number;
  readonly isoYear: number | null;
  readonly month: number | null;
  readonly day: number | null;
};

export type HeldIsoDate = {
  readonly raw: string;
  readonly year: number;
  readonly month: number;
  readonly day: number;
};

export function isInsideSpan(
  start: number,
  end: number,
  spans: readonly { readonly start: number; readonly end: number }[],
): boolean {
  return spans.some((span) => start < span.end && end > span.start);
}

function extractIsoDates(text: string): DraftDateEntry[] {
  const found: DraftDateEntry[] = [];
  for (const matched of text.matchAll(isoDayPattern)) {
    const raw = matched[0];
    found.push({
      kind: "date",
      raw,
      start: matched.index,
      end: matched.index + raw.length,
      isoYear: Number.parseInt(matched[1] ?? "", 10),
      month: Number.parseInt(matched[2] ?? "", 10),
      day: Number.parseInt(matched[3] ?? "", 10),
    });
  }
  for (const matched of text.matchAll(isoMonthPattern)) {
    const raw = matched[0];
    const start = matched.index;
    const end = start + raw.length;
    if (isInsideSpan(start, end, found)) continue;
    found.push({
      kind: "date",
      raw,
      start,
      end,
      isoYear: Number.parseInt(matched[1] ?? "", 10),
      month: Number.parseInt(matched[2] ?? "", 10),
      day: null,
    });
  }
  return found;
}

function appendNamedMonthDates(input: {
  readonly text: string;
  readonly pattern: RegExp;
  readonly dayGroup: number;
  readonly monthGroup: number;
  readonly found: DraftDateEntry[];
}): void {
  for (const matched of input.text.matchAll(input.pattern)) {
    const raw = matched[0];
    const start = matched.index;
    const end = start + raw.length;
    if (isInsideSpan(start, end, input.found)) continue;
    const day = Number.parseInt(matched[input.dayGroup] ?? "", 10);
    const month =
      monthLookup[(matched[input.monthGroup] ?? "").toLowerCase()] ?? null;
    const isoYear =
      matched[3] === undefined ? null : Number.parseInt(matched[3], 10);
    input.found.push({ kind: "date", raw, start, end, isoYear, month, day });
  }
}

export function extractDates(text: string): readonly DraftDateEntry[] {
  const found = extractIsoDates(text);
  appendNamedMonthDates({
    text,
    pattern: dayMonthPattern,
    dayGroup: 1,
    monthGroup: 2,
    found,
  });
  appendNamedMonthDates({
    text,
    pattern: monthDayPattern,
    dayGroup: 2,
    monthGroup: 1,
    found,
  });
  return found;
}

function dayMonthMatchesCorpus(
  mention: DraftDateEntry,
  texts: readonly string[],
  isoDates: readonly HeldIsoDate[],
): boolean {
  const isoMatch = isoDates.some(
    (iso) =>
      iso.month === mention.month &&
      iso.day === mention.day &&
      (mention.isoYear === null || iso.year === mention.isoYear),
  );
  if (isoMatch) return true;
  return texts.some((text) =>
    extractDates(text).some(
      (candidate) =>
        candidate.month === mention.month &&
        candidate.day === mention.day &&
        (mention.isoYear === null ||
          candidate.isoYear === null ||
          candidate.isoYear === mention.isoYear),
    ),
  );
}

export function dateEntryInHeldText(
  mention: DraftDateEntry,
  texts: readonly string[],
  isoDates: readonly HeldIsoDate[],
): boolean {
  const lowerRaw = mention.raw.toLowerCase();
  if (texts.some((text) => text.toLowerCase().includes(lowerRaw))) {
    return true;
  }
  if (mention.month !== null && mention.day !== null) {
    return dayMonthMatchesCorpus(mention, texts, isoDates);
  }
  if (
    mention.isoYear !== null &&
    mention.month !== null &&
    mention.day === null
  ) {
    return isoDates.some(
      (iso) => iso.year === mention.isoYear && iso.month === mention.month,
    );
  }
  return false;
}
