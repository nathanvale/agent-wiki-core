import {
  type EverydayPrivacyLevel,
  type SectionRead,
  privacyLevelExceeds,
} from "../../../note-surface/rules.ts";
import {
  type StaleFactEntry,
  type UncitedFactRowEntry,
  logIdsOfBlockEntries,
} from "../../fact-tables/plan/rules.ts";
import {
  type ParsedPlansBlock,
  parsePlansBlock,
  parsePlansBlockEntry,
  plansHeading,
} from "../../fact-tables/plans/rules.ts";
import {
  type StandingFactRow,
  parseStandingFactsBlock,
  parseStandingFactsBlockEntry,
  standingFactsHeading,
} from "../../fact-tables/rules.ts";
import type {
  FactTableEntryFault,
  TableRowNumber,
} from "../../fact-tables/shared/rules.ts";
import {
  type ParsedSupersededFactsBlock,
  type SupersededFactRow,
  parseSupersededFactsBlock,
  parseSupersededFactsBlockEntry,
  supersededFactsHeading,
} from "../../fact-tables/superseded/rules.ts";
import type { EvidenceEntry } from "../../section/claim-evidence/rules.ts";
import {
  parseRelationshipSection,
  plansBlockOf,
  standingFactsBlockOf,
  supersededFactsBlockOf,
} from "../../section/rules.ts";
import type { LogRowId, WeeklyLogRow } from "../../weekly-log/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";
import {
  factTableProvenanceFindings,
  plansRowsChanged,
  standingFactsRowsChanged,
  supersededFactsRowsChanged,
  supersededRowTextKey,
} from "./provenance/rules.ts";
import { staleFactDraftFindings } from "./stale/rules.ts";

type FactTableDraftAuditFinding = {
  readonly check: "draft-audit";
  readonly kind:
    | "stale-fact-unflagged"
    | "provenance-missing"
    | "provenance-malformed"
    | "fact-row-uncited"
    | "fact-privacy-exceeds-note"
    | "fact-dropped"
    | "superseded-fact-changed";
  readonly line: number;
  readonly detail: string;
};

type EvidencedBlockEntry = {
  readonly rows: ReadonlyMap<
    TableRowNumber,
    { readonly evidence: readonly EvidenceEntry[] }
  >;
  readonly faults: readonly FactTableEntryFault[];
};

const classifiedRowExample =
  "group=<group>; known-by=<known-by>; evidence=<entries>";
const planRowExample = "evidence=<entries>";

function factValuePairKey(fact: string, value: string): string {
  return `${fact.trim().toLowerCase()}\u0000${value.trim().toLowerCase()}`;
}

function droppedStandingFactFindings(input: {
  readonly noteRows: readonly StandingFactRow[];
  readonly draftRows: readonly StandingFactRow[];
  readonly draftSupersededRows: readonly SupersededFactRow[];
  readonly fallbackLine: number;
}): readonly FactTableDraftAuditFinding[] {
  if (input.noteRows.length === 0) return [];
  const draftStandingKeys = new Set<string>();
  for (const row of input.draftRows) {
    if (row.parsed.kind === "valid-shape") {
      draftStandingKeys.add(
        factValuePairKey(row.parsed.fact, row.parsed.value),
      );
    }
  }
  const draftSupersededWithUntilKeys = new Set<string>();
  for (const row of input.draftSupersededRows) {
    if (
      row.parsed.kind === "valid-shape" &&
      row.parsed.until !== null &&
      row.parsed.until.kind !== "none"
    ) {
      draftSupersededWithUntilKeys.add(
        factValuePairKey(row.parsed.fact, row.parsed.value),
      );
    }
  }
  const findings: FactTableDraftAuditFinding[] = [];
  for (const noteRow of input.noteRows) {
    if (noteRow.parsed.kind !== "valid-shape") continue;
    const key = factValuePairKey(noteRow.parsed.fact, noteRow.parsed.value);
    if (draftStandingKeys.has(key) || draftSupersededWithUntilKeys.has(key)) {
      continue;
    }
    findings.push({
      check: "draft-audit",
      kind: "fact-dropped",
      line: input.fallbackLine,
      detail: `Standing fact "${noteRow.parsed.fact}" was removed without moving it to Superseded facts with an Until date. Repair: keep the row in Standing facts or add a matching Superseded facts row with Until.`,
    });
  }
  return findings;
}

