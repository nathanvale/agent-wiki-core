import {
  addLocalDays,
  chapterWindowForKey,
  lastLocalDayOfWindowAfter,
} from "../../../shared/local-day/rules.ts";
import type { ParsedProvenanceWindow } from "../../section/provenance/rules.ts";
import type { ParsedChapterBlock } from "../../section/rules.ts";
import {
  type ChapterLength,
  type ChapterTitle,
  spanWindowLabelFor,
  windowLabelForWindow,
} from "../../section/title/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export type SummaryMatchFinding = {
  readonly kind: "summary-mismatch";
  readonly detail: string;
};

type CalendarBounds = {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
};

type ValidChapterTitle = Exclude<ChapterTitle, { readonly kind: "malformed" }>;

const quarterStartMonths = new Set([1, 4, 7, 10]);

function mismatch(detail: string): SummaryMatchFinding {
  return { kind: "summary-mismatch", detail };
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

function spanTitleMismatchFinding(
  heading: string,
  titleWindowLabel: string,
  windowText: string,
  expectedSpanLabel: string,
): SummaryMatchFinding {
  return mismatch(
    refusalLine({
      problem: `Chapter "${heading}" title ("${titleWindowLabel}") does not match span window ("${windowText}", expected "${expectedSpanLabel}").`,
      repair: `title the chapter "${expectedSpanLabel}".`,
    }),
  );
}

function nonCalendarApprovedWindowFinding(
  heading: string,
  window: ParsedProvenanceWindow,
): SummaryMatchFinding {
  const windowText = `${window.firstLocalDate} to ${window.lastLocalDate}`;
  const expectedSpanLabel = spanWindowLabelFor(
    window.firstLocalDate,
    window.lastLocalDate,
  );
  if (expectedSpanLabel !== null) {
    return mismatch(
      refusalLine({
        problem: `Chapter "${heading}" approved window ("${windowText}") is a span window requiring title "${expectedSpanLabel}".`,
        repair: `title the chapter "${expectedSpanLabel}".`,
      }),
    );
  }
  return mismatch(
    refusalLine({
      problem: `Chapter "${heading}" approved window ("${windowText}") is not one calendar month or quarter.`,
      repair:
        "set the provenance window to one complete calendar month or quarter.",
    }),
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
            refusalLine({
              problem: `Chapter "${heading}" draft window ("${windowText}") does not fit "${title.windowLabel}" (must end on or before ${expectedLast}).`,
              repair: "align the draft window with its chapter plan.",
            }),
          ),
        ]
      : [];
  }
  const expectedText = `${expected.firstLocalDate} to ${expected.lastLocalDate}`;
  return window.firstLocalDate !== expected.firstLocalDate ||
    window.lastLocalDate > expected.lastLocalDate
    ? [
        mismatch(
          refusalLine({
            problem: `Chapter "${heading}" draft window ("${windowText}") must start on ${expected.firstLocalDate} and end inside "${expectedText}" for "${title.windowLabel}".`,
            repair: `align the draft window with its calendar ${title.chapterLength}.`,
          }),
        ),
      ]
    : [];
}

function spanApprovedTitleWindowFindings(input: {
  readonly heading: string;
  readonly title: ValidChapterTitle;
  readonly window: ParsedProvenanceWindow;
  readonly windowText: string;
  readonly expectedLast: string;
  readonly startsOnCalendarBoundary: boolean;
  readonly expectedSpanLabel: string | null;
}): SummaryMatchFinding[] {
  const {
    heading,
    title,
    window,
    windowText,
    expectedLast,
    startsOnCalendarBoundary,
    expectedSpanLabel,
  } = input;
  if (!startsOnCalendarBoundary && window.lastLocalDate === expectedLast) {
    return [];
  }
  if (startsOnCalendarBoundary && window.lastLocalDate === expectedLast) {
    const expectedCalendarLabel = windowLabelForWindow(
      window,
      title.chapterLength === "month" ? "monthly" : "quarterly",
    );
    return [
      mismatch(
        refusalLine({
          problem: `Chapter "${heading}" title ("${title.windowLabel}") does not match calendar ${title.chapterLength} window ("${windowText}", expected "${expectedCalendarLabel}").`,
          repair: `title the chapter "${expectedCalendarLabel}".`,
        }),
      ),
    ];
  }
  if (expectedSpanLabel !== null && expectedSpanLabel !== title.windowLabel) {
    return [
      spanTitleMismatchFinding(
        heading,
        title.windowLabel,
        windowText,
        expectedSpanLabel,
      ),
    ];
  }
  return [
    mismatch(
      refusalLine({
        problem: `Chapter "${heading}" approved window ("${windowText}") does not match "${title.windowLabel}" (expected end ${expectedLast}).`,
        repair: `set the provenance window to end on "${expectedLast}".`,
      }),
    ),
  ];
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
        refusalLine({
          problem: `Chapter "${heading}" title ("${title.windowLabel}") does not match provenance window ("${windowText}", a calendar ${actualLength}).`,
          repair:
            "change the chapter title or provenance window so both name the same calendar month or quarter.",
        }),
      ),
    ];
  }
  const expectedSpanLabel = spanWindowLabelFor(
    window.firstLocalDate,
    window.lastLocalDate,
  );
  if (title.isSpan) {
    return spanApprovedTitleWindowFindings({
      heading,
      title,
      window,
      windowText,
      expectedLast,
      startsOnCalendarBoundary,
      expectedSpanLabel,
    });
  }
  if (expectedSpanLabel !== null) {
    return [
      spanTitleMismatchFinding(
        heading,
        title.windowLabel,
        windowText,
        expectedSpanLabel,
      ),
    ];
  }
  const expectedText = `${expected.firstLocalDate} to ${expected.lastLocalDate}`;
  return window.firstLocalDate !== expected.firstLocalDate ||
    window.lastLocalDate !== expected.lastLocalDate
    ? [
        mismatch(
          refusalLine({
            problem: `Chapter "${heading}" approved window ("${windowText}") is not the calendar ${title.chapterLength} "${expectedText}" for "${title.windowLabel}".`,
            repair: `set the provenance window to "${expectedText}".`,
          }),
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
        refusalLine({
          problem: `Chapter "${heading}" title key ("${title.key}") does not match provenance window first month ("${windowKey}").`,
          repair:
            "align the chapter title key with the provenance window's first month.",
        }),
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

export function titleAndWindowFindings(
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
