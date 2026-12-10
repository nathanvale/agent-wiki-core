import { contactValues } from "../../../contact-values/rules.ts";
import type {
  PlainBlock,
  PrivacyLevel,
  SectionRead,
} from "../../../note-surface/rules.ts";
import { sectionContentLines } from "../../../shared/rules.ts";
import { archetypeSectionEvidenceRows } from "../../archetypes/sections/evidence/rules.ts";
import type { ArchetypeSection } from "../../archetypes/table/rules.ts";
import {
  parsePlansBlock,
  parsePlansBlockEntry,
  plansHeading,
} from "../../fact-tables/plans/rules.ts";
import {
  parseStandingFactsBlock,
  parseStandingFactsBlockEntry,
  standingFactsHeading,
} from "../../fact-tables/rules.ts";
import type { TableRowNumber } from "../../fact-tables/shared/rules.ts";
import {
  parseSupersededFactsBlock,
  parseSupersededFactsBlockEntry,
  supersededFactsHeading,
} from "../../fact-tables/superseded/rules.ts";
import { scanBodyItems } from "../../section/body/rules.ts";
import type { EvidenceEntry } from "../../section/claim-evidence/rules.ts";
import {
  parseBriefProvenance,
  parseChapterProvenance,
} from "../../section/provenance/rules.ts";
import {
  parseRelationshipSection,
  plansBlockOf,
  standingFactsBlockOf,
  supersededFactsBlockOf,
} from "../../section/rules.ts";
import type { LogRowId } from "../../weekly-log/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";

type LocatorAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: "locator-not-held";
  readonly line: number;
  readonly detail: string;
};

type WithheldRowAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: "row-withheld";
  readonly line: number;
  readonly detail: string;
};

type EvidencedBlockEntry = {
  readonly rows: ReadonlyMap<
    TableRowNumber,
    { readonly evidence: readonly EvidenceEntry[] }
  >;
};

function notHeldFindingsForEntries(
  entries: readonly EvidenceEntry[],
  line: number,
  heldSourceLocators: ReadonlySet<string>,
): LocatorAuditFinding[] {
  const findings: LocatorAuditFinding[] = [];
  for (const entry of entries) {
    switch (entry.kind) {
      case "locator":
        if (!heldSourceLocators.has(entry.raw)) {
          const locatorLabel =
            contactValues(entry.raw, { mode: "strict" }).length > 0
              ? "A source locator containing a contact value"
              : `Source locator "${entry.raw}"`;
          findings.push({
            check: "draft-audit",
            kind: "locator-not-held",
            line,
            detail: `${locatorLabel} is not held as an eligible item for this record. Repair: cite a source locator from chapter plan or link the item's party key in people-list.json.`,
          });
        }
        break;
      case "chapter":
      case "log":
      case "link":
      case "contact":
      case "link-malformed":
      case "unknown":
        break;
      default: {
        const unhandled: never = entry;
        void unhandled;
      }
    }
  }
  return findings;
}

function newChapterLocatorFindings(
  chapter: ParsedDraftBlock,
  heldSourceLocators: ReadonlySet<string>,
): LocatorAuditFinding[] {
  if (chapter.provenanceRaw === null) return [];
  const parsed = parseChapterProvenance(chapter.provenanceRaw, false);
  if (parsed.claimEvidence === null) return [];
  const findings: LocatorAuditFinding[] = [];
  for (const [position, entries] of parsed.claimEvidence) {
    const line =
      chapter.claimLines[position - 1] ??
      chapter.provenanceLine ??
      chapter.headingLine;
    findings.push(
      ...notHeldFindingsForEntries(entries, line, heldSourceLocators),
    );
  }
  return findings;
}

