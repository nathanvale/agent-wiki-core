import {
  addLocalDays,
  chapterWindowForLocalDay,
  daysBetweenLocalDays,
  lastLocalDayOfWindowAfter,
} from "../../shared/local-day/rules.ts";
import type {
  ChapterWindowSpan,
  ParsedProvenanceWindow,
} from "../section/provenance/fields/rules.ts";
import type {
  ParsedChapterBlock,
  ParsedRelationshipSection,
} from "../section/rules.ts";
import { windowLabelForWindow } from "../section/title/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";

const lookbackDays = 183;

type ChapterLengthSetting = NonNullable<RelationshipSettings["chapterLength"]>;

export type ChapterPlanWindow = {
  readonly window: ParsedProvenanceWindow;
  readonly chapterKey: string;
  readonly windowLabel: string;
  readonly due: boolean;
  readonly dueOn: string;
  readonly chapterLength: ChapterLengthSetting;
  readonly skippedSpan: ChapterWindowSpan | null;
};

function firstCalendarWindowAfter(
  previousLastLocalDate: string,
  chapterLength: ChapterLengthSetting,
): ChapterWindowSpan {
  return {
    firstLocalDate: addLocalDays(previousLastLocalDate, 1),
    lastLocalDate: lastLocalDayOfWindowAfter(
      previousLastLocalDate,
      chapterLength,
    ),
  };
}

function earliestWindowWithinLookback(
  today: string,
  chapterLength: ChapterLengthSetting,
): ChapterWindowSpan {
  const earliestAllowedEnd = addLocalDays(today, -lookbackDays);
  return chapterWindowForLocalDay(earliestAllowedEnd, chapterLength);
}

type LatestApprovedChapter = {
  readonly window: ChapterWindowSpan;
  readonly readThrough: number | null;
};

function approvedChapterOf(
  block: ParsedChapterBlock,
): LatestApprovedChapter | null {
  if (block.isDraft) return null;
  if (block.entry !== null) {
    if (block.provenance?.approved !== true) return null;
    const provenanceWindow = block.provenance.window;
    return provenanceWindow === null
      ? null
      : {
          window: {
            firstLocalDate: provenanceWindow.firstLocalDate,
            lastLocalDate: provenanceWindow.lastLocalDate,
          },
          readThrough: block.provenance.readThrough,
        };
  }
  if (block.summaryLine !== null && block.summaryLine.ok) {
    return {
      window: {
        firstLocalDate: block.summaryLine.firstLocalDate,
        lastLocalDate: block.summaryLine.lastLocalDate,
      },
      readThrough: null,
    };
  }
  return null;
}

export function lastApprovedChapter(
  parsed: ParsedRelationshipSection,
): LatestApprovedChapter | null {
  let latest: LatestApprovedChapter | null = null;
  for (const block of parsed.blocks) {
    if (block.kind !== "chapter") continue;
    const candidate = approvedChapterOf(block);
    if (candidate === null) continue;
    if (
      latest === null ||
      candidate.window.lastLocalDate > latest.window.lastLocalDate ||
      (candidate.window.lastLocalDate === latest.window.lastLocalDate &&
        candidate.window.firstLocalDate > latest.window.firstLocalDate)
    ) {
      latest = candidate;
    }
  }
  return latest;
}

export function planChapterWindow(input: {
  readonly today: string;
  readonly timeZone: string;
  readonly chapterLength: ChapterLengthSetting;
  readonly latestApprovedWindow: ChapterWindowSpan | null;
}): ChapterPlanWindow {
  const { today, timeZone, chapterLength, latestApprovedWindow } = input;
  let chapterWindow: ChapterWindowSpan;
  let skippedSpan: ChapterWindowSpan | null = null;

  if (latestApprovedWindow === null) {
    chapterWindow = earliestWindowWithinLookback(today, chapterLength);
  } else {
    const candidate = firstCalendarWindowAfter(
      latestApprovedWindow.lastLocalDate,
      chapterLength,
    );
    if (daysBetweenLocalDays(candidate.lastLocalDate, today) > lookbackDays) {
      chapterWindow = earliestWindowWithinLookback(today, chapterLength);
      skippedSpan = {
        firstLocalDate: addLocalDays(latestApprovedWindow.lastLocalDate, 1),
        lastLocalDate: addLocalDays(chapterWindow.firstLocalDate, -1),
      };
    } else {
      chapterWindow = candidate;
    }
  }

  const due = chapterWindow.lastLocalDate < today;
  const dueOn = addLocalDays(chapterWindow.lastLocalDate, 1);
  const effectiveLastLocalDate = due
    ? chapterWindow.lastLocalDate
    : today < chapterWindow.firstLocalDate
      ? chapterWindow.firstLocalDate
      : today;

  return {
    window: {
      firstLocalDate: chapterWindow.firstLocalDate,
      lastLocalDate: effectiveLastLocalDate,
      timeZone,
    },
    chapterKey: chapterWindow.firstLocalDate.slice(0, 7),
    windowLabel: windowLabelForWindow(chapterWindow, chapterLength),
    due,
    dueOn,
    chapterLength,
    skippedSpan,
  };
}

function readRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

function readStringField(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

export function chapterPlanPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = readRecord(envelope.result.data);
  if (data === null) return [];
  const window = readRecord(data["window"]);
  if (window === null) return [];
  const firstLocalDate = readStringField(window, "firstLocalDate");
  const lastLocalDate = readStringField(window, "lastLocalDate");
  const timeZone = readStringField(window, "timeZone");
  const chapterKey = readStringField(data, "chapterKey");
  const windowLabel = readStringField(data, "windowLabel");
  const chapterLength = readStringField(data, "chapterLength");
  const cutoff = readStringField(data, "cutoff");
  const dueOn = readStringField(data, "dueOn");
  const due = typeof data["due"] === "boolean" ? data["due"] : null;
  if (
    firstLocalDate === null ||
    lastLocalDate === null ||
    timeZone === null ||
    chapterKey === null ||
    windowLabel === null ||
    chapterLength === null ||
    cutoff === null ||
    dueOn === null ||
    due === null
  ) {
    return [];
  }
  const lines = [
    `Window: ${firstLocalDate} to ${lastLocalDate} (${timeZone}) [${chapterKey}, ${chapterLength}]`,
    `Cutoff: ${cutoff}`,
    due ? "Status: due" : `Status: not due (closes ${dueOn})`,
    `Window label: ${windowLabel}`,
  ];
  const summaryStem = readStringField(data, "summaryStem");
  if (summaryStem !== null) {
    lines.push(`Summary stem: ${summaryStem}`);
  }
  const provenanceStem = readStringField(data, "provenanceStem");
  if (provenanceStem !== null) {
    lines.push(`Provenance stem: ${provenanceStem}`);
  }
  const skipped = readRecord(data["skippedSpan"]);
  if (skipped !== null) {
    const skippedFirst = readStringField(skipped, "firstLocalDate");
    const skippedLast = readStringField(skipped, "lastLocalDate");
    if (skippedFirst !== null && skippedLast !== null) {
      lines.push(`Skipped span: ${skippedFirst} to ${skippedLast}`);
    }
  }
  return lines;
}
