import {
  type PrivacyLevel,
  type RecordId,
  privacyLevelExceeds,
} from "../../../note-surface/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import { projectLogRowsByPrivacy } from "../../privacy/rules.ts";
import type { WeeklyLogRow } from "../../weekly-log/rules.ts";
import {
  type PatternCandidateSighting,
  sightingFromLogRow,
  sightingOrder,
} from "../candidates/rules.ts";
import {
  type DetectorSpan,
  detectorSpanForDate,
  excludedCandidateKinds,
  hasDetectorSpanPair,
  isPatternDecisionLogRow,
} from "../decisions/rules.ts";

type SharedKindRecord = {
  readonly recordId: RecordId;
  readonly spanCount: number;
  readonly sightings: readonly PatternCandidateSighting[];
};

export type SharedKindEntry = {
  readonly kind: string;
  readonly records: readonly SharedKindRecord[];
  readonly omitted: number;
};

export type OtherRecordSharedKindOutcome =
  | {
      readonly kind: "readable";
      readonly noteLevel: PrivacyLevel;
      readonly spans: readonly DetectorSpan[];
    }
  | {
      readonly kind: "refused";
    };

const maxSharedKindRecords = 10;

const sharedKindsExcludedSet: ReadonlySet<string> = new Set([
  ...excludedCandidateKinds,
  "health",
]);

function collectEligibleTargetKinds(
  targetCandidateKinds: readonly string[],
): ReadonlySet<string> {
  const eligible = new Set<string>();
  for (const kind of targetCandidateKinds) {
    if (!sharedKindsExcludedSet.has(kind)) {
      eligible.add(kind);
    }
  }
  return eligible;
}

function groupRowsByOtherRecord(
  weeklyLogRows: readonly WeeklyLogRow[],
  targetRecordId: RecordId,
): ReadonlyMap<RecordId, readonly WeeklyLogRow[]> {
  const rowsByRecord = new Map<RecordId, WeeklyLogRow[]>();
  for (const row of weeklyLogRows) {
    if (row.record === targetRecordId) continue;
    const existing = rowsByRecord.get(row.record);
    if (existing === undefined) {
      rowsByRecord.set(row.record, [row]);
    } else {
      existing.push(row);
    }
  }
  return rowsByRecord;
}

function qualifyingKindsForOtherRecord(input: {
  readonly otherRows: readonly WeeklyLogRow[];
  readonly targetNoteLevel: PrivacyLevel;
  readonly eligibleTargetKinds: ReadonlySet<string>;
}): ReadonlyMap<string, readonly WeeklyLogRow[]> {
  const projection = projectLogRowsByPrivacy({
    rows: input.otherRows,
    noteLevel: input.targetNoteLevel,
  });
  const rowsByKind = new Map<string, WeeklyLogRow[]>();
  for (const row of projection.visible) {
    if (projection.withdrawnIds.has(row.id)) continue;
    if (isPatternDecisionLogRow({ row })) continue;
    const kindName = row.kind.name;
    if (!input.eligibleTargetKinds.has(kindName)) continue;
    const existing = rowsByKind.get(kindName);
    if (existing === undefined) {
      rowsByKind.set(kindName, [row]);
    } else {
      existing.push(row);
    }
  }
  const qualifyingKinds = new Map<string, readonly WeeklyLogRow[]>();
  for (const [kindName, rows] of rowsByKind.entries()) {
    if (rows.length >= 2) {
      qualifyingKinds.set(kindName, rows);
    }
  }
  return qualifyingKinds;
}

function prefilterOtherRecordRows(input: {
  readonly targetRecordId: RecordId;
  readonly targetNoteLevel: PrivacyLevel;
  readonly eligibleTargetKinds: ReadonlySet<string>;
  readonly weeklyLogRows: readonly WeeklyLogRow[];
}): ReadonlyMap<RecordId, ReadonlyMap<string, readonly WeeklyLogRow[]>> {
  const rowsByRecord = groupRowsByOtherRecord(
    input.weeklyLogRows,
    input.targetRecordId,
  );
  const candidatesByRecord = new Map<
    RecordId,
    ReadonlyMap<string, readonly WeeklyLogRow[]>
  >();
  for (const [otherRecordId, otherRows] of rowsByRecord.entries()) {
    const qualifyingKinds = qualifyingKindsForOtherRecord({
      otherRows,
      targetNoteLevel: input.targetNoteLevel,
      eligibleTargetKinds: input.eligibleTargetKinds,
    });
    if (qualifyingKinds.size > 0) {
      candidatesByRecord.set(otherRecordId, qualifyingKinds);
    }
  }
  return candidatesByRecord;
}