function noteBriefLineCounts(
  noteBriefPlain: PlainBlock | null,
): Map<string, number> {
  const counts = new Map<string, number>();
  if (noteBriefPlain === null) return counts;
  const rawLines = sectionContentLines(noteBriefPlain).slice(1);
  const scanned = scanBodyItems(rawLines, "brief");
  for (const item of scanned.items) {
    if (item.kind !== "brief-line") continue;
    counts.set(item.raw, (counts.get(item.raw) ?? 0) + 1);
  }
  return counts;
}

type AddedBriefClaimEntry = {
  readonly line: number;
  readonly entries: readonly EvidenceEntry[];
};

function addedBriefClaimEntries(
  noteBriefPlain: PlainBlock | null,
  draftBrief: ParsedDraftBlock,
): readonly AddedBriefClaimEntry[] {
  if (draftBrief.provenanceRaw === null) return [];
  const parsed = parseBriefProvenance(draftBrief.provenanceRaw);
  if (parsed.claimEvidence === null) return [];
  const remainingNoteCounts = noteBriefLineCounts(noteBriefPlain);
  const added: AddedBriefClaimEntry[] = [];
  for (let index = 0; index < draftBrief.briefLines.length; index += 1) {
    const briefLine = draftBrief.briefLines[index];
    if (briefLine === undefined) continue;
    const existingCount = remainingNoteCounts.get(briefLine.raw) ?? 0;
    if (existingCount > 0) {
      remainingNoteCounts.set(briefLine.raw, existingCount - 1);
      continue;
    }
    const entries = parsed.claimEvidence.get(index + 1);
    if (entries === undefined) continue;
    added.push({ line: briefLine.line, entries });
  }
  return added;
}

function addedBriefLocatorFindings(
  noteBriefPlain: PlainBlock | null,
  draftBrief: ParsedDraftBlock,
  heldSourceLocators: ReadonlySet<string>,
): LocatorAuditFinding[] {
  return addedBriefClaimEntries(noteBriefPlain, draftBrief).flatMap(
    ({ line, entries }) =>
      notHeldFindingsForEntries(entries, line, heldSourceLocators),
  );
}

function existingTableLocatorsOf(
  blockEntries: readonly (EvidencedBlockEntry | null)[],
): ReadonlySet<string> {
  const locators = blockEntries.flatMap((blockEntry) =>
    blockEntry === null
      ? []
      : [...blockEntry.rows.values()].flatMap((rowMeta) =>
          rowMeta.evidence
            .filter((entry) => entry.kind === "locator")
            .map((entry) => entry.raw),
        ),
  );
  return new Set(locators);
}

function addedTableLocatorFindings(input: {
  readonly draftBlock: ParsedDraftBlock | undefined;
  readonly draftMeta: EvidencedBlockEntry | null;
  readonly existingNoteLocators: ReadonlySet<string>;
  readonly rowLineByNumber: ReadonlyMap<TableRowNumber, number>;
  readonly heldSourceLocators: ReadonlySet<string>;
}): readonly LocatorAuditFinding[] {
  if (input.draftBlock === undefined || input.draftMeta === null) return [];
  const fallbackLine =
    input.draftBlock.provenanceLine ?? input.draftBlock.headingLine;
  const findings: LocatorAuditFinding[] = [];
  for (const [rowNumber, rowMeta] of input.draftMeta.rows) {
    const addedEntries = rowMeta.evidence.filter(
      (entry) =>
        entry.kind !== "locator" || !input.existingNoteLocators.has(entry.raw),
    );
    const line = input.rowLineByNumber.get(rowNumber) ?? fallbackLine;
    findings.push(
      ...notHeldFindingsForEntries(
        addedEntries,
        line,
        input.heldSourceLocators,
      ),
    );
  }
  return findings;
}