function droppedPlanFindings(input: {
  readonly notePlans: ParsedPlansBlock | null;
  readonly draftPlans: ParsedPlansBlock | null;
  readonly fallbackLine: number;
}): readonly FactTableDraftAuditFinding[] {
  if (input.notePlans === null) return [];
  const draftPlanTexts = new Set<string>();
  for (const row of input.draftPlans?.rows ?? []) {
    if (row.parsed.kind === "valid-shape") {
      draftPlanTexts.add(row.parsed.plan.trim().toLowerCase());
    }
  }
  const findings: FactTableDraftAuditFinding[] = [];
  for (const noteRow of input.notePlans.rows) {
    if (
      noteRow.parsed.kind !== "valid-shape" ||
      noteRow.parsed.planStatus !== "open"
    ) {
      continue;
    }
    if (draftPlanTexts.has(noteRow.parsed.plan.trim().toLowerCase())) continue;
    findings.push({
      check: "draft-audit",
      kind: "fact-dropped",
      line: input.fallbackLine,
      detail: `Open plan row "${noteRow.parsed.plan}" was removed from Plans. Repair: keep open plans in Plans, or mark the plan "done" or "dropped" before removing it.`,
    });
  }
  return findings;
}

function supersededImmutableFindings(input: {
  readonly noteSuperseded: ParsedSupersededFactsBlock | null;
  readonly draftSuperseded: ParsedSupersededFactsBlock | null;
  readonly fallbackLine: number;
}): readonly FactTableDraftAuditFinding[] {
  if (input.noteSuperseded === null || input.noteSuperseded.rows.length === 0) {
    return [];
  }
  const draftCounts = new Map<string, number>();
  for (const row of input.draftSuperseded?.rows ?? []) {
    const signature = supersededRowTextKey(row);
    if (signature === null) continue;
    draftCounts.set(signature, (draftCounts.get(signature) ?? 0) + 1);
  }
  const findings: FactTableDraftAuditFinding[] = [];
  for (const noteRow of input.noteSuperseded.rows) {
    const signature = supersededRowTextKey(noteRow);
    if (signature === null) continue;
    const remaining = draftCounts.get(signature) ?? 0;
    if (remaining > 0) {
      draftCounts.set(signature, remaining - 1);
      continue;
    }
    const label =
      noteRow.parsed.kind === "valid-shape"
        ? noteRow.parsed.fact
        : `row ${String(noteRow.rowNumber)}`;
    findings.push({
      check: "draft-audit",
      kind: "superseded-fact-changed",
      line: input.fallbackLine,
      detail: `Superseded fact "${label}" was edited or removed. Repair: keep every existing Superseded facts row unchanged; Superseded facts is append-only.`,
    });
  }
  return findings;
}

function privacyFindingsForTable(input: {
  readonly tableHeading: string;
  readonly blockEntry: EvidencedBlockEntry | null;
  readonly rowLineByNumber: ReadonlyMap<TableRowNumber, number>;
  readonly fallbackLine: number;
  readonly logRowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly noteLevel: EverydayPrivacyLevel;
}): readonly FactTableDraftAuditFinding[] {
  if (input.blockEntry === null) return [];
  const findings: FactTableDraftAuditFinding[] = [];
  for (const [rowNumber, rowMeta] of input.blockEntry.rows) {
    const line = input.rowLineByNumber.get(rowNumber) ?? input.fallbackLine;
    for (const entry of rowMeta.evidence) {
      if (entry.kind !== "log") continue;
      const logRow = input.logRowsById.get(entry.id);
      if (logRow === undefined) continue;
      if (!privacyLevelExceeds(logRow.level, input.noteLevel)) continue;
      findings.push({
        check: "draft-audit",
        kind: "fact-privacy-exceeds-note",
        line,
        detail: `${input.tableHeading} row ${String(rowNumber)} cites log row "${entry.id}" (privacy level "${logRow.level}"), which exceeds this note's privacy level "${input.noteLevel}". Repair: remove the citation from this note or raise the note's archetype privacy level.`,
      });
    }
  }
  return findings;
}

type ResolvedDraftTable<TTable, TMeta> = {
  readonly block: ParsedDraftBlock | undefined;
  readonly table: TTable | null;
  readonly draftMeta: TMeta | null;
  readonly effectiveMeta: TMeta | null;
};

function resolveDraftTable<TTable, TMeta>(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly heading: string;
  readonly parseTable: (bodyLines: ParsedDraftBlock["bodyLines"]) => TTable;
  readonly parseMeta: (raw: string) => TMeta;
  readonly noteMeta: TMeta | null;
}): ResolvedDraftTable<TTable, TMeta> {
  const block = input.draftBlocks.find((b) => b.heading === input.heading);
  if (block === undefined) {
    return {
      block: undefined,
      table: null,
      draftMeta: null,
      effectiveMeta: null,
    };
  }
  const table = input.parseTable(block.bodyLines);
  const draftMeta =
    block.provenanceRaw !== null ? input.parseMeta(block.provenanceRaw) : null;
  return {
    block,
    table,
    draftMeta,
    effectiveMeta: draftMeta ?? input.noteMeta,
  };
}

