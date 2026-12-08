import type { SectionRead } from "../../../note-surface/rules.ts";
import type { StaleFactEntry } from "../../fact-tables/plan/rules.ts";
import {
  type ParsedStandingFactsBlock,
  type StandingFactRow,
  type StandingFactsBlockEntry,
  type TableRowNumber,
  parseStandingFactsBlock,
  parseStandingFactsBlockEntry,
  standingFactsHeading,
} from "../../fact-tables/rules.ts";
import {
  type ParsedStandingFactsSectionBlock,
  parseRelationshipSection,
  standingFactsBlockOf,
} from "../../section/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";

type StandingFactsDraftAuditFinding = {
  readonly check: "draft-audit";
  readonly kind:
    | "stale-fact-unflagged"
    | "provenance-missing"
    | "provenance-malformed";
  readonly line: number;
  readonly detail: string;
};

function findMatchingDraftRow(input: {
  readonly rows: readonly StandingFactRow[];
  readonly stale: StaleFactEntry;
}): StandingFactRow | null {
  for (const row of input.rows) {
    if (
      row.rowNumber === input.stale.rowNumber &&
      row.parsed.kind === "valid-shape" &&
      row.parsed.fact === input.stale.fact
    ) {
      return row;
    }
  }
  for (const row of input.rows) {
    if (
      row.parsed.kind === "valid-shape" &&
      row.parsed.fact === input.stale.fact
    ) {
      return row;
    }
  }
  return null;
}

function hasNewRowEvidence(input: {
  readonly draftEntry: StandingFactsBlockEntry | null;
  readonly noteEntry: StandingFactsBlockEntry | null;
  readonly draftRowNumber: StandingFactRow["rowNumber"];
  readonly noteRowNumber: StaleFactEntry["rowNumber"];
}): boolean {
  const draftRowMeta = input.draftEntry?.rows.get(input.draftRowNumber);
  if (draftRowMeta === undefined) return false;
  const noteRowMeta = input.noteEntry?.rows.get(input.noteRowNumber);
  if (noteRowMeta === undefined) return true;
  const existingRaws = new Set(noteRowMeta.evidence.map((entry) => entry.raw));
  return draftRowMeta.evidence.some((entry) => !existingRaws.has(entry.raw));
}

function standingFactRowMatches(
  noteRow: StandingFactRow,
  draftRow: StandingFactRow,
): boolean {
  if (
    noteRow.parsed.kind !== "valid-shape" ||
    draftRow.parsed.kind !== "valid-shape"
  ) {
    return false;
  }
  if (noteRow.parsed.asOf === null || draftRow.parsed.asOf === null) {
    return false;
  }
  return (
    noteRow.parsed.fact.trim() === draftRow.parsed.fact.trim() &&
    noteRow.parsed.value.trim() === draftRow.parsed.value.trim() &&
    noteRow.parsed.sinceRaw.trim() === draftRow.parsed.sinceRaw.trim() &&
    noteRow.parsed.asOf.date === draftRow.parsed.asOf.date
  );
}

function standingFactsRowsChanged(
  noteRows: readonly StandingFactRow[],
  draftRows: readonly StandingFactRow[],
): boolean {
  if (noteRows.length !== draftRows.length) return true;
  for (let index = 0; index < noteRows.length; index += 1) {
    const noteRow = noteRows[index];
    const draftRow = draftRows[index];
    if (
      noteRow === undefined ||
      draftRow === undefined ||
      !standingFactRowMatches(noteRow, draftRow)
    ) {
      return true;
    }
  }
  return false;
}

function standingFactsProvenanceEntryFindings(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly draftTable: ParsedStandingFactsBlock;
  readonly parsedMeta: StandingFactsBlockEntry;
}): readonly StandingFactsDraftAuditFinding[] {
  const provenanceLine =
    input.draftBlock.provenanceLine ?? input.draftBlock.headingLine;
  const findings: StandingFactsDraftAuditFinding[] =
    input.parsedMeta.faults.map((fault) => ({
      check: "draft-audit",
      kind: "provenance-malformed",
      line: provenanceLine,
      detail: fault.detail,
    }));
  const visibleRowNumbers = new Set(
    input.draftTable.rows.map((row) => row.rowNumber),
  );
  const metaRowNumbers = new Set<TableRowNumber>(input.parsedMeta.rows.keys());
  for (const fault of input.parsedMeta.faults) {
    if (fault.rowNumber !== null) {
      metaRowNumbers.add(fault.rowNumber);
    }
  }
  for (const row of input.draftTable.rows) {
    if (!metaRowNumbers.has(row.rowNumber)) {
      findings.push({
        check: "draft-audit",
        kind: "provenance-malformed",
        line: row.line,
        detail: `Standing facts row ${String(row.rowNumber)} is missing metadata in the provenance: line. Repair: include "row ${String(row.rowNumber)}: group=<group>; known-by=<known-by>; evidence=<entries>" aligned 1-to-1 with every visible row.`,
      });
    }
  }
  for (const rowNumber of metaRowNumbers) {
    if (!visibleRowNumbers.has(rowNumber)) {
      findings.push({
        check: "draft-audit",
        kind: "provenance-malformed",
        line: provenanceLine,
        detail: `Standing facts provenance: line names row ${String(rowNumber)}, which has no visible row in the table. Repair: remove row ${String(rowNumber)} from the provenance: line or align row numbers 1-to-1 with the table.`,
      });
    }
  }
  return findings;
}