function oneTableLocatorFindings(input: {
  readonly draftBlock: ParsedDraftBlock | undefined;
  readonly parseTable: (bodyLines: ParsedDraftBlock["bodyLines"]) => {
    readonly rows: readonly {
      readonly rowNumber: TableRowNumber;
      readonly line: number;
    }[];
  };
  readonly parseMeta: (raw: string) => EvidencedBlockEntry;
  readonly existingNoteLocators: ReadonlySet<string>;
  readonly heldSourceLocators: ReadonlySet<string>;
}): readonly LocatorAuditFinding[] {
  if (
    input.draftBlock === undefined ||
    input.draftBlock.provenanceRaw === null
  ) {
    return [];
  }
  const table = input.parseTable(input.draftBlock.bodyLines);
  return addedTableLocatorFindings({
    draftBlock: input.draftBlock,
    draftMeta: input.parseMeta(input.draftBlock.provenanceRaw),
    existingNoteLocators: input.existingNoteLocators,
    rowLineByNumber: new Map(
      table.rows.map((row) => [row.rowNumber, row.line]),
    ),
    heldSourceLocators: input.heldSourceLocators,
  });
}

function tableLocatorFindings(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly briefHeading?: string;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly archetypeSections?: readonly ArchetypeSection[];
}): readonly LocatorAuditFinding[] {
  const standingDraft = input.draftBlocks.find(
    (block) => block.heading === standingFactsHeading,
  );
  const plansDraft = input.draftBlocks.find(
    (block) => block.heading === plansHeading,
  );
  const supersededDraft = input.draftBlocks.find(
    (block) => block.heading === supersededFactsHeading,
  );
  const composedSections = input.archetypeSections ?? [];
  const draftComposedRows = archetypeSectionEvidenceRows({
    blocks: input.draftBlocks,
    composedSections,
  });
  if (
    standingDraft === undefined &&
    plansDraft === undefined &&
    supersededDraft === undefined &&
    draftComposedRows.length === 0
  ) {
    return [];
  }
  const noteParsed = parseRelationshipSection(
    input.section,
    input.sectionHeading,
    input.briefHeading === undefined
      ? {}
      : { briefHeading: input.briefHeading },
  );
  const noteComposedRows = archetypeSectionEvidenceRows({
    blocks: noteParsed.blocks.filter((block) => block.kind === "unknown"),
    composedSections,
  });
  const existingNoteLocators = new Set<string>([
    ...existingTableLocatorsOf([
      standingFactsBlockOf(noteParsed)?.blockEntry ?? null,
      plansBlockOf(noteParsed)?.blockEntry ?? null,
      supersededFactsBlockOf(noteParsed)?.blockEntry ?? null,
    ]),
    ...noteComposedRows.flatMap((row) =>
      row.evidence
        .filter((entry) => entry.kind === "locator")
        .map((entry) => entry.raw),
    ),
  ]);
  const composedFindings = draftComposedRows.flatMap((row) => {
    const addedEntries = row.evidence.filter(
      (entry) =>
        entry.kind !== "locator" || !existingNoteLocators.has(entry.raw),
    );
    return notHeldFindingsForEntries(
      addedEntries,
      row.line,
      input.heldSourceLocators,
    );
  });
  return [
    ...oneTableLocatorFindings({
      draftBlock: standingDraft,
      parseTable: (bodyLines) => parseStandingFactsBlock({ bodyLines }),
      parseMeta: (raw) => parseStandingFactsBlockEntry({ raw }),
      existingNoteLocators,
      heldSourceLocators: input.heldSourceLocators,
    }),
    ...oneTableLocatorFindings({
      draftBlock: plansDraft,
      parseTable: (bodyLines) => parsePlansBlock({ bodyLines }),
      parseMeta: (raw) => parsePlansBlockEntry({ raw }),
      existingNoteLocators,
      heldSourceLocators: input.heldSourceLocators,
    }),
    ...oneTableLocatorFindings({
      draftBlock: supersededDraft,
      parseTable: (bodyLines) => parseSupersededFactsBlock({ bodyLines }),
      parseMeta: (raw) => parseSupersededFactsBlockEntry({ raw }),
      existingNoteLocators,
      heldSourceLocators: input.heldSourceLocators,
    }),
    ...composedFindings,
  ];
}