function tablePrivacyFindingsIfPresent(input: {
  readonly tableHeading: string;
  readonly block: ParsedDraftBlock | undefined;
  readonly rows:
    | readonly { readonly rowNumber: TableRowNumber; readonly line: number }[]
    | undefined;
  readonly effectiveMeta: EvidencedBlockEntry | null;
  readonly logRowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly noteLevel: EverydayPrivacyLevel;
}): readonly FactTableDraftAuditFinding[] {
  if (input.block === undefined || input.rows === undefined) return [];
  return privacyFindingsForTable({
    tableHeading: input.tableHeading,
    blockEntry: input.effectiveMeta,
    rowLineByNumber: new Map(
      input.rows.map((row) => [row.rowNumber, row.line]),
    ),
    fallbackLine: input.block.provenanceLine ?? input.block.headingLine,
    logRowsById: input.logRowsById,
    noteLevel: input.noteLevel,
  });
}

function uncitedFactRowFindings(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly uncitedFactRows: readonly UncitedFactRowEntry[];
  readonly blockEntries: readonly (EvidencedBlockEntry | null)[];
}): readonly FactTableDraftAuditFinding[] {
  if (input.singleNewChapter === null || input.uncitedFactRows.length === 0) {
    return [];
  }
  const citedInDraft = logIdsOfBlockEntries(input.blockEntries);
  const findings: FactTableDraftAuditFinding[] = [];
  for (const row of input.uncitedFactRows) {
    if (citedInDraft.has(row.id)) continue;
    findings.push({
      check: "draft-audit",
      kind: "fact-row-uncited",
      line: input.singleNewChapter.headingLine,
      detail: `Weekly log row "${row.id}" (${row.kind}) is not cited by any fact table row's block entry. Repair: cite "log ${row.id}" in a Standing facts, Plans, or Superseded facts row provenance line, or withdraw it with a correction log row.`,
    });
  }
  return findings;
}

function provenanceForTableIfPresent<
  TRow extends { readonly rowNumber: TableRowNumber; readonly line: number },
>(input: {
  readonly tableHeading: string;
  readonly rowExample: string;
  readonly resolved: ResolvedDraftTable<
    { readonly rows: readonly TRow[] },
    EvidencedBlockEntry
  >;
  readonly noteRows: readonly TRow[] | null;
  readonly hasNoteBlockEntry: boolean;
  readonly rowsChanged: (
    noteRows: readonly TRow[],
    draftRows: readonly TRow[],
  ) => boolean;
}): readonly FactTableDraftAuditFinding[] {
  if (input.resolved.block === undefined || input.resolved.table === null) {
    return [];
  }
  return factTableProvenanceFindings({
    tableHeading: input.tableHeading,
    rowExample: input.rowExample,
    draftBlock: input.resolved.block,
    visibleRows: input.resolved.table.rows,
    draftBlockEntry: input.resolved.draftMeta,
    hasNoteBlockEntry: input.hasNoteBlockEntry,
    rowsChanged:
      input.noteRows === null ||
      input.rowsChanged(input.noteRows, input.resolved.table.rows),
  });
}

function resolveAllDraftTables(
  draftBlocks: readonly ParsedDraftBlock[],
  noteParsed: ReturnType<typeof parseRelationshipSection>,
) {
  const noteStanding = standingFactsBlockOf(noteParsed);
  const notePlans = plansBlockOf(noteParsed);
  const noteSuperseded = supersededFactsBlockOf(noteParsed);
  const standing = resolveDraftTable({
    draftBlocks,
    heading: standingFactsHeading,
    parseTable: (bodyLines) => parseStandingFactsBlock({ bodyLines }),
    parseMeta: (raw) => parseStandingFactsBlockEntry({ raw }),
    noteMeta: noteStanding?.blockEntry ?? null,
  });
  const plans = resolveDraftTable({
    draftBlocks,
    heading: plansHeading,
    parseTable: (bodyLines) => parsePlansBlock({ bodyLines }),
    parseMeta: (raw) => parsePlansBlockEntry({ raw }),
    noteMeta: notePlans?.blockEntry ?? null,
  });
  const superseded = resolveDraftTable({
    draftBlocks,
    heading: supersededFactsHeading,
    parseTable: (bodyLines) => parseSupersededFactsBlock({ bodyLines }),
    parseMeta: (raw) => parseSupersededFactsBlockEntry({ raw }),
    noteMeta: noteSuperseded?.blockEntry ?? null,
  });
  return {
    noteStanding,
    notePlans,
    noteSuperseded,
    standing,
    plans,
    superseded,
  };
}

