import type { Family } from "../../../family-table/rules.ts";
import type { RecordId } from "../../../note-surface/rules.ts";
import {
  contactValueFindingsForRow,
  evidenceEntryFinding,
  headerAndUnexpectedFindingsFor,
} from "../../fact-tables/check/shared/rules.ts";
import {
  type RawTableRowEntry,
  extractValidRowEntries,
  parseFactTableLines,
  parseNonEmptyEvidence,
} from "../../fact-tables/shared/rules.ts";
import type {
  ParsedRelationshipSection,
  ParsedUnknownBlock,
} from "../../section/rules.ts";
import type { WeeklyLogRowRecords } from "../../weekly-log/rules.ts";
import { composedArchetypeFor } from "../composed/rules.ts";
import type { ArchetypeSection, ArchetypeTableRead } from "../table/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

type ArchetypeSectionFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly location: {
    readonly blockHeading: string;
    readonly line?: number;
  };
};

export function archetypeSectionsForNote(
  headerFields: Readonly<Record<string, unknown>>,
  archetypeTable: ArchetypeTableRead | undefined,
  family: Family | null,
): readonly ArchetypeSection[] {
  if (archetypeTable === undefined || archetypeTable.kind !== "valid") {
    return [];
  }
  const outcome = composedArchetypeFor({
    headerFields,
    table: archetypeTable.table,
    family,
  });
  return outcome.kind === "composed" ? outcome.composed.sections : [];
}

export function normalizedSectionTitle(section: ArchetypeSection): string {
  return section.title.trim();
}

export function composedSectionTitleSet(
  composedSections: readonly ArchetypeSection[],
  parsed?: ParsedRelationshipSection,
  archetypeTableInvalid?: boolean,
): ReadonlySet<string> {
  if (archetypeTableInvalid === true && parsed !== undefined) {
    return new Set(
      parsed.blocks
        .filter((block) => block.kind === "unknown")
        .map((block) => block.heading),
    );
  }
  return new Set(composedSections.map(normalizedSectionTitle));
}

function archetypeRowFindings(input: {
  readonly section: ArchetypeSection;
  readonly expectedHeader: readonly string[];
  readonly raw: RawTableRowEntry;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly hasQuoteRun: (text: string) => boolean;
  readonly labelPattern: RegExp | null;
}): ArchetypeSectionFinding[] {
  const {
    section,
    expectedHeader,
    raw,
    recordId,
    declaredSources,
    logRowRecords,
    hasQuoteRun,
    labelPattern,
  } = input;
  const tableHeading = normalizedSectionTitle(section);
  const entries = extractValidRowEntries(raw, expectedHeader.length);
  if (entries === null) {
    const rawEntries = raw.rawEntries ?? [];
    const contacts = contactValueFindingsForRow({
      tableHeading,
      rowNumber: raw.rowNumber,
      line: raw.line,
      rawEntries,
    }).map((finding) => ({
      kind: finding.kind,
      detail: finding.detail,
      location: { blockHeading: tableHeading, line: raw.line },
    }));
    return [
      ...contacts,
      {
        kind: "fact-row-shape",
        detail: refusalLine({
          problem: `${tableHeading} row ${String(raw.rowNumber)} has ${String(rawEntries.length)} entries; expected ${String(expectedHeader.length)} (${expectedHeader.join(" | ")}).`,
          repair: `keep exactly ${String(expectedHeader.length)} pipe-separated entries on one line.`,
        }),
        location: { blockHeading: tableHeading, line: raw.line },
      },
    ];
  }

  const valueEntries = entries.slice(0, -1);
  const evidenceRaw = entries[entries.length - 1] ?? "";
  const findings: ArchetypeSectionFinding[] = [];

  for (const finding of contactValueFindingsForRow({
    tableHeading,
    rowNumber: raw.rowNumber,
    line: raw.line,
    rawEntries: valueEntries,
  })) {
    findings.push({
      kind: finding.kind,
      detail: finding.detail,
      location: { blockHeading: tableHeading, line: raw.line },
    });
  }

  const evidenceContacts = contactValueFindingsForRow({
    tableHeading,
    rowNumber: raw.rowNumber,
    line: raw.line,
    rawEntries: [evidenceRaw],
  });
  for (const finding of evidenceContacts) {
    findings.push({
      kind: finding.kind,
      detail: finding.detail,
      location: { blockHeading: tableHeading, line: raw.line },
    });
  }

  if (valueEntries.some((cell) => hasQuoteRun(cell))) {
    findings.push({
      kind: "quote-run",
      detail: refusalLine({
        problem: `${tableHeading} row ${String(raw.rowNumber)} carries a double-quoted run of four or more words.`,
        repair: "paraphrase the entry in plain words.",
      }),
      location: { blockHeading: tableHeading, line: raw.line },
    });
  }

  if (
    labelPattern !== null &&
    valueEntries.some((cell) => labelPattern.test(cell))
  ) {
    findings.push({
      kind: "label-word",
      detail: refusalLine({
        problem: `${tableHeading} row ${String(raw.rowNumber)} carries a label word.`,
        repair:
          "describe the entry in plain words without labelling the person.",
      }),
      location: { blockHeading: tableHeading, line: raw.line },
    });
  }

  if (evidenceContacts.length > 0) {
    return findings;
  }

  const evidence = parseNonEmptyEvidence(evidenceRaw);
  if (evidence === null) {
    findings.push({
      kind: "fact-evidence-empty",
      detail: refusalLine({
        problem: `${tableHeading} row ${String(raw.rowNumber)} must carry at least one evidence entry in the Evidence column.`,
        repair:
          "cite a source locator, chapter reference, or weekly log reference.",
      }),
      location: { blockHeading: tableHeading, line: raw.line },
    });
    return findings;
  }

  for (const entry of evidence) {
    const entryFinding = evidenceEntryFinding({
      tableHeading,
      rowNumber: raw.rowNumber,
      entry,
      recordId,
      ...(declaredSources === undefined ? {} : { declaredSources }),
      logRowRecords,
    });
    if (entryFinding !== null) {
      findings.push({
        kind: entryFinding.kind,
        detail: entryFinding.detail,
        location: { blockHeading: tableHeading, line: raw.line },
      });
    }
  }

  return findings;
}

