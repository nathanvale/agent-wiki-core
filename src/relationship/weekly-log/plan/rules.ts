import { contactValues } from "../../../contact-values/rules.ts";
import type { PrivacyLevel, RecordId } from "../../../note-surface/rules.ts";
import {
  type LocalDay,
  type LogWeek,
  isoWeekOfLocalDay,
  parseLocalDay,
} from "../../../shared/local-day/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import {
  type StoredChapterPlanItem,
  partitionWindowEntries,
} from "../../chapter-plan/evidence-mix/rules.ts";
import {
  type WithheldRowSummary,
  projectLogRowsByPrivacy,
  withheldRowSummaries,
} from "../../privacy/rules.ts";
import type { ChapterWindowSpan } from "../../section/provenance/fields/rules.ts";
import {
  type CountedRowTotal,
  type LogEventDate,
  type LogKind,
  type LogRowId,
  type WeeklyLogRow,
  logRowNumberOf,
  parseCountedRowTotal,
} from "../rules.ts";

type WeeklyLogLatest =
  | { readonly kind: "none" }
  | {
      readonly kind: "row";
      readonly id: LogRowId;
      readonly date: LocalDay;
      readonly week: LogWeek;
    };

type WeeklyLogUncitedItem = {
  readonly localDay: string;
  readonly source: string;
  readonly channel: string | null;
  readonly kind: string;
  readonly locator: string;
  readonly text?: string;
};

type WeeklyLogCountRow = {
  readonly kind: LogKind["name"];
  readonly count: number;
};

type WeeklyLogWindowCounts = {
  readonly window: {
    readonly firstLocalDate: string;
    readonly lastLocalDate: string;
  };
  readonly total: number;
  readonly byKind: readonly WeeklyLogCountRow[];
};

type WeeklyLogComingUpRow = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly kind: LogKind["name"];
  readonly eventDate: string;
  readonly what: string;
};

type WeeklyLogDanglingRows = {
  readonly count: number;
  readonly ids: readonly LogRowId[];
};

export type WeeklyLogPlan = {
  readonly draftLevel: PrivacyLevel;
  readonly loggedThrough: WeeklyLogLatest;
  readonly uncited: readonly WeeklyLogUncitedItem[];
  readonly counts: {
    readonly chapterWindow: WeeklyLogWindowCounts;
    readonly yearToDate: WeeklyLogWindowCounts;
  };
  readonly comingUp: readonly WeeklyLogComingUpRow[];
  readonly withheldRows: readonly WithheldRowSummary[];
  readonly danglingRows: WeeklyLogDanglingRows;
};

function latestRowForRecord(
  rows: readonly { readonly id: LogRowId; readonly date: LocalDay }[],
): WeeklyLogLatest {
  let latest: { readonly id: LogRowId; readonly date: LocalDay } | null = null;
  let latestNumber = 0;
  for (const row of rows) {
    const rowNumber = logRowNumberOf(row.id);
    if (latest === null || rowNumber > latestNumber) {
      latest = row;
      latestNumber = rowNumber;
    }
  }
  if (latest === null) return { kind: "none" };
  return {
    kind: "row",
    id: latest.id,
    date: latest.date,
    week: isoWeekOfLocalDay(latest.date).week,
  };
}

function countRowsInSpan(
  rows: readonly WeeklyLogRow[],
  firstLocalDate: string,
  lastLocalDate: string,
): WeeklyLogWindowCounts {
  const counts = new Map<LogKind["name"], CountedRowTotal>();
  let total = 0;
  for (const row of rows) {
    if (row.date < firstLocalDate || row.date > lastLocalDate) continue;
    total += 1;
    const next = parseCountedRowTotal((counts.get(row.kind.name) ?? 0) + 1);
    if (next !== null) {
      counts.set(row.kind.name, next);
    }
  }
  const byKind: WeeklyLogCountRow[] = [...counts.entries()]
    .toSorted(([left], [right]) => textOrder(left, right))
    .map(([kind, count]) => ({ kind, count }));
  return {
    window: { firstLocalDate, lastLocalDate },
    total,
    byKind,
  };
}

function eventDateBoundsOf(eventDate: LogEventDate): {
  readonly earliest: LocalDay;
  readonly latest: LocalDay;
  readonly raw: string;
} | null {
  switch (eventDate.kind) {
    case "none":
      return null;
    case "single":
      return {
        earliest: eventDate.point.earliest,
        latest: eventDate.point.latest,
        raw: eventDate.point.raw,
      };
    case "span":
      return {
        earliest: eventDate.from.earliest,
        latest: eventDate.through.latest,
        raw: `${eventDate.from.raw}..${eventDate.through.raw}`,
      };
    default: {
      const unhandled: never = eventDate;
      return unhandled;
    }
  }
}