export function evidenceLocatorFindings(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly noteBriefPlain: PlainBlock | null;
  readonly draftBrief: ParsedDraftBlock | null;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly briefHeading?: string;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly archetypeSections?: readonly ArchetypeSection[];
}): LocatorAuditFinding[] {
  const findings: LocatorAuditFinding[] = [];
  if (input.singleNewChapter !== null) {
    findings.push(
      ...newChapterLocatorFindings(
        input.singleNewChapter,
        input.heldSourceLocators,
      ),
    );
  }
  if (input.draftBrief !== null) {
    findings.push(
      ...addedBriefLocatorFindings(
        input.noteBriefPlain,
        input.draftBrief,
        input.heldSourceLocators,
      ),
    );
  }
  findings.push(
    ...tableLocatorFindings({
      draftBlocks: input.draftBlocks,
      section: input.section,
      sectionHeading: input.sectionHeading,
      ...(input.briefHeading === undefined
        ? {}
        : { briefHeading: input.briefHeading }),
      heldSourceLocators: input.heldSourceLocators,
      ...(input.archetypeSections === undefined
        ? {}
        : { archetypeSections: input.archetypeSections }),
    }),
  );
  return findings;
}

function withheldFindingsForEntries(
  entries: readonly EvidenceEntry[],
  line: number,
  withheldRowIds: ReadonlySet<LogRowId>,
  noteLevel: PrivacyLevel,
): WithheldRowAuditFinding[] {
  const findings: WithheldRowAuditFinding[] = [];
  for (const entry of entries) {
    if (entry.kind !== "log" || !withheldRowIds.has(entry.id)) continue;
    findings.push({
      check: "draft-audit",
      kind: "row-withheld",
      line,
      detail: `Claim cites withheld log row "${entry.id}", which exceeds this note's privacy level "${noteLevel}". Repair: remove "log ${entry.id}" from claim evidence, raise the note's archetype privacy level, or draft a new weekly log row at "${noteLevel}" naming "${entry.id}" in refs.`,
    });
  }
  return findings;
}

function addedBriefWithheldFindings(
  noteBriefPlain: PlainBlock | null,
  draftBrief: ParsedDraftBlock,
  withheldRowIds: ReadonlySet<LogRowId>,
  noteLevel: PrivacyLevel,
): WithheldRowAuditFinding[] {
  return addedBriefClaimEntries(noteBriefPlain, draftBrief).flatMap(
    ({ line, entries }) =>
      withheldFindingsForEntries(entries, line, withheldRowIds, noteLevel),
  );
}

export function withheldRowClaimFindings(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly noteBriefPlain?: PlainBlock | null;
  readonly draftBrief?: ParsedDraftBlock | null;
  readonly withheldRowIds: ReadonlySet<LogRowId>;
  readonly noteLevel: PrivacyLevel;
}): readonly WithheldRowAuditFinding[] {
  const { singleNewChapter, withheldRowIds, noteLevel } = input;
  if (withheldRowIds.size === 0) return [];
  const findings: WithheldRowAuditFinding[] = [];
  if (singleNewChapter !== null && singleNewChapter.provenanceRaw !== null) {
    const parsed = parseChapterProvenance(
      singleNewChapter.provenanceRaw,
      false,
    );
    if (parsed.claimEvidence !== null) {
      for (const [position, entries] of parsed.claimEvidence) {
        const line =
          singleNewChapter.claimLines[position - 1] ??
          singleNewChapter.provenanceLine ??
          singleNewChapter.headingLine;
        findings.push(
          ...withheldFindingsForEntries(
            entries,
            line,
            withheldRowIds,
            noteLevel,
          ),
        );
      }
    }
  }
  if (input.draftBrief !== undefined && input.draftBrief !== null) {
    findings.push(
      ...addedBriefWithheldFindings(
        input.noteBriefPlain ?? null,
        input.draftBrief,
        withheldRowIds,
        noteLevel,
      ),
    );
  }
  return findings;
}