function archetypeTableFindings(input: {
  readonly block: ParsedUnknownBlock;
  readonly section: ArchetypeSection;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly hasQuoteRun: (text: string) => boolean;
  readonly labelPattern: RegExp | null;
}): ArchetypeSectionFinding[] {
  const { block, section } = input;
  const tableHeading = normalizedSectionTitle(section);
  const expectedHeader = [...section.columns, "Evidence"];
  const shell = parseFactTableLines({
    bodyLines: block.bodyLines,
    expectedHeader,
  });
  const findings: ArchetypeSectionFinding[] = headerAndUnexpectedFindingsFor({
    tableHeading,
    expectedHeader,
    headerLine: shell.headerLine,
    headingLine: block.headingLine,
    headerValid: shell.headerValid,
    separatorValid: shell.separatorValid,
    unexpectedLines: shell.unexpectedLines,
  }).map((finding) => ({
    kind: finding.kind,
    detail: finding.detail,
    location: {
      blockHeading: tableHeading,
      ...(finding.line === undefined ? {} : { line: finding.line }),
    },
  }));

  for (const raw of shell.rawRows) {
    findings.push(
      ...archetypeRowFindings({
        section,
        expectedHeader,
        raw,
        recordId: input.recordId,
        ...(input.declaredSources === undefined
          ? {}
          : { declaredSources: input.declaredSources }),
        logRowRecords: input.logRowRecords,
        hasQuoteRun: input.hasQuoteRun,
        labelPattern: input.labelPattern,
      }),
    );
  }
  return findings;
}

type BoxOrderState = {
  readonly seenTitles: Set<string>;
  readonly pendingBeforeBoxes: {
    readonly heading: string;
    readonly line: number;
  }[];
  seenAfterBox: boolean;
  maxComposedIndex: number;
};

function orderFindingsForComposedBox(input: {
  readonly block: ParsedUnknownBlock;
  readonly index: number;
  readonly state: BoxOrderState;
}): ArchetypeSectionFinding[] {
  const { block, index, state } = input;
  const findings: ArchetypeSectionFinding[] = [];
  if (state.seenTitles.has(block.heading)) {
    findings.push({
      kind: "shape-block-order",
      detail: refusalLine({
        problem: `Composed archetype section "${block.heading}" appears more than once.`,
        repair: `keep only one "### ${block.heading}" block in the relationship section.`,
      }),
      location: { blockHeading: block.heading, line: block.headingLine },
    });
    return findings;
  }
  state.seenTitles.add(block.heading);
  if (state.seenAfterBox) {
    findings.push({
      kind: "shape-block-order",
      detail: refusalLine({
        problem: `Composed archetype section "${block.heading}" must appear before chapters, volumes, and "Superseded facts".`,
        repair: `move "### ${block.heading}" after "Standing facts" and "Plans" and before any chapter.`,
      }),
      location: { blockHeading: block.heading, line: block.headingLine },
    });
  }
  if (index < state.maxComposedIndex) {
    findings.push({
      kind: "shape-block-order",
      detail: refusalLine({
        problem: `Composed archetype section "${block.heading}" is out of composed archetype order.`,
        repair:
          "order composed archetype sections to match the note's archetypes header.",
      }),
      location: { blockHeading: block.heading, line: block.headingLine },
    });
  }
  if (index > state.maxComposedIndex) {
    state.maxComposedIndex = index;
  }
  return findings;
}

