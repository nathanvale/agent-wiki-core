import type { PrivacyLevel, RecordId } from "../../../../note-surface/rules.ts";
import { projectLogRowsByPrivacy } from "../../../privacy/rules.ts";
import type { LogRowId, WeeklyLogRow } from "../../../weekly-log/rules.ts";
import {
  type DetectorSpan,
  isPatternDecisionLogRow,
  patternDecisionKindOf,
  sightingEvidenceOf,
} from "../rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

export type PatternDecisionFindingKind =
  | "pattern-kind-mixed"
  | "pattern-refs-one-window"
  | "row-withheld";

type PatternDecisionDraftFindingKind =
  | PatternDecisionFindingKind
  | "log-row-evidence";

type PatternDecisionFinding = {
  readonly kind: PatternDecisionFindingKind;
  readonly detail: string;
};

type PatternDecisionRowFinding = {
  readonly kind: PatternDecisionDraftFindingKind;
  readonly detail: string;
  readonly line: number;
};

type PatternDecisionAuditMode = "draft" | "audit";

function repairTextFor(
  reason: "empty" | "mixed" | "one-window" | "outside-span" | "withheld",
  rowId: LogRowId,
  mode: PatternDecisionAuditMode,
): string {
  switch (reason) {
    case "withheld":
      return mode === "audit"
        ? `append a correction row withdrawing "${rowId}" and, if the pattern still holds, record a new decision citing only readable, non-withdrawn sightings.`
        : "cite only readable, non-withdrawn sightings of this record at or below the active privacy level.";
    case "mixed":
      return mode === "audit"
        ? `append a correction row withdrawing "${rowId}" and, if needed, record a new decision citing sightings of one candidate-eligible log kind.`
        : "cite only sightings of one candidate-eligible log kind in refs.";
    case "outside-span":
      return mode === "audit"
        ? `append a correction row withdrawing "${rowId}" and, if needed, record a new decision citing only sightings inside at least two non-overlapping detector spans.`
        : "cite only sightings inside at least two non-overlapping chapter windows or spans.";
    case "one-window":
    case "empty":
      return mode === "audit"
        ? `append a correction row withdrawing "${rowId}" and, if needed, record a new decision citing sightings from at least two non-overlapping detector spans.`
        : "cite sightings from at least two non-overlapping chapter windows or spans.";
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export function patternDecisionFindingForRow(input: {
  readonly row: WeeklyLogRow;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
  readonly mode?: PatternDecisionAuditMode;
}): PatternDecisionFinding | null {
  if (!isPatternDecisionLogRow({ row: input.row })) return null;
  if (input.withdrawnIds.has(input.row.id)) return null;
  const mode = input.mode ?? "draft";
  const outcome = patternDecisionKindOf({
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
    case "invalid": {
      const repair = repairTextFor(outcome.reason, input.row.id, mode);
      switch (outcome.reason) {
        case "withheld":
          return {
            kind: "row-withheld",
            detail: refusalLine({
              problem: `Pattern decision row "${input.row.id}" cites a withheld or withdrawn row; pattern decisions never release withheld rows.`,
              repair,
            }),
          };
        case "mixed":
          return {
            kind: "pattern-kind-mixed",
            detail: refusalLine({
              problem: `Pattern decision row "${input.row.id}" refs must all share one candidate-eligible log kind.`,
              repair,
            }),
          };
        case "outside-span":
          return {
            kind: "pattern-refs-one-window",
            detail: refusalLine({
              problem: `Pattern decision row "${input.row.id}" cites a row that falls outside any detector span.`,
              repair,
            }),
          };
        case "one-window":
        case "empty":
          return {
            kind: "pattern-refs-one-window",
            detail: refusalLine({
              problem: `Pattern decision row "${input.row.id}" refs must span at least two non-overlapping detector spans.`,
              repair,
            }),
          };
        default: {
          const unhandled: never = outcome.reason;
          return unhandled;
        }
      }
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function sightingEvidenceFindingForRow(input: {
  readonly row: WeeklyLogRow;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
}): PatternDecisionRowFinding | null {
  const sightings: WeeklyLogRow[] = [];
  for (const refId of input.row.refs) {
    const cited = input.rowsById.get(refId);
    if (cited !== undefined) sightings.push(cited);
  }
  const expected = sightingEvidenceOf({ sightings });
  const expectedRaw = new Set(expected.map((entry) => entry.raw));
  const actualRaw = new Set(input.row.evidence.map((entry) => entry.raw));
  const matches =
    input.row.evidence.length === expectedRaw.size &&
    actualRaw.size === expectedRaw.size &&
    [...expectedRaw].every((raw) => actualRaw.has(raw));
  if (matches) return null;
  const expectedList = expected.map((entry) => entry.raw).join(", ");
  return {
    line: input.row.line,
    kind: "log-row-evidence",
    detail: refusalLine({
      problem: `Pattern decision row "${input.row.id}" evidence must copy the deduplicated evidence of its cited sightings.`,
      repair: `set evidence to "${expectedList}".`,
    }),
  };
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
    if (
      row.record !== input.targetRecordId ||
      !isPatternDecisionLogRow({ row }) ||
      withdrawnIds.has(row.id)
    ) {
      continue;
    }
    const finding = patternDecisionFindingForRow({
      row,
      rowsById,
      spans: input.spans,
      withheldIds,
      withdrawnIds,
      mode: "draft",
    });
    if (finding !== null) {
      findings.push({
        line: row.line,
        kind: finding.kind,
        detail: finding.detail,
      });
      continue;
    }
    const evidenceFinding = sightingEvidenceFindingForRow({ row, rowsById });
    if (evidenceFinding !== null) {
      findings.push(evidenceFinding);
    }
  }
  return findings;
}
