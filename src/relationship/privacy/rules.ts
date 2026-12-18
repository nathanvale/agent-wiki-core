import {
  type PrivacyLevel,
  privacyLevelExceeds,
} from "../../note-surface/rules.ts";
import type { LocalDay } from "../../shared/local-day/rules.ts";
import {
  type LogKind,
  type LogRowId,
  type WeeklyLogRow,
  logRowIdOrder,
  logRowNumberOf,
} from "../weekly-log/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export const defaultWikiHighestLevel: PrivacyLevel = "high";

export function wikiHighestLevelOf(relationship?: {
  readonly highestLevel?: PrivacyLevel;
}): PrivacyLevel {
  return relationship?.highestLevel ?? defaultWikiHighestLevel;
}

type LevelAboveWikiFinding = {
  readonly path: string;
  readonly check: "archetype";
  readonly kind: "level-above-wiki";
  readonly detail: string;
};

export function wikiHighestLevelFinding(
  input:
    | {
        readonly subject: "note";
        readonly path: string;
        readonly level: PrivacyLevel;
        readonly highestLevel: PrivacyLevel;
      }
    | {
        readonly subject: "log-row";
        readonly path: string;
        readonly rowId: string;
        readonly line: number;
        readonly level: PrivacyLevel;
        readonly highestLevel: PrivacyLevel;
      },
): LevelAboveWikiFinding {
  if (input.subject === "note") {
    return {
      path: input.path,
      check: "archetype",
      kind: "level-above-wiki",
      detail: refusalLine({
        problem: `Composed privacy level "${input.level}" exceeds wiki highest level "${input.highestLevel}".`,
        repair: `lower the note's archetype privacy level to "${input.highestLevel}" or below, raise relationship.highestLevel if the note surface allows it, or move the note to locked storage.`,
      }),
    };
  }
  return {
    path: input.path,
    check: "archetype",
    kind: "level-above-wiki",
    detail: refusalLine({
      problem: `Log row ${input.rowId} at line ${String(input.line)} has privacy level "${input.level}", which exceeds wiki highest level "${input.highestLevel}".`,
      repair: `keep "${input.level}" events in locked storage instead of this wiki's weekly log, or raise relationship.highestLevel if the note surface allows it.`,
    }),
  };
}

export function weeklyLogLevelFindings(
  rows: readonly WeeklyLogRow[],
  highestLevel: PrivacyLevel,
): readonly LevelAboveWikiFinding[] {
  const findings: LevelAboveWikiFinding[] = [];
  for (const row of rows) {
    if (!privacyLevelExceeds(row.level, highestLevel)) continue;
    findings.push(
      wikiHighestLevelFinding({
        subject: "log-row",
        path: row.file,
        rowId: row.id,
        line: row.line,
        level: row.level,
        highestLevel,
      }),
    );
  }
  return findings;
}

function privacyRefusedMessage(input: {
  readonly recordId?: string;
  readonly path: string;
  readonly noteLevel: PrivacyLevel;
  readonly highestLevel: PrivacyLevel;
}): string {
  const target =
    input.recordId === undefined
      ? `Note "${input.path}"`
      : `Record "${input.recordId}"`;
  return refusalLine({
    problem: `${target} has composed privacy level "${input.noteLevel}", which exceeds wiki highest level "${input.highestLevel}" (privacy-refused).`,
    repair: `move the note to locked storage, lower its archetype privacy level to "${input.highestLevel}" or below, or raise relationship.highestLevel if the note surface allows it.`,
  });
}

export function notePrivacyRefusal(input: {
  readonly recordId?: string;
  readonly path: string;
  readonly noteLevel: PrivacyLevel;
  readonly highestLevel?: PrivacyLevel;
}): string | null {
  const highestLevel = input.highestLevel ?? defaultWikiHighestLevel;
  return privacyLevelExceeds(input.noteLevel, highestLevel)
    ? privacyRefusedMessage({
        ...(input.recordId === undefined ? {} : { recordId: input.recordId }),
        path: input.path,
        noteLevel: input.noteLevel,
        highestLevel,
      })
    : null;
}

type WithheldLogRow = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly kind: LogKind;
};

export type WithheldRowSummary = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly kind: LogKind["name"];
};

export type PrivacyLogRowProjection = {
  readonly visible: readonly WeeklyLogRow[];
  readonly withheld: readonly WithheldLogRow[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly citedLocators: ReadonlySet<string>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
  readonly totalRowCount: number;
};

export function withdrawnLogRowIds(
  rows: readonly WeeklyLogRow[],
): ReadonlySet<LogRowId> {
  const rowsById = new Map<LogRowId, WeeklyLogRow>(
    rows.map((row) => [row.id, row]),
  );
  const descendingRows = rows.toSorted((left, right) =>
    logRowIdOrder(right.id, left.id),
  );
  const withdrawnIds = new Set<LogRowId>();
  for (const row of descendingRows) {
    if (row.kind.kind !== "core" || row.kind.name !== "correction") continue;
    if (withdrawnIds.has(row.id)) continue;
    const correctionNumber = logRowNumberOf(row.id);
    if (correctionNumber === null) continue;
    for (const refId of row.refs) {
      const refNumber = logRowNumberOf(refId);
      const target = rowsById.get(refId);
      if (
        refNumber !== null &&
        refNumber < correctionNumber &&
        (target === undefined || target.record === row.record)
      ) {
        withdrawnIds.add(refId);
      }
    }
  }
  return withdrawnIds;
}

export function projectLogRowsByPrivacy(input: {
  readonly rows: readonly WeeklyLogRow[];
  readonly noteLevel: PrivacyLevel;
}): PrivacyLogRowProjection {
  const visible: WeeklyLogRow[] = [];
  const withheld: WithheldLogRow[] = [];
  const withheldIds = new Set<LogRowId>();
  const citedLocators = new Set<string>();
  const withdrawnIds = withdrawnLogRowIds(input.rows);
  for (const row of input.rows) {
    for (const entry of row.evidence) {
      if (entry.kind === "locator") {
        citedLocators.add(entry.raw);
      }
    }
    if (privacyLevelExceeds(row.level, input.noteLevel)) {
      withheld.push({ id: row.id, date: row.date, kind: row.kind });
      withheldIds.add(row.id);
    } else {
      visible.push(row);
    }
  }
  return {
    visible,
    withheld,
    withheldIds,
    citedLocators,
    withdrawnIds,
    totalRowCount: input.rows.length,
  };
}

export function withheldRowSummaries(
  projection: PrivacyLogRowProjection,
): readonly WithheldRowSummary[] {
  return projection.withheld.map((row) => ({
    id: row.id,
    date: row.date,
    kind: row.kind.name,
  }));
}
