import { z } from "zod";
import type { PrivacyLevel, RecordId } from "../../../note-surface/rules.ts";
import {
  type LocalDay,
  addLocalDays,
  parseLocalDay,
} from "../../../shared/local-day/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import type { ApprovedChapterWindow } from "../../chapter-plan/rules.ts";
import {
  type ChapterKey,
  parseChapterKey,
} from "../../evidence-show/reference/rules.ts";
import { projectLogRowsByPrivacy } from "../../privacy/rules.ts";
import type { ChapterWindowSpan } from "../../section/provenance/fields/rules.ts";
import {
  type LogRowId,
  type WeeklyLogEvidenceEntry,
  type WeeklyLogRow,
  logRowNumberOf,
} from "../../weekly-log/rules.ts";

const detectorSpanIdSchema = z.string().min(1).brand<"DetectorSpanId">();

type DetectorSpanId = z.infer<typeof detectorSpanIdSchema>;

export type DetectorSpan =
  | {
      readonly kind: "before-first";
      readonly spanId: DetectorSpanId;
      readonly lastLocalDate: LocalDay;
    }
  | {
      readonly kind: "approved-chapter";
      readonly spanId: DetectorSpanId;
      readonly chapterKey: ChapterKey;
      readonly firstLocalDate: LocalDay;
      readonly lastLocalDate: LocalDay;
    }
  | {
      readonly kind: "open-window";
      readonly spanId: DetectorSpanId;
      readonly firstLocalDate: LocalDay;
      readonly lastLocalDate: LocalDay;
    };

type BoundedDetectorSpan = Exclude<
  DetectorSpan,
  { readonly kind: "before-first" }
>;

export const excludedCandidateKinds = [
  "interaction",
  "correction",
  "fact-new",
  "fact-change",
  "pattern-confirmed",
  "pattern-dismissed",
] as const satisfies readonly string[];

const excludedCandidateKindSet: ReadonlySet<string> = new Set(
  excludedCandidateKinds,
);

type DecidedKindOutcome =
  | {
      readonly kind: "decided";
      readonly logKind: string;
      readonly spanIds: readonly [
        DetectorSpanId,
        DetectorSpanId,
        ...DetectorSpanId[],
      ];
    }
  | {
      readonly kind: "invalid";
      readonly reason: "empty" | "mixed" | "one-window" | "withheld";
    };

type PatternDecisionKind = "confirmed" | "dismissed";

type InForcePatternDecision = {
  readonly decision: PatternDecisionKind;
  readonly rowId: LogRowId;
  readonly date: LocalDay;
  readonly level: PrivacyLevel;
  readonly logKind: string;
  readonly spanIds: readonly [
    DetectorSpanId,
    DetectorSpanId,
    ...DetectorSpanId[],
  ];
};

export type PatternDecisionFindingKind =
  | "pattern-kind-mixed"
  | "pattern-refs-one-window"
  | "row-withheld";

type PatternDecisionFinding = {
  readonly kind: PatternDecisionFindingKind;
  readonly detail: string;
};

type PatternDecisionRowFinding = PatternDecisionFinding & {
  readonly line: number;
};

function compareBoundedSpans(
  left: BoundedDetectorSpan,
  right: BoundedDetectorSpan,
): number {
  const startOrder = textOrder(left.firstLocalDate, right.firstLocalDate);
  if (startOrder !== 0) return startOrder;
  const endOrder = textOrder(left.lastLocalDate, right.lastLocalDate);
  if (endOrder !== 0) return endOrder;
  if (left.kind !== right.kind) {
    return left.kind === "approved-chapter" ? -1 : 1;
  }
  return textOrder(left.spanId, right.spanId);
}