function allTableProvenanceFindings(
  resolved: ReturnType<typeof resolveAllDraftTables>,
): readonly FactTableDraftAuditFinding[] {
  return [
    ...provenanceForTableIfPresent({
      tableHeading: standingFactsHeading,
      rowExample: classifiedRowExample,
      resolved: resolved.standing,
      noteRows: resolved.noteStanding?.table.rows ?? null,
      hasNoteBlockEntry: resolved.noteStanding?.blockEntry != null,
      rowsChanged: standingFactsRowsChanged,
    }),
    ...provenanceForTableIfPresent({
      tableHeading: plansHeading,
      rowExample: planRowExample,
      resolved: resolved.plans,
      noteRows: resolved.notePlans?.table.rows ?? null,
      hasNoteBlockEntry: resolved.notePlans?.blockEntry != null,
      rowsChanged: plansRowsChanged,
    }),
    ...provenanceForTableIfPresent({
      tableHeading: supersededFactsHeading,
      rowExample: classifiedRowExample,
      resolved: resolved.superseded,
      noteRows: resolved.noteSuperseded?.table.rows ?? null,
      hasNoteBlockEntry: resolved.noteSuperseded?.blockEntry != null,
      rowsChanged: supersededFactsRowsChanged,
    }),
  ];
}

function allTablePrivacyFindings(
  resolved: ReturnType<typeof resolveAllDraftTables>,
  logRowsById: ReadonlyMap<LogRowId, WeeklyLogRow>,
  noteLevel: EverydayPrivacyLevel,
): readonly FactTableDraftAuditFinding[] {
  return [
    ...tablePrivacyFindingsIfPresent({
      tableHeading: standingFactsHeading,
      block: resolved.standing.block,
      rows: resolved.standing.table?.rows,
      effectiveMeta: resolved.standing.effectiveMeta,
      logRowsById,
      noteLevel,
    }),
    ...tablePrivacyFindingsIfPresent({
      tableHeading: plansHeading,
      block: resolved.plans.block,
      rows: resolved.plans.table?.rows,
      effectiveMeta: resolved.plans.effectiveMeta,
      logRowsById,
      noteLevel,
    }),
    ...tablePrivacyFindingsIfPresent({
      tableHeading: supersededFactsHeading,
      block: resolved.superseded.block,
      rows: resolved.superseded.table?.rows,
      effectiveMeta: resolved.superseded.effectiveMeta,
      logRowsById,
      noteLevel,
    }),
  ];
}

export function factTableAuditFindings(input: {
  readonly staleFacts: readonly StaleFactEntry[];
  readonly uncitedFactRows: readonly UncitedFactRowEntry[];
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly sectionHeadingLine: number;
  readonly weeklyLogRows: readonly WeeklyLogRow[];
  readonly noteLevel: EverydayPrivacyLevel;
}): readonly FactTableDraftAuditFinding[] {
  const noteParsed = parseRelationshipSection(
    input.section,
    input.sectionHeading,
  );
  const resolved = resolveAllDraftTables(input.draftBlocks, noteParsed);
  const logRowsById = new Map<LogRowId, WeeklyLogRow>(
    input.weeklyLogRows.map((row) => [row.id, row]),
  );

  return [
    ...allTableProvenanceFindings(resolved),
    ...staleFactDraftFindings({
      staleFacts: input.staleFacts,
      draftStandingTable: resolved.standing.table,
      effectiveStandingEntry: resolved.standing.effectiveMeta,
      noteStandingEntry: resolved.noteStanding?.blockEntry ?? null,
      sectionHeadingLine: input.sectionHeadingLine,
    }),
    ...droppedStandingFactFindings({
      noteRows: resolved.noteStanding?.table.rows ?? [],
      draftRows: resolved.standing.table?.rows ?? [],
      draftSupersededRows: resolved.superseded.table?.rows ?? [],
      fallbackLine:
        resolved.standing.block?.headingLine ?? input.sectionHeadingLine,
    }),
    ...droppedPlanFindings({
      notePlans: resolved.notePlans?.table ?? null,
      draftPlans: resolved.plans.table,
      fallbackLine:
        resolved.plans.block?.headingLine ?? input.sectionHeadingLine,
    }),
    ...supersededImmutableFindings({
      noteSuperseded: resolved.noteSuperseded?.table ?? null,
      draftSuperseded: resolved.superseded.table,
      fallbackLine:
        resolved.superseded.block?.headingLine ?? input.sectionHeadingLine,
    }),
    ...uncitedFactRowFindings({
      singleNewChapter: input.singleNewChapter,
      uncitedFactRows: input.uncitedFactRows,
      blockEntries: [
        resolved.standing.effectiveMeta,
        resolved.plans.effectiveMeta,
        resolved.superseded.effectiveMeta,
      ],
    }),
    ...allTablePrivacyFindings(resolved, logRowsById, input.noteLevel),
  ];
}