export function withoutContactValues(summary: string): string {
  const matches = contactValues(summary, { mode: "note-body" });
  if (matches.length === 0) return summary;
  let redacted = summary;
  for (const match of matches) {
    redacted = redacted.replaceAll(match.value, `[redacted-${match.kind}]`);
  }
  return redacted;
}

function comingUpRowsFor(
  rows: readonly WeeklyLogRow[],
  today: LocalDay,
): readonly WeeklyLogComingUpRow[] {
  const candidates: {
    readonly earliest: LocalDay;
    readonly latest: LocalDay;
    readonly rowNumber: number;
    readonly entry: WeeklyLogComingUpRow;
  }[] = [];
  for (const row of rows) {
    const bounds = eventDateBoundsOf(row.eventDate);
    if (bounds === null || bounds.latest < today) continue;
    candidates.push({
      earliest: bounds.earliest,
      latest: bounds.latest,
      rowNumber: logRowNumberOf(row.id),
      entry: {
        id: row.id,
        date: row.date,
        kind: row.kind.name,
        eventDate: bounds.raw,
        what: withoutContactValues(row.what),
      },
    });
  }
  return candidates
    .toSorted(
      (left, right) =>
        textOrder(left.earliest, right.earliest) ||
        textOrder(left.latest, right.latest) ||
        left.rowNumber - right.rowNumber,
    )
    .map((item) => item.entry);
}

function danglingRowsFor(
  rows: readonly WeeklyLogRow[],
  heldSourceLocators: ReadonlySet<string>,
): WeeklyLogDanglingRows {
  const ids = rows
    .filter((row) =>
      row.evidence.some(
        (entry) =>
          entry.kind === "locator" && !heldSourceLocators.has(entry.raw),
      ),
    )
    .toSorted(
      (left, right) => logRowNumberOf(left.id) - logRowNumberOf(right.id),
    )
    .map((row) => row.id);
  return { count: ids.length, ids };
}

export function buildWeeklyLogPlan(input: {
  readonly recordId: RecordId;
  readonly noteLevel: PrivacyLevel;
  readonly today: LocalDay;
  readonly cutoffMilliseconds: number;
  readonly timeZone: string;
  readonly reflectionSource: string;
  readonly window: ChapterWindowSpan;
  readonly chapterLength: "monthly" | "quarterly";
  readonly eligibleItems: readonly StoredChapterPlanItem[];
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly rows: readonly WeeklyLogRow[];
}): WeeklyLogPlan {
  const recordRows = input.rows.filter((row) => row.record === input.recordId);
  const projection = projectLogRowsByPrivacy({
    rows: recordRows,
    noteLevel: input.noteLevel,
  });
  const { selected } = partitionWindowEntries({
    items: input.eligibleItems,
    recordId: input.recordId,
    window: input.window,
    timeZone: input.timeZone,
    cutoffMilliseconds: input.cutoffMilliseconds,
    reflectionSource: input.reflectionSource,
    approvedChapters: [],
    chapterLength: input.chapterLength,
  });
  const uncited: WeeklyLogUncitedItem[] = [];
  for (const { item, localDay } of selected) {
    if (projection.citedLocators.has(item.locator)) continue;
    uncited.push({
      localDay,
      source: item.source,
      channel: item.channel,
      kind: item.kind,
      locator: item.locator,
      ...(item.source === input.reflectionSource && item.text !== null
        ? { text: item.text }
        : {}),
    });
  }
  const startOfYear = parseLocalDay(`${input.today.slice(0, 4)}-01-01`);
  const yearStart = startOfYear ?? input.today;
  return {
    draftLevel: input.noteLevel,
    loggedThrough: latestRowForRecord([
      ...projection.visible,
      ...projection.withheld,
    ]),
    uncited,
    counts: {
      chapterWindow: countRowsInSpan(
        projection.visible,
        input.window.firstLocalDate,
        input.window.lastLocalDate,
      ),
      yearToDate: countRowsInSpan(projection.visible, yearStart, input.today),
    },
    comingUp: comingUpRowsFor(projection.visible, input.today),
    withheldRows: withheldRowSummaries(projection),
    danglingRows: danglingRowsFor(projection.visible, input.heldSourceLocators),
  };
}
