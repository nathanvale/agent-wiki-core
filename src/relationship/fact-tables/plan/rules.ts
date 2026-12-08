import {
  type EverydayPrivacyLevel,
  type RecordId,
  privacyLevelExceeds,
} from "../../../note-surface/rules.ts";
import {
  type LocalDay,
  daysBetweenLocalDays,
} from "../../../shared/local-day/rules.ts";
import type {
  CoreLogKind,
  LogRowId,
  LogRowPrivacyLevel,
  WeeklyLogRow,
} from "../../weekly-log/rules.ts";
import {
  type AgeLimitDays,
  type FactGroup,
  type ParsedStandingFactsBlock,
  type StandingFactsBlockEntry,
  type TableRowNumber,
  standingFactAgeLimits,
} from "../rules.ts";

type FactBearingLogKind = "fact-new" | "fact-change" | "health" | "plan";

export type StaleFactEntry = {
  readonly rowNumber: TableRowNumber;
  readonly fact: string;
  readonly factGroup: FactGroup;
  readonly asOf: LocalDay;
  readonly mark: "confirmed" | "check";
  readonly ageDays: number;
  readonly limitDays: AgeLimitDays;
};

export type UncitedFactRowEntry = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly kind: FactBearingLogKind;
  readonly what: string;
  readonly level: LogRowPrivacyLevel;
};

function factBearingKindOf(kind: CoreLogKind): FactBearingLogKind | null {
  switch (kind) {
    case "fact-new":
    case "fact-change":
    case "health":
    case "plan":
      return kind;
    case "booking":
    case "commitment":
    case "conflict":
    case "correction":
    case "gift":
    case "interaction":
    case "life-event":
    case "milestone":
    case "preference":
    case "repair":
    case "trip":
      return null;
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

export function staleFactsForSection(input: {
  readonly standingFacts: ParsedStandingFactsBlock | null;
  readonly blockEntry: StandingFactsBlockEntry | null;
  readonly today: LocalDay;
}): readonly StaleFactEntry[] {
  if (input.standingFacts === null || input.blockEntry === null) return [];
  const stale: StaleFactEntry[] = [];
  for (const row of input.standingFacts.rows) {
    if (row.parsed.kind !== "valid-shape" || row.parsed.asOf === null) continue;
    const meta = input.blockEntry.rows.get(row.rowNumber);
    if (meta === undefined) continue;
    const factGroup = meta.classification.factGroup;
    const policy = standingFactAgeLimits[factGroup];
    if (policy.kind === "never-stale") continue;
    const ageDays = daysBetweenLocalDays(row.parsed.asOf.date, input.today);
    if (ageDays > policy.limitDays) {
      stale.push({
        rowNumber: row.rowNumber,
        fact: row.parsed.fact,
        factGroup,
        asOf: row.parsed.asOf.date,
        mark: row.parsed.asOf.mark,
        ageDays,
        limitDays: policy.limitDays,
      });
    }
  }
  return stale;
}

function citedLogIdsOf(
  blockEntry: StandingFactsBlockEntry | null,
): ReadonlySet<LogRowId> {
  const cited = new Set<LogRowId>();
  if (blockEntry === null) return cited;
  for (const rowMeta of blockEntry.rows.values()) {
    for (const entry of rowMeta.evidence) {
      if (entry.kind === "log") {
        cited.add(entry.id);
      }
    }
  }
  return cited;
}

export function uncitedFactRowsForSection(input: {
  readonly rows: readonly WeeklyLogRow[];
  readonly recordId: RecordId;
  readonly window: {
    readonly firstLocalDate: string;
    readonly lastLocalDate: string;
  };
  readonly blockEntry: StandingFactsBlockEntry | null;
  readonly noteLevel: EverydayPrivacyLevel;
}): readonly UncitedFactRowEntry[] {
  const cited = citedLogIdsOf(input.blockEntry);
  const uncited: UncitedFactRowEntry[] = [];
  for (const row of input.rows) {
    if (row.record !== input.recordId) continue;
    if (
      row.date < input.window.firstLocalDate ||
      row.date > input.window.lastLocalDate
    ) {
      continue;
    }
    const bearingKind = factBearingKindOf(row.kind);
    if (bearingKind === null) continue;
    if (cited.has(row.id)) continue;
    if (privacyLevelExceeds(row.level, input.noteLevel)) continue;
    uncited.push({
      id: row.id,
      date: row.date,
      kind: bearingKind,
      what: row.what,
      level: row.level,
    });
  }
  return uncited;
}
