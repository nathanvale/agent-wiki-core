import {
  addLocalDays,
  chapterWindowForKey,
  lastLocalDayOfWindowAfter,
} from "../../shared/local-day/rules.ts";
import type {
  ParsedProvenance,
  ParsedProvenanceWindow,
} from "../section/provenance/rules.ts";
import type { ParsedChapterBlock } from "../section/rules.ts";
import type {
  CountedKindEntry,
  ParsedCountedSummary,
  ParsedSummaryLine,
} from "../section/summary-line/rules.ts";
import type { ChapterLength, ChapterTitle } from "../section/title/rules.ts";

type SummaryMatchFinding = {
  readonly kind: "summary-mismatch";
  readonly detail: string;
};

type CalendarBounds = {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
};

type ValidSummaryLine = Extract<ParsedSummaryLine, { readonly ok: true }>;
type ValidChapterTitle = Exclude<ChapterTitle, { readonly kind: "malformed" }>;

const maxNamedCountedKinds = 3;
const quarterStartMonths = new Set([1, 4, 7, 10]);

function mismatch(detail: string): SummaryMatchFinding {
  return { kind: "summary-mismatch", detail };
}

function formatKindList(kinds: readonly CountedKindEntry[]): string {
  if (kinds.length === 0) return "no messages";
  return kinds
    .map((entry) => `${String(entry.count)} ${entry.name}`)
    .join(", ");
}

function formatCountedPart(part: ParsedCountedSummary): string {
  const head = formatKindList(part.kinds);
  return part.otherCount > 0
    ? `${head} and ${String(part.otherCount)} other`
    : head;
}

function formatGapCount(count: number): string {
  if (count === 0) return "no gaps (0)";
  if (count === 1) return "1 gap (1)";
  return `${String(count)} gaps (${String(count)})`;
}

function expectedCountedPart(
  counted: readonly CountedKindEntry[],
): ParsedCountedSummary {
  if (counted.length <= maxNamedCountedKinds) {
    return { kinds: counted, otherCount: 0 };
  }
  const otherCount = counted
    .slice(maxNamedCountedKinds)
    .reduce((total, entry) => total + entry.count, 0);
  return { kinds: counted.slice(0, maxNamedCountedKinds), otherCount };
}

