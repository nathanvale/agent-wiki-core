import {
  type PrivacyLevel,
  type RecordId,
  privacyLevelExceeds,
} from "../../../note-surface/rules.ts";
import {
  type LocalDay,
  daysBetweenLocalDays,
} from "../../../shared/local-day/rules.ts";
import type { EvidenceEntry } from "../../section/claim-evidence/rules.ts";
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

type EvidencedBlockEntry = {
  readonly rows: ReadonlyMap<
    TableRowNumber,
    { readonly evidence: readonly EvidenceEntry[] }
  >;
};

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

const factBearingKindTable: Readonly<
  Record<CoreLogKind, FactBearingLogKind | null>
> = {
  "fact-new": "fact-new",
  "fact-change": "fact-change",
  health: "health",
  plan: "plan",
  booking: null,
  care: null,
  commitment: null,
  conflict: null,
  correction: null,
  done: null,
  gift: null,
  interaction: null,
  "life-event": null,
  milestone: null,
  "next-time": null,
  "owner-note": null,
  "pattern-confirmed": null,
  "pattern-dismissed": null,
  preference: null,
  repair: null,
  suggestion: null,
  trip: null,
};

function factBearingKindOf(kind: CoreLogKind): FactBearingLogKind | null {
  return factBearingKindTable[kind];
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

export function logIdsOfBlockEntries(
  blockEntries: readonly (EvidencedBlockEntry | null)[],
): ReadonlySet<LogRowId> {
  const cited = new Set<LogRowId>();
  for (const blockEntry of blockEntries) {
    if (blockEntry === null) continue;
    for (const rowMeta of blockEntry.rows.values()) {
      for (const entry of rowMeta.evidence) {
        if (entry.kind === "log") {
          cited.add(entry.id);
        }
      }
    }
  }
  return cited;
}

function withdrawnLogIdsOf(
  rows: readonly WeeklyLogRow[],
  recordId: RecordId,
  extraWithdrawnIds?: ReadonlySet<LogRowId>,
): ReadonlySet<LogRowId> {
  const withdrawn = new Set<LogRowId>(extraWithdrawnIds);
  for (const row of rows) {
    if (
      row.record !== recordId ||
      row.kind.kind !== "core" ||
      row.kind.name !== "correction"
    ) {
      continue;
    }
    for (const refId of row.refs) {
      withdrawn.add(refId);
    }
  }
  return withdrawn;
}

export function uncitedFactRowsForSection(input: {
  readonly rows: readonly WeeklyLogRow[];
  readonly recordId: RecordId;
  readonly window: {
    readonly firstLocalDate: string;
    readonly lastLocalDate: string;
  };
  readonly blockEntries: readonly (EvidencedBlockEntry | null)[];
  readonly noteLevel: PrivacyLevel;
  readonly withdrawnIds?: ReadonlySet<LogRowId>;
}): readonly UncitedFactRowEntry[] {
  const cited = logIdsOfBlockEntries(input.blockEntries);
  const withdrawn = withdrawnLogIdsOf(
    input.rows,
    input.recordId,
    input.withdrawnIds,
  );
  const uncited: UncitedFactRowEntry[] = [];
  for (const row of input.rows) {
    if (row.record !== input.recordId) continue;
    if (
      row.date < input.window.firstLocalDate ||
      row.date > input.window.lastLocalDate
    ) {
      continue;
    }
    const bearingKind =
      row.kind.kind === "core" ? factBearingKindOf(row.kind.name) : null;
    if (bearingKind === null) continue;
    if (cited.has(row.id) || withdrawn.has(row.id)) continue;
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