function approvedChapterSpansOf(
  approvedChapters: readonly ApprovedChapterWindow[],
): readonly BoundedDetectorSpan[] {
  const spans: BoundedDetectorSpan[] = [];
  for (const chapter of approvedChapters) {
    const chapterKey = parseChapterKey(chapter.chapterKey);
    const firstLocalDate = parseLocalDay(chapter.window.firstLocalDate);
    const lastLocalDate = parseLocalDay(chapter.window.lastLocalDate);
    if (
      chapterKey === null ||
      firstLocalDate === null ||
      lastLocalDate === null
    ) {
      continue;
    }
    spans.push({
      kind: "approved-chapter",
      spanId: detectorSpanIdSchema.parse(
        `chapter:${chapterKey}:${firstLocalDate}..${lastLocalDate}`,
      ),
      chapterKey,
      firstLocalDate,
      lastLocalDate,
    });
  }
  return spans;
}

export function detectorSpansFor(input: {
  readonly approvedChapters: readonly ApprovedChapterWindow[];
  readonly openWindow: ChapterWindowSpan | null;
}): readonly DetectorSpan[] {
  const bounded: BoundedDetectorSpan[] = [
    ...approvedChapterSpansOf(input.approvedChapters),
  ];
  if (input.openWindow !== null) {
    const firstLocalDate = parseLocalDay(input.openWindow.firstLocalDate);
    const lastLocalDate = parseLocalDay(input.openWindow.lastLocalDate);
    if (firstLocalDate !== null && lastLocalDate !== null) {
      bounded.push({
        kind: "open-window",
        spanId: detectorSpanIdSchema.parse(
          `open-window:${firstLocalDate}..${lastLocalDate}`,
        ),
        firstLocalDate,
        lastLocalDate,
      });
    }
  }
  const orderedBounded = bounded.toSorted(compareBoundedSpans);
  const earliest = orderedBounded[0];
  if (earliest === undefined) return [];
  const beforeLast = parseLocalDay(addLocalDays(earliest.firstLocalDate, -1));
  if (beforeLast === null) return orderedBounded;
  const beforeFirst: DetectorSpan = {
    kind: "before-first",
    spanId: detectorSpanIdSchema.parse("before-first"),
    lastLocalDate: beforeLast,
  };
  return [beforeFirst, ...orderedBounded];
}

function spanHoldsDate(span: DetectorSpan, date: LocalDay): boolean {
  switch (span.kind) {
    case "before-first":
      return date <= span.lastLocalDate;
    case "approved-chapter":
    case "open-window":
      return date >= span.firstLocalDate && date <= span.lastLocalDate;
    default: {
      const unhandled: never = span;
      return unhandled;
    }
  }
}

export function detectorSpanForDate(input: {
  readonly date: LocalDay;
  readonly spans: readonly DetectorSpan[];
}): DetectorSpan | null {
  for (const span of input.spans) {
    if (spanHoldsDate(span, input.date)) return span;
  }
  return null;
}

function spansDoNotOverlap(left: DetectorSpan, right: DetectorSpan): boolean {
  switch (left.kind) {
    case "before-first":
      return (
        right.kind !== "before-first" &&
        left.lastLocalDate < right.firstLocalDate
      );
    case "approved-chapter":
    case "open-window":
      return right.kind === "before-first"
        ? right.lastLocalDate < left.firstLocalDate
        : left.lastLocalDate < right.firstLocalDate ||
            right.lastLocalDate < left.firstLocalDate;
    default: {
      const unhandled: never = left;
      return unhandled;
    }
  }
}

function hasNonOverlappingSpanPair(spans: readonly DetectorSpan[]): boolean {
  for (let leftIndex = 0; leftIndex < spans.length; leftIndex += 1) {
    const left = spans[leftIndex];
    if (left === undefined) continue;
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < spans.length;
      rightIndex += 1
    ) {
      const right = spans[rightIndex];
      if (right !== undefined && spansDoNotOverlap(left, right)) {
        return true;
      }
    }
  }
  return false;
}

