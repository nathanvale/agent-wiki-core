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
  parseRelationshipSection,
  standingFactsBlockOf,
} from "../../section/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";

type StaleFactAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: "stale-fact-unflagged";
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

function parseDraftStandingFacts(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly noteBlockEntry: StandingFactsBlockEntry | null;
}): {
  readonly table: ParsedStandingFactsBlock;
  readonly blockEntry: StandingFactsBlockEntry | null;
  readonly headingLine: number;
} | null {
  const draftBlock = input.draftBlocks.find(
    (block) => block.heading === standingFactsHeading,
  );
  if (draftBlock === undefined) return null;
  const table = parseStandingFactsBlock({ bodyLines: draftBlock.bodyLines });
  const blockEntry =
    draftBlock.provenanceRaw !== null
      ? parseStandingFactsBlockEntry({ raw: draftBlock.provenanceRaw })
      : input.noteBlockEntry;
  return {
    table,
    blockEntry,
    headingLine: draftBlock.headingLine,
  };
}

function auditOneStaleFact(input: {
  readonly stale: StaleFactEntry;
  readonly draftStanding: {
    readonly table: ParsedStandingFactsBlock;
    readonly blockEntry: StandingFactsBlockEntry | null;
  };
  readonly noteBlockEntry: StandingFactsBlockEntry | null;
}): StaleFactAuditFinding | null {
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

export function staleFactAuditFindings(input: {
  readonly staleFacts: readonly StaleFactEntry[];
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly sectionHeadingLine: number;
}): readonly StaleFactAuditFinding[] {
  if (input.staleFacts.length === 0) return [];
  const noteParsed = parseRelationshipSection(
    input.section,
    input.sectionHeading,
  );
  const noteBlockEntry = standingFactsBlockOf(noteParsed)?.blockEntry ?? null;
  const draftStanding = parseDraftStandingFacts({
    draftBlocks: input.draftBlocks,
    noteBlockEntry,
  });
  if (draftStanding === null) {
    return input.staleFacts.map((stale) => ({
      check: "draft-audit",
      kind: "stale-fact-unflagged",
      line: input.sectionHeadingLine,
      detail: `Stale standing fact "${stale.fact}" (as of ${stale.asOf}) is unflagged because the draft omits "Standing facts". Repair: mark row ${String(stale.rowNumber)} "check" or confirm it with a newer As of date and new evidence.`,
    }));
  }
  const findings: StaleFactAuditFinding[] = [];
  for (const stale of input.staleFacts) {
    const finding = auditOneStaleFact({ stale, draftStanding, noteBlockEntry });
    if (finding !== null) findings.push(finding);
  }
  return findings;
}
