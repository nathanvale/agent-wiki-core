import type { RecordId } from "../../../../note-surface/rules.ts";
import type { LocalDay } from "../../../../shared/local-day/rules.ts";
import {
  type LogRowCount,
  type LogRowId,
  logRowNumberOf,
  parseLogRowCount,
  parseLogRowId,
} from "../../../weekly-log/rules.ts";
import type { ChapterWindowSpan } from "../fields/rules.ts";

export type LogRowsProvenance =
  | { readonly kind: "no-log" }
  | { readonly kind: "empty" }
  | {
      readonly kind: "through";
      readonly inWindowCount: LogRowCount;
      readonly throughId: LogRowId;
    };

const logRowsThroughPattern = /^(0|[1-9]\d*) through (\S+)$/;

type LogRowsProvenanceRefusal =
  | "shape"
  | "unsafe-count"
  | "through-id"
  | "unsafe-through-id";

type LogRowsProvenanceParseOutcome =
  | {
      readonly kind: "ok";
      readonly provenance: Exclude<
        LogRowsProvenance,
        { readonly kind: "no-log" }
      >;
    }
  | { readonly kind: "refused"; readonly refusal: LogRowsProvenanceRefusal };

export function parseLogRowsProvenance(
  value: string,
): LogRowsProvenanceParseOutcome {
  if (value === "0") return { kind: "ok", provenance: { kind: "empty" } };
  const matched = logRowsThroughPattern.exec(value);
  if (matched === null) return { kind: "refused", refusal: "shape" };
  const inWindowCount = parseLogRowCount(Number(matched[1]));
  if (inWindowCount === null) {
    return { kind: "refused", refusal: "unsafe-count" };
  }
  const throughId = parseLogRowId(matched[2]);
  if (throughId === null) return { kind: "refused", refusal: "through-id" };
  if (logRowNumberOf(throughId) === null) {
    return { kind: "refused", refusal: "unsafe-through-id" };
  }
  return {
    kind: "ok",
    provenance: { kind: "through", inWindowCount, throughId },
  };
}

export function formatLogRowsProvenance(
  provenance: LogRowsProvenance,
): string | null {
  switch (provenance.kind) {
    case "no-log":
      return null;
    case "empty":
      return "log rows 0";
    case "through":
      return `log rows ${String(provenance.inWindowCount)} through ${provenance.throughId}`;
    default: {
      const unhandled: never = provenance;
      return unhandled;
    }
  }
}

export function logRowsProvenanceFor(input: {
  readonly hasWeeklyLog: boolean;
  readonly rows: readonly {
    readonly id: LogRowId;
    readonly date: LocalDay;
    readonly record?: RecordId;
  }[];
  readonly recordId: RecordId;
  readonly window: ChapterWindowSpan;
}): LogRowsProvenance {
  if (!input.hasWeeklyLog) return { kind: "no-log" };
  let inWindow = 0;
  let highestId: LogRowId | null = null;
  let highestNumber = 0;
  for (const row of input.rows) {
    if (row.record !== undefined && row.record !== input.recordId) continue;
    if (
      row.date >= input.window.firstLocalDate &&
      row.date <= input.window.lastLocalDate
    ) {
      inWindow += 1;
    }
    const rowNumber = logRowNumberOf(row.id);
    if (
      rowNumber !== null &&
      (highestId === null || rowNumber > highestNumber)
    ) {
      highestId = row.id;
      highestNumber = rowNumber;
    }
  }
  if (highestId === null) return { kind: "empty" };
  const inWindowCount = parseLogRowCount(inWindow);
  if (inWindowCount === null) return { kind: "empty" };
  return { kind: "through", inWindowCount, throughId: highestId };
}