function collectCitedRows(input: {
  readonly recordId: RecordId;
  readonly refs: readonly LogRowId[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
}): readonly WeeklyLogRow[] | null {
  const rows: WeeklyLogRow[] = [];
  for (const refId of input.refs) {
    if (input.withheldIds.has(refId) || input.withdrawnIds.has(refId)) {
      return null;
    }
    const cited = input.rowsById.get(refId);
    if (cited === undefined || cited.record !== input.recordId) {
      return null;
    }
    rows.push(cited);
  }
  return rows;
}

function sharedCandidateKindOf(rows: readonly WeeklyLogRow[]): string | null {
  let sharedKind: string | null = null;
  for (const row of rows) {
    if (excludedCandidateKindSet.has(row.kind.name)) return null;
    if (sharedKind === null) {
      sharedKind = row.kind.name;
    } else if (row.kind.name !== sharedKind) {
      return null;
    }
  }
  return sharedKind;
}

function distinctPlacedSpansOf(
  rows: readonly WeeklyLogRow[],
  spans: readonly DetectorSpan[],
): readonly DetectorSpan[] {
  const seen = new Set<DetectorSpanId>();
  const placed: DetectorSpan[] = [];
  for (const row of rows) {
    const span = detectorSpanForDate({ date: row.date, spans });
    if (span === null || seen.has(span.spanId)) continue;
    seen.add(span.spanId);
    placed.push(span);
  }
  return placed;
}

export function decidedKindOf(input: {
  readonly recordId: RecordId;
  readonly refs: readonly LogRowId[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
}): DecidedKindOutcome {
  if (input.refs.length === 0) {
    return { kind: "invalid", reason: "empty" };
  }
  const citedRows = collectCitedRows(input);
  if (citedRows === null) {
    return { kind: "invalid", reason: "withheld" };
  }
  const sharedKind = sharedCandidateKindOf(citedRows);
  if (sharedKind === null) {
    return { kind: "invalid", reason: "mixed" };
  }
  const distinctSpans = distinctPlacedSpansOf(citedRows, input.spans);
  if (!hasNonOverlappingSpanPair(distinctSpans)) {
    return { kind: "invalid", reason: "one-window" };
  }
  const spanIds = distinctSpans.map((span) => span.spanId);
  const [firstSpanId, secondSpanId, ...restSpanIds] = spanIds;
  if (firstSpanId === undefined || secondSpanId === undefined) {
    return { kind: "invalid", reason: "one-window" };
  }
  return {
    kind: "decided",
    logKind: sharedKind,
    spanIds: [firstSpanId, secondSpanId, ...restSpanIds],
  };
}

function decisionKindOf(row: WeeklyLogRow): PatternDecisionKind | null {
  if (row.kind.kind !== "core") return null;
  if (row.kind.name === "pattern-confirmed") return "confirmed";
  if (row.kind.name === "pattern-dismissed") return "dismissed";
  return null;
}

export function isPatternDecisionLogRow(input: {
  readonly row: WeeklyLogRow;
}): boolean {
  return decisionKindOf(input.row) !== null;
}

export function patternDecisionFindingForRow(input: {
  readonly row: WeeklyLogRow;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
}): PatternDecisionFinding | null {
  if (!isPatternDecisionLogRow({ row: input.row })) return null;
  const outcome = decidedKindOf({
    recordId: input.row.record,
    refs: input.row.refs,
    rowsById: input.rowsById,
    spans: input.spans,
    withheldIds: input.withheldIds,
    withdrawnIds: input.withdrawnIds,
  });
  switch (outcome.kind) {
    case "decided":
      return null;
    case "invalid":
      switch (outcome.reason) {
        case "withheld":
          return {
            kind: "row-withheld",
            detail: `Pattern decision row "${input.row.id}" cites a withheld or withdrawn row; pattern decisions never release withheld rows. Repair: cite only readable, non-withdrawn sightings of this record at or below the active privacy level.`,
          };
        case "mixed":
          return {
            kind: "pattern-kind-mixed",
            detail: `Pattern decision row "${input.row.id}" refs must all share one candidate-eligible log kind. Repair: cite only sightings of one candidate-eligible log kind in refs.`,
          };
        case "one-window":
        case "empty":
          return {
            kind: "pattern-refs-one-window",
            detail: `Pattern decision row "${input.row.id}" refs must span at least two non-overlapping detector spans. Repair: cite sightings from at least two non-overlapping chapter windows or spans.`,
          };
        default: {
          const unhandled: never = outcome.reason;
          return unhandled;
        }
      }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function inForceDecisionByKind(input: {
  readonly recordId: RecordId;
  readonly rows: readonly WeeklyLogRow[];
  readonly spans: readonly DetectorSpan[];
}): ReadonlyMap<string, InForcePatternDecision> {
  const recordRows = input.rows.filter((row) => row.record === input.recordId);
  const rowsById = new Map<LogRowId, WeeklyLogRow>(
    recordRows.map((row) => [row.id, row]),
  );
  const { withdrawnIds } = projectLogRowsByPrivacy({
    rows: recordRows,
    noteLevel: "strictest",
  });
  const byKind = new Map<string, InForcePatternDecision>();
  for (const row of recordRows) {
    const decision = decisionKindOf(row);
    if (decision === null || withdrawnIds.has(row.id)) continue;
    const { withheldIds } = projectLogRowsByPrivacy({
      rows: recordRows,
      noteLevel: row.level,
    });
    const outcome = decidedKindOf({
      recordId: input.recordId,
      refs: row.refs,
      rowsById,
      spans: input.spans,
      withheldIds,
      withdrawnIds,
    });
    if (outcome.kind !== "decided") continue;
    const existing = byKind.get(outcome.logKind);
    if (
      existing === undefined ||
      logRowNumberOf(row.id) > logRowNumberOf(existing.rowId)
    ) {
      byKind.set(outcome.logKind, {
        decision,
        rowId: row.id,
        date: row.date,
        level: row.level,
        logKind: outcome.logKind,
        spanIds: outcome.spanIds,
      });
    }
  }
  return byKind;
}

export function patternDecisionFindingsForDraft(input: {
  readonly draftRows: readonly WeeklyLogRow[];
  readonly existingRows: readonly WeeklyLogRow[];
  readonly targetRecordId: RecordId;
  readonly expectedLevel: PrivacyLevel;
  readonly spans: readonly DetectorSpan[];
}): readonly PatternDecisionRowFinding[] {
  const recordRows = [...input.existingRows, ...input.draftRows].filter(
    (row) => row.record === input.targetRecordId,
  );
  const rowsById = new Map(recordRows.map((row) => [row.id, row]));
  const { withheldIds, withdrawnIds } = projectLogRowsByPrivacy({
    rows: recordRows,
    noteLevel: input.expectedLevel,
  });
  const findings: PatternDecisionRowFinding[] = [];
  for (const row of input.draftRows) {
    if (row.record !== input.targetRecordId) continue;
    const finding = patternDecisionFindingForRow({
      row,
      rowsById,
      spans: input.spans,
      withheldIds,
      withdrawnIds,
    });
    if (finding !== null) {
      findings.push({
        line: row.line,
        kind: finding.kind,
        detail: finding.detail,
      });
    }
  }
  return findings;
}

export function sightingEvidenceOf(input: {
  readonly sightings: readonly WeeklyLogRow[];
}): readonly WeeklyLogEvidenceEntry[] {
  const seen = new Set<string>();
  const entries: WeeklyLogEvidenceEntry[] = [];
  for (const sighting of input.sightings) {
    for (const entry of sighting.evidence) {
      if (seen.has(entry.raw)) continue;
      seen.add(entry.raw);
      entries.push(entry);
    }
  }
  return entries;
}
