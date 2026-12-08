import type { SectionRead } from "../../../note-surface/rules.ts";
import type { StaleFactEntry } from "../../fact-tables/plan/rules.ts";
import {
  type ParsedStandingFactsBlock,
  type StandingFactRow,
  type StandingFactsBlockEntry,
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
  readonly kind: "stale-fact-unflagged" | "provenance-missing";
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

function standingFactRowIdentity(row: StandingFactRow): string | null {
  return row.parsed.kind === "valid-shape" ? row.parsed.fact.trim() : null;
}

function standingFactsRowsChanged(
  noteRows: readonly StandingFactRow[],
  draftRows: readonly StandingFactRow[],
): boolean {
  if (noteRows.length !== draftRows.length) return true;
  for (let index = 0; index < noteRows.length; index += 1) {
    const noteRow = noteRows[index];
    const draftRow = draftRows[index];
    if (noteRow === undefined || draftRow === undefined) return true;
    const noteFact = standingFactRowIdentity(noteRow);
    const draftFact = standingFactRowIdentity(draftRow);
    if (noteFact === null || draftFact === null || noteFact !== draftFact) {
      return true;
    }
  }
  return false;
}

function standingFactsProvenanceFindings(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly draftTable: ParsedStandingFactsBlock;
  readonly noteStandingFacts: ParsedStandingFactsSectionBlock | null;
}): readonly StandingFactsDraftAuditFinding[] {
  if (input.draftBlock.provenanceRaw !== null) return [];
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
  const blockEntry =
    draftBlock.provenanceRaw !== null
      ? parseStandingFactsBlockEntry({ raw: draftBlock.provenanceRaw })
      : noteBlockEntry;
  const findings: StandingFactsDraftAuditFinding[] = [
    ...standingFactsProvenanceFindings({
      draftBlock,
      draftTable: table,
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
