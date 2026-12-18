import {
  type PrivacyLevel,
  privacyLevelExceeds,
} from "../../../../note-surface/rules.ts";
import {
  type TableRowNumber,
  extractValidRowEntries,
  parseFactTableLines,
  parseNonEmptyEvidence,
} from "../../../fact-tables/shared/rules.ts";
import type { SectionBodyLine } from "../../../section/body/rules.ts";
import type { EvidenceEntry } from "../../../section/claim-evidence/rules.ts";
import type { LogRowId, WeeklyLogRow } from "../../../weekly-log/rules.ts";
import type { ArchetypeSection } from "../../table/rules.ts";
import { normalizedSectionTitle } from "../rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

type ArchetypeSectionEvidenceRow = {
  readonly heading: string;
  readonly rowNumber: TableRowNumber;
  readonly line: number;
  readonly evidence: readonly EvidenceEntry[];
};

export function archetypeSectionEvidenceRows(input: {
  readonly blocks: readonly {
    readonly heading: string;
    readonly bodyLines: readonly SectionBodyLine[];
  }[];
  readonly composedSections: readonly ArchetypeSection[];
}): readonly ArchetypeSectionEvidenceRow[] {
  if (input.composedSections.length === 0) return [];
  const sectionsByTitle = new Map(
    input.composedSections.map((section) => [
      normalizedSectionTitle(section),
      section,
    ]),
  );
  const rows: ArchetypeSectionEvidenceRow[] = [];
  for (const block of input.blocks) {
    const section = sectionsByTitle.get(block.heading);
    if (section === undefined) continue;
    const expectedHeader = [...section.columns, "Evidence"];
    const shell = parseFactTableLines({
      bodyLines: block.bodyLines,
      expectedHeader,
    });
    for (const raw of shell.rawRows) {
      const entries = extractValidRowEntries(raw, expectedHeader.length);
      if (entries === null) continue;
      const evidenceRaw = entries[entries.length - 1] ?? "";
      const evidence = parseNonEmptyEvidence(evidenceRaw);
      if (evidence === null) continue;
      rows.push({
        heading: block.heading,
        rowNumber: raw.rowNumber,
        line: raw.line,
        evidence,
      });
    }
  }
  return rows;
}

export function archetypeSectionPrivacyFindings(input: {
  readonly draftBlocks: readonly {
    readonly heading: string;
    readonly bodyLines: readonly SectionBodyLine[];
  }[];
  readonly composedSections: readonly ArchetypeSection[];
  readonly weeklyLogRows: readonly WeeklyLogRow[];
  readonly noteLevel: PrivacyLevel;
}): readonly {
  readonly check: "draft-audit";
  readonly kind: "fact-privacy-exceeds-note";
  readonly line: number;
  readonly detail: string;
}[] {
  if (input.composedSections.length === 0) return [];
  const logRowsById = new Map<LogRowId, WeeklyLogRow>(
    input.weeklyLogRows.map((row) => [row.id, row]),
  );
  const findings: {
    readonly check: "draft-audit";
    readonly kind: "fact-privacy-exceeds-note";
    readonly line: number;
    readonly detail: string;
  }[] = [];
  for (const row of archetypeSectionEvidenceRows({
    blocks: input.draftBlocks,
    composedSections: input.composedSections,
  })) {
    for (const entry of row.evidence) {
      if (entry.kind !== "log") continue;
      const logRow = logRowsById.get(entry.id);
      if (logRow === undefined) continue;
      if (!privacyLevelExceeds(logRow.level, input.noteLevel)) continue;
      findings.push({
        check: "draft-audit",
        kind: "fact-privacy-exceeds-note",
        line: row.line,
        detail: refusalLine({
          problem: `${row.heading} row ${String(row.rowNumber)} cites log row "${entry.id}" (privacy level "${logRow.level}"), which exceeds this note's privacy level "${input.noteLevel}".`,
          repair:
            "remove the citation from this note or raise the note's archetype privacy level.",
        }),
      });
    }
  }
  return findings;
}