function beforeBoxOrderFindings(
  heading: string,
  state: BoxOrderState,
): ArchetypeSectionFinding[] {
  if (state.pendingBeforeBoxes.length === 0) return [];
  const misplaced = state.pendingBeforeBoxes.splice(0);
  return misplaced.map((box) => ({
    kind: "shape-block-order",
    detail: refusalLine({
      problem: `Composed archetype section "${box.heading}" must appear after "${heading}" and before chapters.`,
      repair:
        'move composed archetype sections after "Standing facts" and "Plans" and before any chapter.',
    }),
    location: { blockHeading: box.heading, line: box.line },
  }));
}

function isAfterBoxBlock(
  kind: ParsedRelationshipSection["blocks"][number]["kind"],
): boolean {
  return kind === "chapter" || kind === "volume" || kind === "superseded-facts";
}

function evaluateSectionBlock(input: {
  readonly block: ParsedRelationshipSection["blocks"][number];
  readonly composedByTitle: ReadonlyMap<
    string,
    { readonly section: ArchetypeSection; readonly index: number }
  >;
  readonly state: BoxOrderState;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly hasQuoteRun: (text: string) => boolean;
  readonly labelPattern: RegExp | null;
}): ArchetypeSectionFinding[] {
  const { block, composedByTitle, state } = input;
  if (
    block.kind === "brief" ||
    block.kind === "coming-up" ||
    block.kind === "standing-facts" ||
    block.kind === "plans"
  ) {
    return beforeBoxOrderFindings(block.heading, state);
  }
  if (isAfterBoxBlock(block.kind)) {
    state.seenAfterBox = true;
    return [];
  }
  if (block.kind !== "unknown") return [];
  const matched = composedByTitle.get(block.heading);
  if (matched === undefined) return [];
  const isDuplicate = state.seenTitles.has(block.heading);
  const orderFindings = orderFindingsForComposedBox({
    block,
    index: matched.index,
    state,
  });
  if (!isDuplicate) {
    state.pendingBeforeBoxes.push({
      heading: block.heading,
      line: block.headingLine,
    });
  }
  const tableFindings = archetypeTableFindings({
    block,
    section: matched.section,
    recordId: input.recordId,
    ...(input.declaredSources === undefined
      ? {}
      : { declaredSources: input.declaredSources }),
    logRowRecords: input.logRowRecords,
    hasQuoteRun: input.hasQuoteRun,
    labelPattern: input.labelPattern,
  });
  return [...orderFindings, ...tableFindings];
}

export function archetypeSectionFindings(input: {
  readonly parsed: ParsedRelationshipSection;
  readonly composedSections: readonly ArchetypeSection[];
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly hasQuoteRun: (text: string) => boolean;
  readonly labelPattern: RegExp | null;
}): readonly ArchetypeSectionFinding[] {
  if (input.composedSections.length === 0) return [];
  const composedByTitle = new Map<
    string,
    { readonly section: ArchetypeSection; readonly index: number }
  >(
    input.composedSections.map((section, index) => [
      normalizedSectionTitle(section),
      { section, index },
    ]),
  );
  const state: BoxOrderState = {
    seenTitles: new Set<string>(),
    pendingBeforeBoxes: [],
    seenAfterBox: false,
    maxComposedIndex: -1,
  };
  const findings: ArchetypeSectionFinding[] = [];
  for (const block of input.parsed.blocks) {
    findings.push(
      ...evaluateSectionBlock({
        block,
        composedByTitle,
        state,
        recordId: input.recordId,
        ...(input.declaredSources === undefined
          ? {}
          : { declaredSources: input.declaredSources }),
        logRowRecords: input.logRowRecords,
        hasQuoteRun: input.hasQuoteRun,
        labelPattern: input.labelPattern,
      }),
    );
  }
  return findings;
}