function buildSharedKindRecord(input: {
  readonly recordId: RecordId;
  readonly rows: readonly WeeklyLogRow[];
  readonly spans: readonly DetectorSpan[];
}): SharedKindRecord | null {
  const spansById = new Map<DetectorSpan["spanId"], DetectorSpan>();
  const sightings: PatternCandidateSighting[] = [];
  for (const row of input.rows) {
    const span = detectorSpanForDate({ date: row.date, spans: input.spans });
    if (span === null) continue;
    spansById.set(span.spanId, span);
    sightings.push(sightingFromLogRow({ row, spanId: span.spanId }));
  }
  const distinctSpans = [...spansById.values()];
  if (!hasDetectorSpanPair({ spans: distinctSpans })) return null;
  return {
    recordId: input.recordId,
    spanCount: distinctSpans.length,
    sightings: sightings.toSorted(sightingOrder),
  };
}

function collectSharedKindsForRecord(input: {
  readonly otherRecordId: RecordId;
  readonly targetNoteLevel: PrivacyLevel;
  readonly state: OtherRecordSharedKindOutcome;
  readonly qualifyingKinds: ReadonlyMap<string, readonly WeeklyLogRow[]>;
  readonly recordsByKind: Map<string, SharedKindRecord[]>;
}): void {
  switch (input.state.kind) {
    case "refused":
      return;
    case "readable": {
      if (privacyLevelExceeds(input.state.noteLevel, input.targetNoteLevel)) {
        return;
      }
      for (const [kindName, rows] of input.qualifyingKinds.entries()) {
        const recordEntry = buildSharedKindRecord({
          recordId: input.otherRecordId,
          rows,
          spans: input.state.spans,
        });
        if (recordEntry === null) continue;
        const existing = input.recordsByKind.get(kindName);
        if (existing === undefined) {
          input.recordsByKind.set(kindName, [recordEntry]);
        } else {
          existing.push(recordEntry);
        }
      }
      return;
    }
    default: {
      const unhandled: never = input.state;
      return unhandled;
    }
  }
}

function buildOrderedSharedKinds(
  recordsByKind: ReadonlyMap<string, readonly SharedKindRecord[]>,
): readonly SharedKindEntry[] {
  const entries: SharedKindEntry[] = [];
  for (const [kind, records] of recordsByKind.entries()) {
    if (records.length === 0) continue;
    const orderedRecords = records.toSorted((left, right) =>
      textOrder(left.recordId, right.recordId),
    );
    const capped = orderedRecords.slice(0, maxSharedKindRecords);
    const omitted = Math.max(0, orderedRecords.length - maxSharedKindRecords);
    entries.push({ kind, records: capped, omitted });
  }
  return entries.toSorted((left, right) => textOrder(left.kind, right.kind));
}

export async function readSharedKinds(input: {
  readonly targetRecordId: RecordId;
  readonly targetNoteLevel: PrivacyLevel;
  readonly targetCandidateKinds: readonly string[];
  readonly weeklyLogRows: readonly WeeklyLogRow[];
  readonly readOtherRecordState: (
    recordId: RecordId,
  ) => Promise<OtherRecordSharedKindOutcome>;
}): Promise<readonly SharedKindEntry[]> {
  const eligibleTargetKinds = collectEligibleTargetKinds(
    input.targetCandidateKinds,
  );
  if (eligibleTargetKinds.size === 0 || input.weeklyLogRows.length === 0) {
    return [];
  }
  const candidatesByRecord = prefilterOtherRecordRows({
    targetRecordId: input.targetRecordId,
    targetNoteLevel: input.targetNoteLevel,
    eligibleTargetKinds,
    weeklyLogRows: input.weeklyLogRows,
  });
  if (candidatesByRecord.size === 0) return [];
  const stateByRecord = new Map<RecordId, OtherRecordSharedKindOutcome>();
  const recordsByKind = new Map<string, SharedKindRecord[]>();
  const orderedRecordIds = [...candidatesByRecord.keys()].toSorted(textOrder);
  for (const otherRecordId of orderedRecordIds) {
    const qualifyingKinds = candidatesByRecord.get(otherRecordId);
    if (qualifyingKinds === undefined) continue;
    let state = stateByRecord.get(otherRecordId);
    if (state === undefined) {
      state = await input.readOtherRecordState(otherRecordId);
      stateByRecord.set(otherRecordId, state);
    }
    collectSharedKindsForRecord({
      otherRecordId,
      targetNoteLevel: input.targetNoteLevel,
      state,
      qualifyingKinds,
      recordsByKind,
    });
  }
  return buildOrderedSharedKinds(recordsByKind);
}
