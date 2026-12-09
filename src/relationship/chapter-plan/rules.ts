import type { SectionRead } from "../../note-surface/rules.ts";
import {
  addLocalDays,
  chapterWindowForLocalDay,
  daysBetweenLocalDays,
  lastLocalDayOfWindowAfter,
} from "../../shared/local-day/rules.ts";
import { textOrder } from "../../shared/text/rules.ts";
import { recordChapterKeysForSection } from "../chapter-keys/rules.ts";
import type {
  ChapterWindowSpan,
  ParsedProvenanceWindow,
} from "../section/provenance/fields/rules.ts";
import { parseChapterProvenance } from "../section/provenance/rules.ts";
import { recordedClaimEvidenceOf } from "../section/rules.ts";
import type {
  ParsedChapterBlock,
  ParsedRelationshipSection,
} from "../section/rules.ts";
import { chapterKeyOf, windowLabelForWindow } from "../section/title/rules.ts";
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

export type ApprovedChapterWindow = {
  readonly chapterKey: string;
  readonly window: ChapterWindowSpan;
  readonly readThrough: number | null;
};

function approvedChapterOf(
  block: ParsedChapterBlock,
): ApprovedChapterWindow | null {
  if (block.isDraft) return null;
  if (block.entry !== null) {
    if (block.provenance?.approved !== true) return null;
    const provenanceWindow = block.provenance.window;
    return provenanceWindow === null
      ? null
      : {
          chapterKey:
            block.title.key ?? provenanceWindow.firstLocalDate.slice(0, 7),
          window: {
            firstLocalDate: provenanceWindow.firstLocalDate,
            lastLocalDate: provenanceWindow.lastLocalDate,
          },
          readThrough: block.provenance.readThrough,
        };
  }
  if (block.summaryLine !== null && block.summaryLine.ok) {
    return {
      chapterKey:
        block.title.key ?? block.summaryLine.firstLocalDate.slice(0, 7),
      window: {
        firstLocalDate: block.summaryLine.firstLocalDate,
        lastLocalDate: block.summaryLine.lastLocalDate,
      },
      readThrough: null,
    };
  }
  return null;
}

function foldedApprovedChaptersOf(
  parsed: ParsedRelationshipSection,
  leftNote: SectionRead["leftNote"],
): readonly ApprovedChapterWindow[] {
  if (leftNote.length === 0) return [];
  const foldedKeys = recordChapterKeysForSection(parsed).volumeByFoldedKey;
  if (foldedKeys.size === 0) return [];
  const chapters: ApprovedChapterWindow[] = [];
  for (const left of leftNote) {
    const chapterKey = chapterKeyOf(left.key);
    if (chapterKey === null || !foldedKeys.has(chapterKey)) continue;
    const provenance = parseChapterProvenance(left.entry.fields, false);
    if (!provenance.approved || provenance.window === null) continue;
    chapters.push({
      chapterKey,
      window: {
        firstLocalDate: provenance.window.firstLocalDate,
        lastLocalDate: provenance.window.lastLocalDate,
      },
      readThrough: provenance.readThrough,
    });
  }
  return chapters;
}

export function approvedChaptersOf(
  parsed: ParsedRelationshipSection,
  leftNote: SectionRead["leftNote"] = [],
): readonly ApprovedChapterWindow[] {
  const chapters: ApprovedChapterWindow[] = [];
  for (const block of parsed.blocks) {
    if (block.kind !== "chapter") continue;
    const candidate = approvedChapterOf(block);
    if (candidate !== null) {
      chapters.push(candidate);
    }
  }
  chapters.push(...foldedApprovedChaptersOf(parsed, leftNote));
  return chapters;
}

export type DanglingLocatorChapter = {
  readonly chapterKey: string;
  readonly count: number;
};

function addDanglingLocatorsFromBlock(
  block: ParsedChapterBlock,
  eligibleLocators: ReadonlySet<string>,
  byChapter: Map<string, Set<string>>,
): void {
  if (block.isDraft || block.entry === null) return;
  if (block.provenance?.approved !== true) return;
  const chapterKey =
    block.title.key ?? block.provenance.window?.firstLocalDate.slice(0, 7);
  const claimEvidence = recordedClaimEvidenceOf(block);
  if (chapterKey === undefined || claimEvidence === null) return;
  for (const entries of claimEvidence.values()) {
    for (const entry of entries) {
      if (entry.kind !== "locator" || eligibleLocators.has(entry.raw)) continue;
      const set = byChapter.get(chapterKey) ?? new Set<string>();
      set.add(entry.raw);
      byChapter.set(chapterKey, set);
    }
  }
}

export function danglingLocatorsFor(
  parsed: ParsedRelationshipSection,
  eligibleLocators: ReadonlySet<string>,
): readonly DanglingLocatorChapter[] {
  const byChapter = new Map<string, Set<string>>();
  for (const block of parsed.blocks) {
    if (block.kind === "chapter") {
      addDanglingLocatorsFromBlock(block, eligibleLocators, byChapter);
    }
  }
  return [...byChapter.entries()]
    .map(([chapterKey, locators]) => ({ chapterKey, count: locators.size }))
    .toSorted((left, right) => textOrder(left.chapterKey, right.chapterKey));
}

export function lastApprovedChapter(
  parsed: ParsedRelationshipSection,
  leftNote: SectionRead["leftNote"] = [],
): ApprovedChapterWindow | null {
  let latest: ApprovedChapterWindow | null = null;
  for (const candidate of approvedChaptersOf(parsed, leftNote)) {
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
