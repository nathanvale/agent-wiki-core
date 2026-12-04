import { readBlockMarkers } from "../block-marker/rules.ts";
import { placementOf } from "../family-table/rules.ts";
import { noteNameNotApplicableCount } from "../note-name/rules.ts";
import {
  nativeBlockHandle,
  parseSectionMarkdownBlocks,
  surfaceRevision,
} from "../note-surface/rules.ts";
import type {
  ObservedBlock,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import {
  readArchetypeExtras,
  readFamilyTable,
} from "../shared/family-table.ts";
import { readRecords } from "../shared/markdown-files.ts";
import { bodyOf, splitMarkdownSections } from "../shared/markdown-sections.ts";
import { nextFence, sectionContent, unixLineEndings } from "../shared/rules.ts";
import type { Note } from "../shared/rules.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import { wikiInput, wikiReadCommand } from "../shared/wiki-command.ts";
import type { WikiReadAnswer } from "../shared/wiki-command.ts";
import { checkRecords } from "./rules.ts";
import type { FamilyCheckOptions, Finding } from "./rules.ts";
import {
  surfaceCheckFindings,
  surfaceRecordsCheckFindings,
} from "./surface-check.ts";
import type {
  RelationshipCheckOption,
  SurfaceCheckOptions,
  SurfaceRelationshipRead,
} from "./surface-check.ts";

const skippedFileChecks = [
  "note-contract",
  "header-key-order",
  "heading-rule",
  "variant",
  "note-name",
  "wiki-rule",
] as const;

type FamilyCheckCommandOptions = FamilyCheckOptions & SurfaceCheckOptions;

const thirdLevelHeadingPattern = /^###[ \t]+(.+?)[ \t]*$/;

function unmarkedSectionText(rawBody: string): string {
  const read = readBlockMarkers(rawBody, 0);
  return read.lines
    .filter((_, index) => read.insidePair[index] !== true)
    .map((line) => line.text)
    .join("\n");
}

function looseOpeningLines(markdown: string): string | null {
  const lines = unixLineEndings(markdown).split("\n");
  const collected: string[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const updatedFence = nextFence(fence, line);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (!inFence && thirdLevelHeadingPattern.test(line)) break;
    collected.push(line);
  }
  const joined = collected.join("\n");
  return sectionContent(joined) === "" ? null : joined.trim();
}

function plainObservedBlock(key: string, plain: string): ObservedBlock {
  return {
    key,
    plain,
    sealedText: plain,
    appearance: { kind: "plain" },
    handle: nativeBlockHandle(),
    adapterKey: null,
  };
}

function handKeptBlocksFor(sectionBody: string): readonly ObservedBlock[] {
  const unmarked = unmarkedSectionText(sectionBody);
  const blocks: ObservedBlock[] = [];
  const loose = looseOpeningLines(unmarked);
  if (loose !== null) {
    blocks.push(plainObservedBlock("", loose));
  }
  for (const parsed of parseSectionMarkdownBlocks(unmarked)) {
    blocks.push(plainObservedBlock(parsed.key, parsed.plain));
  }
  return blocks;
}

function sectionReadForFileNote(
  note: Note,
  sectionHeading: SectionHeading,
  existing: SurfaceRelationshipRead | undefined,
): SectionRead {
  const parsedSections = splitMarkdownSections(bodyOf(note), 2).sections;
  const targetSection = parsedSections.find(
    (entry) => entry.name.toLowerCase() === sectionHeading.toLowerCase(),
  );
  const handKeptBlocks =
    targetSection === undefined ? [] : handKeptBlocksFor(targetSection.body);
  if (existing !== undefined) {
    if (handKeptBlocks.length === 0) return existing.section;
    return {
      ...existing.section,
      note: {
        ...existing.section.note,
        blocks: [...existing.section.note.blocks, ...handKeptBlocks],
      },
    };
  }
  return {
    note: {
      recordId: note.recordId ?? note.path,
      section: sectionHeading,
      revision: surfaceRevision(),
      location: { label: note.path, href: null },
      context: {
        title: note.title,
        headerFields: { ...note.headerFields },
        headings: parsedSections.map((entry) => ({
          name: entry.name,
          hasContent: sectionContent(entry.body) !== "",
        })),
      },
      blocks: handKeptBlocks,
      findings: [],
    },
    entries: new Map(),
    leftNote: [],
    pending: null,
  };
}

function fileRelationshipFindings(
  records: readonly Note[],
  table: Extract<
    ReturnType<typeof readFamilyTable>,
    { readonly ok: true }
  >["table"],
  relationship: RelationshipCheckOption | undefined,
  surfaceReads: ReadonlyMap<string, SurfaceRelationshipRead>,
): Finding[] {
  if (relationship === undefined) return [];
  const findings: Finding[] = [];
  for (const note of records) {
    if (placementOf(note, table).kind === "unfiled") continue;
    const existing = surfaceReads.get(note.path);
    const sectionRead = sectionReadForFileNote(
      note,
      relationship.sectionHeading,
      existing,
    );
    findings.push(
      ...relationship
        .rules(sectionRead, existing?.verifiedKeys)
        .map((finding) => ({ ...finding, check: "relationship" as const })),
    );
  }
  return findings;
}

async function answerFileFamilyCheck(
  cli: string,
  wikiRoot: string,
  table: Extract<
    ReturnType<typeof readFamilyTable>,
    { readonly ok: true }
  >["table"],
  archetypeTable: Extract<
    ReturnType<typeof readArchetypeExtras>,
    { readonly ok: true }
  >["table"],
  options: FamilyCheckCommandOptions,
): Promise<WikiReadAnswer> {
  const records = readRecords(wikiRoot);
  const recordFindings = checkRecords(records, table, options, archetypeTable);
  const surfaceOutcome = await surfaceCheckFindings(cli, wikiRoot, options);
  if (surfaceOutcome.kind === "refused") {
    return { kind: "refused", message: surfaceOutcome.message };
  }
  const relationshipFindings = fileRelationshipFindings(
    records,
    table,
    options.relationship,
    surfaceOutcome.relationshipReads,
  );
  const findings = [
    ...recordFindings,
    ...surfaceOutcome.findings,
    ...relationshipFindings,
  ];
  const noteNameNotApplicable = noteNameNotApplicableCount(records, table);
  const noteNoun = records.length === 1 ? "note" : "notes";
  const findingNoun = findings.length === 1 ? "finding" : "findings";
  const notApplicableSuffix =
    noteNameNotApplicable === 0
      ? ""
      : ` (note-name not applicable: ${String(noteNameNotApplicable)})`;
  return {
    message: `Checked ${String(records.length)} ${noteNoun} with ${String(findings.length)} ${findingNoun}${notApplicableSuffix}.`,
    data: {
      notes: records.length,
      findings,
      noteNameNotApplicable,
    },
  };
}

async function answerSurfaceFamilyCheck(
  cli: string,
  wikiRoot: string,
  surfaceName: string,
  table: Extract<
    ReturnType<typeof readFamilyTable>,
    { readonly ok: true }
  >["table"],
  archetypeTable: Extract<
    ReturnType<typeof readArchetypeExtras>,
    { readonly ok: true }
  >["table"],
  options: FamilyCheckCommandOptions,
): Promise<WikiReadAnswer> {
  const surfaceOutcome = await surfaceRecordsCheckFindings(
    cli,
    wikiRoot,
    table,
    archetypeTable,
    options,
  );
  if (surfaceOutcome.kind === "refused") {
    return { kind: "refused", message: surfaceOutcome.message };
  }
  const noteNoun = surfaceOutcome.notes === 1 ? "note" : "notes";
  const findingNoun =
    surfaceOutcome.findings.length === 1 ? "finding" : "findings";
  return {
    message: `Checked ${String(surfaceOutcome.notes)} ${noteNoun} on surface "${surfaceName}" with ${String(surfaceOutcome.findings.length)} ${findingNoun}. Skipped file-only checks: ${skippedFileChecks.join(", ")}.`,
    data: {
      notes: surfaceOutcome.notes,
      findings: surfaceOutcome.findings,
      noteNameNotApplicable: 0,
      skippedChecks: skippedFileChecks,
    },
  };
}

async function answerFamilyCheck(
  cli: string,
  wikiRoot: string,
  options: FamilyCheckCommandOptions,
): Promise<WikiReadAnswer> {
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) {
    return {
      kind: "refused",
      message: `${loaded.path}: ${loaded.detail} Repair: Fix the JSON in ${loaded.path}, then run family check again.`,
    };
  }
  const archetypeExtras = readArchetypeExtras(wikiRoot);
  if (!archetypeExtras.ok) {
    return {
      kind: "refused",
      message: `${archetypeExtras.path}: ${archetypeExtras.detail} Repair: Fix the JSON in ${archetypeExtras.path}, then run family check again.`,
    };
  }
  const profile = surfaceProfileFor(options.noteSurface, wikiRoot);
  switch (profile.notes) {
    case "files":
      return answerFileFamilyCheck(
        cli,
        wikiRoot,
        loaded.table,
        archetypeExtras.table,
        options,
      );
    case "remote":
      return answerSurfaceFamilyCheck(
        cli,
        wikiRoot,
        profile.surface,
        loaded.table,
        archetypeExtras.table,
        options,
      );
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}

export function familyCheckFor<const Cli extends string>(
  cli: Cli,
  options: FamilyCheckCommandOptions = {},
) {
  const identity: `${Cli}.family.check` = `${cli}.family.check`;
  return wikiReadCommand(
    {
      identity,
      route: ["family", "check"],
      summary:
        "Check every record in the wiki against the note contract and its family's heading rule.",
      ...(options.noteSurface === undefined
        ? {}
        : { noteSurface: options.noteSurface }),
    },
    wikiInput,
    (wikiRoot) => answerFamilyCheck(cli, wikiRoot, options),
  );
}