function standingFactsProvenanceFindings(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly draftTable: ParsedStandingFactsBlock;
  readonly draftBlockEntry: StandingFactsBlockEntry | null;
  readonly noteStandingFacts: ParsedStandingFactsSectionBlock | null;
}): readonly StandingFactsDraftAuditFinding[] {
  if (input.draftBlockEntry !== null) {
    return standingFactsProvenanceEntryFindings({
      draftBlock: input.draftBlock,
      draftTable: input.draftTable,
      parsedMeta: input.draftBlockEntry,
    });
  }
  if (
    input.noteStandingFacts === null ||
    input.noteStandingFacts.blockEntry === null
  ) {
    return [
      {
        check: "draft-audit",
        kind: "provenance-missing",
        line: input.draftBlock.headingLine,
        detail:
          'New Standing facts block is missing its provenance: line. Repair: end the Standing facts block with "provenance: row 1: group=<group>; known-by=<known-by>; evidence=<entries>".',
      },
    ];
  }
  if (
    standingFactsRowsChanged(
      input.noteStandingFacts.table.rows,
      input.draftTable.rows,
    )
  ) {
    return [
      {
        check: "draft-audit",
        kind: "provenance-missing",
        line: input.draftBlock.headingLine,
        detail:
          'Standing facts rows changed without an updated provenance: line. Repair: end the Standing facts block with "provenance: row 1: ..." aligned 1-to-1 with every visible row.',
      },
    ];
  }
  return [];
}

function auditOneStaleFact(input: {
  readonly stale: StaleFactEntry;
  readonly draftStanding: {
    readonly table: ParsedStandingFactsBlock;
    readonly blockEntry: StandingFactsBlockEntry | null;
  };
  readonly noteBlockEntry: StandingFactsBlockEntry | null;
}): StandingFactsDraftAuditFinding | null {
  const { stale, draftStanding, noteBlockEntry } = input;
  const matched = findMatchingDraftRow({
    rows: draftStanding.table.rows,
    stale,
  });
  if (matched === null || matched.parsed.kind !== "valid-shape") return null;
  const asOf = matched.parsed.asOf;
  if (asOf === null || asOf.mark === "check") return null;
  if (asOf.date > stale.asOf) {
    if (
      hasNewRowEvidence({
        draftEntry: draftStanding.blockEntry,
        noteEntry: noteBlockEntry,
        draftRowNumber: matched.rowNumber,
        noteRowNumber: stale.rowNumber,
      })
    ) {
      return null;
    }
    return {
      check: "draft-audit",
      kind: "stale-fact-unflagged",
      line: matched.line,
      detail: `Stale standing fact "${stale.fact}" advanced As of to ${asOf.date} without new evidence in its block entry. Repair: add new evidence in the Standing facts provenance line or mark the row "check".`,
    };
  }
  return {
    check: "draft-audit",
    kind: "stale-fact-unflagged",
    line: matched.line,
    detail: `Stale standing fact "${stale.fact}" (as of ${stale.asOf}, ${String(stale.ageDays)} days old; limit ${String(stale.limitDays)} days) is left unchanged. Repair: mark As of "${stale.asOf} check" or confirm it with a newer As of date and new evidence.`,
  };
}

export function standingFactsAuditFindings(input: {
  readonly staleFacts: readonly StaleFactEntry[];
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly sectionHeadingLine: number;
}): readonly StandingFactsDraftAuditFinding[] {
  const draftBlock = input.draftBlocks.find(
    (block) => block.heading === standingFactsHeading,
  );
  if (draftBlock === undefined && input.staleFacts.length === 0) return [];
  const noteParsed = parseRelationshipSection(
    input.section,
    input.sectionHeading,
  );
  const noteStandingFacts = standingFactsBlockOf(noteParsed);
  const noteBlockEntry = noteStandingFacts?.blockEntry ?? null;
  if (draftBlock === undefined) {
    return input.staleFacts.map((stale) => ({
      check: "draft-audit",
      kind: "stale-fact-unflagged",
      line: input.sectionHeadingLine,
      detail: `Stale standing fact "${stale.fact}" (as of ${stale.asOf}) is unflagged because the draft omits "Standing facts". Repair: mark row ${String(stale.rowNumber)} "check" or confirm it with a newer As of date and new evidence.`,
    }));
  }
  const table = parseStandingFactsBlock({ bodyLines: draftBlock.bodyLines });
  const draftBlockEntry =
    draftBlock.provenanceRaw !== null
      ? parseStandingFactsBlockEntry({ raw: draftBlock.provenanceRaw })
      : null;
  const blockEntry = draftBlockEntry ?? noteBlockEntry;
  const findings: StandingFactsDraftAuditFinding[] = [
    ...standingFactsProvenanceFindings({
      draftBlock,
      draftTable: table,
      draftBlockEntry,
      noteStandingFacts,
    }),
  ];
  for (const stale of input.staleFacts) {
    const finding = auditOneStaleFact({
      stale,
      draftStanding: { table, blockEntry },
      noteBlockEntry,
    });
    if (finding !== null) findings.push(finding);
  }
  return findings;
}
