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
import { recordedClaimEvidenceOf } from "../section/rules.ts";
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

type ApprovedChapterWindow = {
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

export function approvedChaptersOf(
  parsed: ParsedRelationshipSection,
): readonly ApprovedChapterWindow[] {
  const chapters: ApprovedChapterWindow[] = [];
  for (const block of parsed.blocks) {
    if (block.kind !== "chapter") continue;
    const candidate = approvedChapterOf(block);
    if (candidate !== null) {
      chapters.push(candidate);
    }
  }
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
    .toSorted((left, right) =>
      left.chapterKey < right.chapterKey
        ? -1
        : left.chapterKey > right.chapterKey
          ? 1
          : 0,
    );
}

export function lastApprovedChapter(
  parsed: ParsedRelationshipSection,
): ApprovedChapterWindow | null {
  let latest: ApprovedChapterWindow | null = null;
  for (const candidate of approvedChaptersOf(parsed)) {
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

function skippedSpanPlainLines(value: unknown): readonly string[] {
  const skipped = readRecord(value);
  if (skipped === null) return [];
  const skippedFirst = readStringField(skipped, "firstLocalDate");
  const skippedLast = readStringField(skipped, "lastLocalDate");
  if (skippedFirst === null || skippedLast === null) return [];
  return [`Skipped span: ${skippedFirst} to ${skippedLast}`];
}

function plainRecordSection(
  heading: string,
  value: unknown,
  formatEntry: (entry: Record<string, unknown>) => string | null,
): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const formatted: string[] = [];
  for (const raw of value) {
    const entry = readRecord(raw);
    if (entry === null) continue;
    const line = formatEntry(entry);
    if (line !== null) {
      formatted.push(line);
    }
  }
  return formatted.length === 0 ? [] : [heading, ...formatted];
}

function coverageGapPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Coverage gaps:", value, (entry) => {
    const source = readStringField(entry, "source");
    const firstLocalDate = readStringField(entry, "firstLocalDate");
    const lastLocalDate = readStringField(entry, "lastLocalDate");
    if (source === null || firstLocalDate === null || lastLocalDate === null) {
      return null;
    }
    const span =
      firstLocalDate === lastLocalDate
        ? firstLocalDate
        : `${firstLocalDate} to ${lastLocalDate}`;
    return `- ${source}: ${span}`;
  });
}

function earlierChapterPlainLines(value: unknown): readonly string[] {
  return plainRecordSection(
    "Reflections for earlier chapters:",
    value,
    (entry) => {
      const entryKey = readStringField(entry, "chapterKey");
      const entryDay = readStringField(entry, "localDay");
      const entryLocator = readStringField(entry, "locator");
      if (entryKey === null || entryDay === null || entryLocator === null) {
        return null;
      }
      return `- ${entryKey} (${entryDay}): ${entryLocator}`;
    },
  );
}

function danglingLocatorPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Dangling locators:", value, (entry) => {
    const chapterKey = readStringField(entry, "chapterKey");
    const count =
      typeof entry["count"] === "number" && Number.isInteger(entry["count"])
        ? entry["count"]
        : null;
    if (chapterKey === null || count === null) return null;
    return `- ${chapterKey}: ${String(count)} dangling locator${count === 1 ? "" : "s"}`;
  });
}

function questionPlainLines(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length === 0) return [];
  const formatted: string[] = [];
  for (const question of value) {
    if (typeof question === "string") {
      formatted.push(`- ${question}`);
    }
  }
  return formatted.length === 0 ? [] : ["Questions:", ...formatted];
}

function readPlainHeader(data: Record<string, unknown>): {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
  readonly timeZone: string;
  readonly chapterKey: string;
  readonly windowLabel: string;
  readonly chapterLength: string;
  readonly cutoff: string;
  readonly dueOn: string;
  readonly due: boolean;
} | null {
  const window = readRecord(data["window"]);
  if (window === null) return null;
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
    return null;
  }
  return {
    firstLocalDate,
    lastLocalDate,
    timeZone,
    chapterKey,
    windowLabel,
    chapterLength,
    cutoff,
    dueOn,
    due,
  };
}

function draftFindingPlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Draft findings:", value, (entry) => {
    const check = readStringField(entry, "check");
    const kind = readStringField(entry, "kind");
    const detail = readStringField(entry, "detail");
    const line = typeof entry["line"] === "number" ? entry["line"] : null;
    if (check === null || kind === null || detail === null || line === null) {
      return null;
    }
    return `- line ${String(line)} [${check}/${kind}]: ${detail}`;
  });
}

function draftChangedLinePlainLines(value: unknown): readonly string[] {
  return plainRecordSection("Changed lines:", value, (entry) => {
    const kind = readStringField(entry, "kind");
    const text = readStringField(entry, "text");
    if (kind === null || text === null) return null;
    if (kind === "removed") {
      return `- removed: ${text}`;
    }
    if (kind === "added") {
      const line = typeof entry["line"] === "number" ? entry["line"] : null;
      return line === null ? null : `- added (line ${String(line)}): ${text}`;
    }
    return null;
  });
}

function draftSummaryPlainLines(value: unknown): readonly string[] {
  const summary = readRecord(value);
  if (summary === null) return [];
  const status = readStringField(summary, "status");
  if (status === "unchanged") {
    return ["Summary: summary unchanged"];
  }
  if (status === "changed") {
    const current = readStringField(summary, "current") ?? "(none)";
    const proposed = readStringField(summary, "proposed");
    if (proposed === null) return [];
    return [`Summary (current): ${current}`, `Summary (proposed): ${proposed}`];
  }
  return [];
}

function draftClosingPlainLine(
  draft: Record<string, unknown>,
): readonly string[] {
  const status = readStringField(draft, "status");
  if (status === "awaiting-approval") {
    return ["Draft awaits the owner's approval."];
  }
  if (status === "findings") {
    const rawFindings = draft["findings"];
    const count = Array.isArray(rawFindings) ? rawFindings.length : 0;
    return [
      `Draft has ${String(count)} finding${count === 1 ? "" : "s"} remaining.`,
    ];
  }
  return [];
}

function draftPlainLines(
  value: unknown,
  header: { readonly due: boolean; readonly dueOn: string },
): readonly string[] {
  const draft = readRecord(value);
  if (draft === null) return [];
  return [
    ...(header.due
      ? []
      : [
          `Chapter is not due; first due day is ${header.dueOn}. Only other blocks may change.`,
        ]),
    ...draftFindingPlainLines(draft["findings"]),
    ...draftChangedLinePlainLines(draft["changedLines"]),
    ...draftSummaryPlainLines(draft["proposedSummary"]),
    ...draftClosingPlainLine(draft),
  ];
}

export function chapterPlanPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = readRecord(envelope.result.data);
  if (data === null) return [];
  const header = readPlainHeader(data);
  if (header === null) return [];
  const lines = [
    `Window: ${header.firstLocalDate} to ${header.lastLocalDate} (${header.timeZone}) [${header.chapterKey}, ${header.chapterLength}]`,
    `Cutoff: ${header.cutoff}`,
    header.due ? "Status: due" : `Status: not due (due on ${header.dueOn})`,
    `Window label: ${header.windowLabel}`,
  ];
  const summaryStem = readStringField(data, "summaryStem");
  if (summaryStem !== null) {
    lines.push(`Summary stem: ${summaryStem}`);
  }
  const provenanceStem = readStringField(data, "provenanceStem");
  if (provenanceStem !== null) {
    lines.push(`Provenance stem: ${provenanceStem}`);
  }
  lines.push(
    ...skippedSpanPlainLines(data["skippedSpan"]),
    ...coverageGapPlainLines(data["coverageGaps"]),
    ...danglingLocatorPlainLines(data["danglingLocators"]),
    ...earlierChapterPlainLines(data["forEarlierChapters"]),
    ...questionPlainLines(data["questions"]),
    ...draftPlainLines(data["draft"], header),
  );
  return lines;
}