function sameKindsExactly(
  left: readonly CountedKindEntry[],
  right: readonly CountedKindEntry[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every(
    (entry, index) =>
      entry.count === right[index]?.count && entry.name === right[index]?.name,
  );
}

function isKindOrderPermutation(
  left: readonly CountedKindEntry[],
  right: readonly CountedKindEntry[],
): boolean {
  if (left.length !== right.length) return false;
  const sortKey = (entry: CountedKindEntry): string =>
    `${entry.name}\u0000${String(entry.count)}`;
  const leftKeys = left.map(sortKey).toSorted();
  const rightKeys = right.map(sortKey).toSorted();
  return leftKeys.every((key, index) => key === rightKeys[index]);
}

function missingCountedPartFindings(
  heading: string,
  provenanceCounted: readonly CountedKindEntry[] | null,
  hasGapsPart: boolean,
): SummaryMatchFinding[] {
  const expectedText =
    provenanceCounted === null
      ? "the recorded counted part"
      : formatCountedPart(expectedCountedPart(provenanceCounted));
  const repair = hasGapsPart
    ? `Repair: include "${expectedText}" in the summary line.`
    : `Repair: include "${expectedText}" and the gaps part in the summary line.`;
  return [
    mismatch(
      `Chapter "${heading}" summary line omits the counted part (summary line has none; provenance fields expect "${expectedText}"). ${repair}`,
    ),
  ];
}

function missingGapsPartFindings(
  heading: string,
  provenanceGapCount: number | null,
): SummaryMatchFinding[] {
  const expectedText =
    provenanceGapCount === null
      ? "the recorded gaps part"
      : formatGapCount(provenanceGapCount);
  return [
    mismatch(
      `Chapter "${heading}" summary line omits the gaps part (summary line has none; provenance fields expect "${expectedText}"). Repair: include the gaps part matching provenance coverage gaps in the summary line.`,
    ),
  ];
}

function compareNamedKinds(
  heading: string,
  actual: readonly CountedKindEntry[],
  expected: readonly CountedKindEntry[],
): SummaryMatchFinding[] {
  if (sameKindsExactly(actual, expected)) return [];
  if (isKindOrderPermutation(actual, expected)) {
    return [
      mismatch(
        `Chapter "${heading}" summary line kind order ("${formatKindList(actual)}") does not match provenance counted order ("${formatKindList(expected)}"). Repair: order the summary line's kinds to match the provenance counted field.`,
      ),
    ];
  }
  const findings: SummaryMatchFinding[] = [];
  for (let index = 0; index < actual.length; index += 1) {
    const actualEntry = actual[index];
    const expectedEntry = expected[index];
    if (actualEntry === undefined || expectedEntry === undefined) continue;
    if (
      actualEntry.name === expectedEntry.name &&
      actualEntry.count !== expectedEntry.count
    ) {
      findings.push(
        mismatch(
          `Chapter "${heading}" summary line count ("${String(actualEntry.count)} ${actualEntry.name}") does not match provenance counted ("${String(expectedEntry.count)} ${expectedEntry.name}"). Repair: update the summary line count to match the provenance counted field.`,
        ),
      );
    } else if (
      actualEntry.count === expectedEntry.count &&
      actualEntry.name !== expectedEntry.name
    ) {
      findings.push(
        mismatch(
          `Chapter "${heading}" summary line count name ("${actualEntry.name}") does not match provenance counted name ("${expectedEntry.name}"). Repair: update the summary line count name to match the provenance counted field.`,
        ),
      );
    } else if (
      actualEntry.count !== expectedEntry.count ||
      actualEntry.name !== expectedEntry.name
    ) {
      findings.push(
        mismatch(
          `Chapter "${heading}" summary line counted entry ("${String(actualEntry.count)} ${actualEntry.name}") does not match provenance counted entry ("${String(expectedEntry.count)} ${expectedEntry.name}"). Repair: update the summary line counted part to match the provenance counted field.`,
        ),
      );
    }
  }
  return findings;
}

function compareCountedParts(
  heading: string,
  actual: ParsedCountedSummary,
  provenanceCounted: readonly CountedKindEntry[],
): SummaryMatchFinding[] {
  const expected = expectedCountedPart(provenanceCounted);
  if (actual.kinds.length !== expected.kinds.length) {
    return [
      mismatch(
        `Chapter "${heading}" summary line counted part ("${formatCountedPart(actual)}") does not match provenance counted ("${formatCountedPart(expected)}"). Repair: update the summary line counted part to "${formatCountedPart(expected)}".`,
      ),
    ];
  }
  const findings = compareNamedKinds(heading, actual.kinds, expected.kinds);
  if (actual.otherCount !== expected.otherCount) {
    findings.push(
      mismatch(
        `Chapter "${heading}" summary line "other" sum (${String(actual.otherCount)}) does not match provenance counted remainder (${String(expected.otherCount)}). Repair: update the summary line "other" count to match the sum of the remaining provenance kinds.`,
      ),
    );
  }
  return findings;
}

function dateFindings(
  heading: string,
  summaryLine: ValidSummaryLine,
  window: ParsedProvenanceWindow,
): SummaryMatchFinding[] {
  const findings: SummaryMatchFinding[] = [];
  if (summaryLine.firstLocalDate !== window.firstLocalDate) {
    findings.push(
      mismatch(
        `Chapter "${heading}" summary line first date (${summaryLine.firstLocalDate}) does not match provenance window first date (${window.firstLocalDate}). Repair: update the summary line or provenance window so both name the same first local day.`,
      ),
    );
  }
  if (summaryLine.lastLocalDate !== window.lastLocalDate) {
    findings.push(
      mismatch(
        `Chapter "${heading}" summary line last date (${summaryLine.lastLocalDate}) does not match provenance window last date (${window.lastLocalDate}). Repair: update the summary line or provenance window so both name the same last local day.`,
      ),
    );
  }
  return findings;
}

function summaryLineFindings(
  block: ParsedChapterBlock,
  summaryLine: ValidSummaryLine,
  provenance: ParsedProvenance,
): SummaryMatchFinding[] {
  const findings: SummaryMatchFinding[] = [];
  if (provenance.window !== null) {
    findings.push(
      ...dateFindings(block.heading, summaryLine, provenance.window),
    );
  }
  if (summaryLine.counted === null) {
    findings.push(
      ...missingCountedPartFindings(
        block.heading,
        provenance.counted,
        summaryLine.gapCount !== null,
      ),
    );
  } else if (provenance.counted !== null) {
    findings.push(
      ...compareCountedParts(
        block.heading,
        summaryLine.counted,
        provenance.counted,
      ),
    );
  }
  if (summaryLine.gapCount === null) {
    if (summaryLine.counted !== null) {
      findings.push(
        ...missingGapsPartFindings(block.heading, provenance.coverageGapCount),
      );
    }
  } else if (
    provenance.coverageGapCount !== null &&
    summaryLine.gapCount !== provenance.coverageGapCount
  ) {
    findings.push(
      mismatch(
        `Chapter "${block.heading}" summary line gap count (${formatGapCount(summaryLine.gapCount)}) does not match provenance coverage gaps (${formatGapCount(provenance.coverageGapCount)}). Repair: update the summary line gaps part to match the number of coverage gap entries.`,
      ),
    );
  }
  if (
    !block.isDraft &&
    summaryLine.attribution !== null &&
    provenance.attribution !== null &&
    summaryLine.attribution !== provenance.attribution
  ) {
    findings.push(
      mismatch(
        `Chapter "${block.heading}" summary line attribution ("${summaryLine.attribution}") does not match provenance approved attribution ("${provenance.attribution}"). Repair: update the summary line or provenance approved field so both name the same attribution.`,
      ),
    );
  }
  return findings;
}

function calendarBoundsFor(
  key: string,
  chapterLength: ChapterLength,
): CalendarBounds {
  return chapterWindowForKey(
    key,
    chapterLength === "quarter" ? "quarterly" : "monthly",
  );
}

function classifyCalendarWindow(
  window: ParsedProvenanceWindow,
): ChapterLength | null {
  const key = window.firstLocalDate.slice(0, 7);
  if (window.firstLocalDate !== `${key}-01`) return null;
  if (
    window.lastLocalDate === chapterWindowForKey(key, "monthly").lastLocalDate
  ) {
    return "month";
  }
  const startMonth = Number.parseInt(key.slice(5, 7), 10);
  if (
    quarterStartMonths.has(startMonth) &&
    window.lastLocalDate === chapterWindowForKey(key, "quarterly").lastLocalDate
  ) {
    return "quarter";
  }
  return null;
}

function isCalendarWindowStart(
  localDay: string,
  chapterLength: ChapterLength,
): boolean {
  if (!localDay.endsWith("-01")) return false;
  if (chapterLength === "month") return true;
  const month = Number.parseInt(localDay.slice(5, 7), 10);
  return quarterStartMonths.has(month);
}

function nonCalendarApprovedWindowFinding(
  heading: string,
  window: ParsedProvenanceWindow,
): SummaryMatchFinding {
  return mismatch(
    `Chapter "${heading}" approved window ("${window.firstLocalDate} to ${window.lastLocalDate}") is not one calendar month or quarter. Repair: set the provenance window to one complete calendar month or quarter.`,
  );
}

function draftTitleWindowFindings(
  heading: string,
  title: ValidChapterTitle,
  window: ParsedProvenanceWindow,
  expected: CalendarBounds,
  expectedLast: string,
  startsOnCalendarBoundary: boolean,
): SummaryMatchFinding[] {
  const windowText = `${window.firstLocalDate} to ${window.lastLocalDate}`;
  if (title.isSpan) {
    return startsOnCalendarBoundary || window.lastLocalDate > expectedLast
      ? [
          mismatch(
            `Chapter "${heading}" draft window ("${windowText}") does not fit "${title.windowLabel}" (must end on or before ${expectedLast}). Repair: align the draft window with its chapter plan.`,
          ),
        ]
      : [];
  }
  const expectedText = `${expected.firstLocalDate} to ${expected.lastLocalDate}`;
  return window.firstLocalDate !== expected.firstLocalDate ||
    window.lastLocalDate > expected.lastLocalDate
    ? [
        mismatch(
          `Chapter "${heading}" draft window ("${windowText}") must start on ${expected.firstLocalDate} and end inside "${expectedText}" for "${title.windowLabel}". Repair: align the draft window with its calendar ${title.chapterLength}.`,
        ),
      ]
    : [];
}

function approvedTitleWindowFindings(
  heading: string,
  title: ValidChapterTitle,
  window: ParsedProvenanceWindow,
  expected: CalendarBounds,
  expectedLast: string,
  startsOnCalendarBoundary: boolean,
): SummaryMatchFinding[] {
  const windowText = `${window.firstLocalDate} to ${window.lastLocalDate}`;
  const actualLength = classifyCalendarWindow(window);
  if (actualLength !== null && actualLength !== title.chapterLength) {
    return [
      mismatch(
        `Chapter "${heading}" title ("${title.windowLabel}") does not match provenance window ("${windowText}", a calendar ${actualLength}). Repair: change the chapter title or provenance window so both name the same calendar month or quarter.`,
      ),
    ];
  }
  if (title.isSpan) {
    return startsOnCalendarBoundary || window.lastLocalDate !== expectedLast
      ? [
          mismatch(
            `Chapter "${heading}" approved window ("${windowText}") does not match "${title.windowLabel}" (expected end ${expectedLast}). Repair: set the provenance window to end on "${expectedLast}".`,
          ),
        ]
      : [];
  }
  if (!startsOnCalendarBoundary && window.lastLocalDate === expectedLast) {
    return [];
  }
  const expectedText = `${expected.firstLocalDate} to ${expected.lastLocalDate}`;
  return window.firstLocalDate !== expected.firstLocalDate ||
    window.lastLocalDate !== expected.lastLocalDate
    ? [
        mismatch(
          `Chapter "${heading}" approved window ("${windowText}") is not the calendar ${title.chapterLength} "${expectedText}" for "${title.windowLabel}". Repair: set the provenance window to "${expectedText}".`,
        ),
      ]
    : [];
}

function validTitleWindowFindings(
  heading: string,
  title: ValidChapterTitle,
  isDraft: boolean,
  window: ParsedProvenanceWindow,
): SummaryMatchFinding[] {
  const windowKey = window.firstLocalDate.slice(0, 7);
  if (title.key !== windowKey) {
    const findings: SummaryMatchFinding[] = [
      mismatch(
        `Chapter "${heading}" title key ("${title.key}") does not match provenance window first month ("${windowKey}"). Repair: align the chapter title key with the provenance window's first month.`,
      ),
    ];
    if (!isDraft && classifyCalendarWindow(window) === null) {
      findings.push(nonCalendarApprovedWindowFinding(heading, window));
    }
    return findings;
  }

  const lengthSetting =
    title.chapterLength === "month" ? "monthly" : "quarterly";
  const expected = calendarBoundsFor(title.key, title.chapterLength);
  const startsOnCalendarBoundary = isCalendarWindowStart(
    window.firstLocalDate,
    title.chapterLength,
  );
  const expectedLast = lastLocalDayOfWindowAfter(
    addLocalDays(window.firstLocalDate, -1),
    lengthSetting,
  );

  return isDraft
    ? draftTitleWindowFindings(
        heading,
        title,
        window,
        expected,
        expectedLast,
        startsOnCalendarBoundary,
      )
    : approvedTitleWindowFindings(
        heading,
        title,
        window,
        expected,
        expectedLast,
        startsOnCalendarBoundary,
      );
}

function titleAndWindowFindings(
  block: ParsedChapterBlock,
  window: ParsedProvenanceWindow,
): SummaryMatchFinding[] {
  if (block.title.kind === "malformed") {
    return !block.isDraft && classifyCalendarWindow(window) === null
      ? [nonCalendarApprovedWindowFinding(block.heading, window)]
      : [];
  }
  return validTitleWindowFindings(
    block.heading,
    block.title,
    block.isDraft,
    window,
  );
}

export function summaryMatchFindingsForChapter(
  block: ParsedChapterBlock,
): SummaryMatchFinding[] {
  if (block.entry === null || block.provenance === null) return [];
  const findings: SummaryMatchFinding[] = [];
  if (block.summaryLine !== null && block.summaryLine.ok) {
    findings.push(
      ...summaryLineFindings(block, block.summaryLine, block.provenance),
    );
  }
  if (block.provenance.window !== null) {
    findings.push(...titleAndWindowFindings(block, block.provenance.window));
  }
  return findings;
}
