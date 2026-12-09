import type { PrivacyLevel, RecordId } from "../../../note-surface/rules.ts";
import type { LocalDay } from "../../../shared/local-day/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import { projectLogRowsByPrivacy } from "../../privacy/rules.ts";
import { withoutContactValues } from "../../weekly-log/plan/rules.ts";
import type { LogRowId, WeeklyLogRow } from "../../weekly-log/rules.ts";
import {
  type DetectorSpan,
  detectorSpanForDate,
  excludedCandidateKinds,
  hasDetectorSpanPair,
  isPatternDecisionLogRow,
  latestPatternDecisionByKind,
} from "../decisions/rules.ts";

type PatternCandidateSighting = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly spanId: DetectorSpan["spanId"];
  readonly what: string;
  readonly evidence: readonly string[];
};

export type PatternCandidate = {
  readonly kind: string;
  readonly spanCount: number;
  readonly sightings: readonly PatternCandidateSighting[];
};

export type ConfirmedPatternEntry =
  | {
      readonly id: LogRowId;
      readonly date: LocalDay;
      readonly kind: string;
      readonly what: string;
      readonly evidence: readonly string[];
      readonly refs: readonly LogRowId[];
    }
  | {
      readonly id: LogRowId;
      readonly date: LocalDay;
      readonly kind: string;
    };

type PatternCandidatesOutcome = {
  readonly patternCandidates: readonly PatternCandidate[];
  readonly confirmedPatterns: readonly ConfirmedPatternEntry[];
};

const defaultExcludedKinds: ReadonlySet<string> = new Set(
  excludedCandidateKinds,
);

function compareSightings(
  left: PatternCandidateSighting,
  right: PatternCandidateSighting,
): number {
  return textOrder(left.date, right.date) || textOrder(left.id, right.id);
}

type KindSightingBucket = {
  readonly spansById: Map<DetectorSpan["spanId"], DetectorSpan>;
  readonly sightings: PatternCandidateSighting[];
};

function collectVisibleSightingBuckets(input: {
  readonly visibleRows: readonly WeeklyLogRow[];
  readonly withdrawnIds: ReadonlySet<LogRowId>;
  readonly spans: readonly DetectorSpan[];
  readonly excludedKinds: ReadonlySet<string>;
  readonly decidedKinds: ReadonlySet<string>;
}): ReadonlyMap<string, KindSightingBucket> {
  const buckets = new Map<string, KindSightingBucket>();
  for (const row of input.visibleRows) {
    if (input.withdrawnIds.has(row.id)) continue;
    if (isPatternDecisionLogRow({ row })) continue;
    const kindName = row.kind.name;
    if (input.excludedKinds.has(kindName) || input.decidedKinds.has(kindName)) {
      continue;
    }
    const span = detectorSpanForDate({ date: row.date, spans: input.spans });
    if (span === null) continue;
    const bucket = buckets.get(kindName) ?? {
      spansById: new Map<DetectorSpan["spanId"], DetectorSpan>(),
      sightings: [],
    };
    bucket.spansById.set(span.spanId, span);
    bucket.sightings.push({
      id: row.id,
      date: row.date,
      spanId: span.spanId,
      what: withoutContactValues(row.what),
      evidence: row.evidence.map((entry) => entry.raw),
    });
    buckets.set(kindName, bucket);
  }
  return buckets;
}

function buildPatternCandidates(
  buckets: ReadonlyMap<string, KindSightingBucket>,
): readonly PatternCandidate[] {
  const candidates: PatternCandidate[] = [];
  for (const [kind, bucket] of buckets.entries()) {
    const distinctSpans = [...bucket.spansById.values()];
    if (!hasDetectorSpanPair({ spans: distinctSpans })) continue;
    candidates.push({
      kind,
      spanCount: distinctSpans.length,
      sightings: bucket.sightings.toSorted(compareSightings),
    });
  }
  return candidates.toSorted((left, right) => textOrder(left.kind, right.kind));
}

function buildConfirmedPatterns(input: {
  readonly decisionsByKind: ReturnType<typeof latestPatternDecisionByKind>;
  readonly visibleById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly withheldIds: ReadonlySet<LogRowId>;
}): readonly ConfirmedPatternEntry[] {
  const confirmed: ConfirmedPatternEntry[] = [];
  for (const [kind, decision] of input.decisionsByKind.entries()) {
    if (decision.decision !== "confirmed") continue;
    const visibleRow = input.withheldIds.has(decision.rowId)
      ? undefined
      : input.visibleById.get(decision.rowId);
    if (visibleRow === undefined) {
      confirmed.push({
        id: decision.rowId,
        date: decision.date,
        kind,
      });
      continue;
    }
    confirmed.push({
      id: visibleRow.id,
      date: visibleRow.date,
      kind,
      what: withoutContactValues(visibleRow.what),
      evidence: visibleRow.evidence.map((entry) => entry.raw),
      refs: visibleRow.refs,
    });
  }
  return confirmed.toSorted((left, right) => textOrder(left.kind, right.kind));
}

export function patternCandidatesFor(input: {
  readonly recordId: RecordId;
  readonly rows: readonly WeeklyLogRow[];
  readonly noteLevel: PrivacyLevel;
  readonly spans: readonly DetectorSpan[];
  readonly excludedKinds?: ReadonlySet<string>;
}): PatternCandidatesOutcome {
  const recordRows = input.rows.filter((row) => row.record === input.recordId);
  const logProjection = projectLogRowsByPrivacy({
    rows: recordRows,
    noteLevel: input.noteLevel,
  });
  const decisionsByKind = latestPatternDecisionByKind({
    recordId: input.recordId,
    rows: recordRows,
    spans: input.spans,
  });
  const decidedKinds = new Set(decisionsByKind.keys());
  const excludedKinds = input.excludedKinds ?? defaultExcludedKinds;
  const buckets = collectVisibleSightingBuckets({
    visibleRows: logProjection.visible,
    withdrawnIds: logProjection.withdrawnIds,
    spans: input.spans,
    excludedKinds,
    decidedKinds,
  });
  const visibleById = new Map<LogRowId, WeeklyLogRow>(
    logProjection.visible.map((row) => [row.id, row]),
  );
  return {
    patternCandidates: buildPatternCandidates(buckets),
    confirmedPatterns: buildConfirmedPatterns({
      decisionsByKind,
      visibleById,
      withheldIds: logProjection.withheldIds,
    }),
  };
}
