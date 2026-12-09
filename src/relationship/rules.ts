import type { ObservedBlock, SectionRead } from "../note-surface/rules.ts";
import {
  archetypeSectionFindings,
  composedSectionTitleSet,
} from "./archetypes/sections/rules.ts";
import type { ArchetypeSection } from "./archetypes/table/rules.ts";
import { evidenceFindingsForChapter } from "./evidence/rules.ts";
import {
  plansFindings,
  standingFactsFindings,
  supersededFactsFindings,
} from "./fact-tables/check/rules.ts";
import type { WeeklyLogRowRecords } from "./weekly-log/rules.ts";
import { labelFindingsForBlock } from "./label/rules.ts";
import { patternFindingsForSection } from "./pattern/rules.ts";
import { readModelFindingsForSection } from "./read-model/rules.ts";
import { relationshipSectionWords } from "./section/body/rules.ts";
import type { BlockBodyItem } from "./section/body/rules.ts";
import { parseRelationshipSection } from "./section/rules.ts";
import type {
  ParsedChapterBlock,
  ParsedRelationshipBlock,
} from "./section/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";
import {
  blockOrderFindings,
  blockShapeFindings,
  emptyHeadingFindings,
} from "./shape/rules.ts";
import type { ShapeFinding } from "./shape/rules.ts";
import { summaryMatchFindingsForChapter } from "./summary-match/rules.ts";
import { toneFindingsForChapter } from "./tone/rules.ts";

type RelationshipFinding = {
  readonly path: string;
  readonly kind: string;
  readonly detail: string;
};

type RelationshipRulesRuntimeOptions = {
  readonly logRowRecords?: WeeklyLogRowRecords;
  readonly archetypeSections?: readonly ArchetypeSection[];
  readonly archetypeTableInvalid?: boolean;
  readonly briefHeading?: string;
};

export type RelationshipRules = (
  section: SectionRead,
  runtimeOptions?: RelationshipRulesRuntimeOptions,
) => readonly RelationshipFinding[];

type RelationshipRuleOptions = {
  readonly sealOf?: (block: ObservedBlock) => string | null;
  readonly auditedChapterKey?: string;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords?: WeeklyLogRowRecords;
  readonly archetypeSections?: readonly ArchetypeSection[];
  readonly briefHeading?: string;
};

export type RelationshipAuditFindingLocation = {
  readonly blockHeading?: string;
  readonly claimPosition?: number;
  readonly itemIndex?: number;
  readonly line?: number;
  readonly isSummaryLine?: true;
  readonly isProvenance?: true;
};

type RelationshipAuditFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly location: RelationshipAuditFindingLocation;
};

type Reported = {
  readonly kind: string;
  readonly detail: string;
  readonly location?: RelationshipAuditFindingLocation;
};

const doubleQuotedPattern = /"([^"]*)"/g;

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function wordsPattern(words: readonly string[]): RegExp | null {
  const spelled = words
    .map((word) => word.trim())
    .filter((word) => word !== "")
    .map((word) =>
      word
        .split(/\s+/)
        .map((part) => escapePattern(part))
        .join("\\s+"),
    );
  if (spelled.length === 0) return null;
  return new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${spelled.join("|")})(?![\\p{L}\\p{N}])`,
    "iu",
  );
}

export function hasRelationshipWordRun(text: string): boolean {
  for (const matched of text.matchAll(doubleQuotedPattern)) {
    const inner = (matched[1] ?? "").trim();
    if (inner !== "" && inner.split(/\s+/).length >= 4) return true;
  }
  return false;
}

function quoteFindingsForItems(items: readonly BlockBodyItem[]): Reported[] {
  const findings: Reported[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item === undefined) continue;
    if (item.kind === "blockquote") {
      findings.push({
        kind: "quote-blockquote",
        detail: "A blockquote copies another person's words into the section.",
        location: { itemIndex: index },
      });
      continue;
    }
    const text =
      item.kind === "brief-line" || item.kind === "chapter-claim"
        ? item.raw
        : item.kind === "prose" ||
            item.kind === "wrapped-claim" ||
            item.kind === "draft-line" ||
            item.kind === "draft-line-invalid" ||
            item.kind === "provenance"
          ? item.text
          : null;
    if (text !== null && hasRelationshipWordRun(text)) {
      findings.push({
        kind: "quote-run",
        detail:
          "A double-quoted run of four or more words copies words into the section.",
        location: { itemIndex: index },
      });
    }
  }
  return findings;
}

function skipsWordLists(
  block: ParsedChapterBlock,
  auditedChapterKey: string | undefined,
): boolean {
  if (block.isDraft || !block.sealVerified) return false;
  return (
    auditedChapterKey === undefined || block.title.key !== auditedChapterKey
  );
}

function blockHeadingOf(block: ParsedRelationshipBlock): string | undefined {
  return block.kind === "loose" ? undefined : block.heading;
}

function looseLineFor(
  block: ParsedRelationshipBlock,
  itemIndex: number | undefined,
): number | undefined {
  if (block.kind !== "loose") return undefined;
  return itemIndex === undefined
    ? block.line
    : (block.items[itemIndex]?.line ?? block.line);
}

function locateOnBlock(
  block: ParsedRelationshipBlock,
  findings: readonly Reported[],
): Reported[] {
  const blockHeading = blockHeadingOf(block);
  return findings.map((finding) => {
    const looseLine = looseLineFor(block, finding.location?.itemIndex);
    return {
      ...finding,
      location: {
        ...(blockHeading === undefined ? {} : { blockHeading }),
        ...(looseLine === undefined ? {} : { line: looseLine }),
        ...finding.location,
      },
    };
  });
}

function locateShapeFindings(
  block: ParsedRelationshipBlock,
  findings: readonly ShapeFinding[],
): Reported[] {
  const blockHeading = blockHeadingOf(block);
  return findings.map((finding) => {
    const looseLine = looseLineFor(block, finding.itemIndex);
    return {
      kind: finding.kind,
      detail: finding.detail,
      location: {
        ...(blockHeading === undefined ? {} : { blockHeading }),
        ...(looseLine === undefined ? {} : { line: looseLine }),
        ...(finding.isProvenance === undefined ? {} : { isProvenance: true }),
        ...(finding.isSummaryLine === undefined ? {} : { isSummaryLine: true }),
        ...(finding.itemIndex === undefined
          ? {}
          : { itemIndex: finding.itemIndex }),
      },
    };
  });
}

function locateFactTableFindings(
  blockHeading: string,
  findings: readonly {
    readonly kind: string;
    readonly detail: string;
    readonly isProvenance?: true;
    readonly line?: number;
  }[],
): Reported[] {
  return findings.map((finding) => ({
    kind: finding.kind,
    detail: finding.detail,
    location: {
      blockHeading,
      ...(finding.isProvenance === undefined
        ? {}
        : { isProvenance: true as const }),
      ...(finding.line === undefined ? {} : { line: finding.line }),
    },
  }));
}

function factTableSourceOf<T>(
  heading: string,
  entry: T | null,
):
  | { readonly kind: "markdown-only" }
  | {
      readonly kind: "with-store";
      readonly blockEntries: ReadonlyMap<string, T>;
    } {
  return entry === null
    ? { kind: "markdown-only" }
    : { kind: "with-store", blockEntries: new Map([[heading, entry]]) };
}

function factTableFindingsForBlock(input: {
  readonly block: ParsedRelationshipBlock;
  readonly recordId: SectionRead["note"]["recordId"];
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly labelPattern: RegExp | null;
}): Reported[] {
  const { block, recordId, declaredSources, logRowRecords, labelPattern } =
    input;
  const declaredOption =
    declaredSources === undefined ? {} : { declaredSources };
  if (block.kind === "standing-facts") {
    return locateFactTableFindings(
      block.heading,
      standingFactsFindings({
        parsed: block.table,
        headingLine: block.headingLine,
        recordId,
        source: factTableSourceOf(block.heading, block.blockEntry),
        ...declaredOption,
        logRowRecords,
        hasQuoteRun: hasRelationshipWordRun,
      }),
    );
  }
  if (block.kind === "plans") {
    return locateFactTableFindings(
      block.heading,
      plansFindings({
        parsed: block.table,
        headingLine: block.headingLine,
        recordId,
        source: factTableSourceOf(block.heading, block.blockEntry),
        ...declaredOption,
        logRowRecords,
        hasQuoteRun: hasRelationshipWordRun,
        labelPattern,
      }),
    );
  }
  if (block.kind === "superseded-facts") {
    return locateFactTableFindings(
      block.heading,
      supersededFactsFindings({
        parsed: block.table,
        headingLine: block.headingLine,
        recordId,
        source: factTableSourceOf(block.heading, block.blockEntry),
        ...declaredOption,
        logRowRecords,
        hasQuoteRun: hasRelationshipWordRun,
      }),
    );
  }
  return [];
}

function evaluateRelationshipSection(input: {
  readonly section: SectionRead;
  readonly settings: RelationshipSettings;
  readonly compiled: {
    readonly labelPattern: RegExp | null;
    readonly tonePattern: RegExp | null;
    readonly unclearPattern: RegExp | null;
    readonly writtenSources: ReadonlySet<string>;
    readonly parseOptions: {
      readonly sealOf?: (block: ObservedBlock) => string | null;
    };
  };
  readonly options: RelationshipRuleOptions;
  readonly runtimeOptions: RelationshipRulesRuntimeOptions | undefined;
}): readonly RelationshipAuditFinding[] {
  const { section, settings, compiled, options, runtimeOptions } = input;
  const briefHeading = runtimeOptions?.briefHeading ?? options.briefHeading;
  const parsed = parseRelationshipSection(section, settings.sectionHeading, {
    ...compiled.parseOptions,
    ...(briefHeading === undefined ? {} : { briefHeading }),
  });
  if (!parsed.carriesSection) return [];
  const logRowRecords: WeeklyLogRowRecords = runtimeOptions?.logRowRecords ??
    options.logRowRecords ?? {
      kind: "available",
      records: new Map(),
    };
  const chapters = parsed.blocks.filter((block) => block.kind === "chapter");
  const archetypeSections =
    runtimeOptions?.archetypeSections ?? options.archetypeSections ?? [];
  const composedTitles = composedSectionTitleSet(
    archetypeSections,
    parsed,
    runtimeOptions?.archetypeTableInvalid,
  );
  const nonComposedBlocks = parsed.blocks.filter(
    (block) => block.kind !== "unknown" || !composedTitles.has(block.heading),
  );
  const reported: Reported[] = [
    ...nonComposedBlocks.flatMap((block) =>
      locateOnBlock(block, quoteFindingsForItems(block.items)),
    ),
    ...readModelFindingsForSection({
      parsed,
      recordId: section.note.recordId,
      logRowRecords,
    }),
    ...parsed.blocks.flatMap((block) =>
      factTableFindingsForBlock({
        block,
        recordId: section.note.recordId,
        ...(options.declaredSources === undefined
          ? {}
          : { declaredSources: options.declaredSources }),
        logRowRecords,
        labelPattern: compiled.labelPattern,
      }),
    ),
    ...chapters.flatMap((block) => {
      const declaredSources = skipsWordLists(block, options.auditedChapterKey)
        ? undefined
        : options.declaredSources;
      return evidenceFindingsForChapter({
        block,
        recordId: section.note.recordId,
        ...(declaredSources === undefined ? {} : { declaredSources }),
        logRowRecords,
      }).map((finding) => ({
        kind: finding.kind,
        detail: finding.detail,
        location: {
          blockHeading: block.heading,
          ...(finding.claimPosition === undefined
            ? {}
            : { claimPosition: finding.claimPosition }),
          ...(finding.isProvenance === undefined
            ? {}
            : { isProvenance: true as const }),
        },
      }));
    }),
    ...chapters.flatMap((block) =>
      summaryMatchFindingsForChapter(block).map((finding) => ({
        ...finding,
        location: {
          blockHeading: block.heading,
          isSummaryLine: true as const,
        },
      })),
    ),
    ...nonComposedBlocks.flatMap((block) =>
      block.kind === "chapter" &&
      skipsWordLists(block, options.auditedChapterKey)
        ? []
        : locateOnBlock(
            block,
            labelFindingsForBlock(block, compiled.labelPattern).map(
              (finding) => ({
                kind: finding.kind,
                detail: finding.detail,
                location: { itemIndex: finding.itemIndex },
              }),
            ),
          ),
    ),
    ...chapters.flatMap((block) =>
      compiled.unclearPattern !== null &&
      !skipsWordLists(block, options.auditedChapterKey)
        ? toneFindingsForChapter(
            block,
            compiled.tonePattern,
            compiled.unclearPattern,
            compiled.writtenSources,
          ).map((finding) => ({
            kind: finding.kind,
            detail: finding.detail,
            location: {
              blockHeading: block.heading,
              claimPosition: finding.claimPosition,
            },
          }))
        : [],
    ),
    ...patternFindingsForSection(parsed, section),
    ...blockOrderFindings(parsed, composedTitles, briefHeading),
    ...nonComposedBlocks.flatMap((block) =>
      locateShapeFindings(block, blockShapeFindings(block)),
    ),
    ...archetypeSectionFindings({
      parsed,
      composedSections: archetypeSections,
      recordId: section.note.recordId,
      ...(options.declaredSources === undefined
        ? {}
        : { declaredSources: options.declaredSources }),
      logRowRecords,
      hasQuoteRun: hasRelationshipWordRun,
      labelPattern: compiled.labelPattern,
    }),
    ...emptyHeadingFindings(section, settings.emptyHeadings).map((finding) => ({
      ...finding,
      location: { line: 1 },
    })),
  ];
  return reported.map((finding) => ({
    kind: finding.kind,
    detail: finding.detail,
    location: finding.location ?? {},
  }));
}

function compileRelationshipRuleSet(
  settings: RelationshipSettings,
  options: RelationshipRuleOptions,
) {
  return {
    labelPattern: wordsPattern(settings.labelWords),
    tonePattern: wordsPattern(settings.toneWords),
    unclearPattern: wordsPattern([relationshipSectionWords.toneUnclear]),
    writtenSources: new Set(settings.writtenSources),
    parseOptions:
      options.sealOf === undefined ? {} : { sealOf: options.sealOf },
  };
}

export function relationshipAuditRulesFor(
  settings: RelationshipSettings,
  options: RelationshipRuleOptions = {},
): (
  section: SectionRead,
  runtimeOptions?: RelationshipRulesRuntimeOptions,
) => readonly RelationshipAuditFinding[] {
  const compiled = compileRelationshipRuleSet(settings, options);
  return (section, runtimeOptions) =>
    evaluateRelationshipSection({
      section,
      settings,
      compiled,
      options,
      runtimeOptions,
    });
}

export function relationshipRulesFor(
  settings: RelationshipSettings,
  options: RelationshipRuleOptions = {},
): RelationshipRules {
  const auditRules = relationshipAuditRulesFor(settings, options);
  return (section, runtimeOptions): readonly RelationshipFinding[] =>
    auditRules(section, runtimeOptions).map((finding) => ({
      path: section.note.location.label,
      kind: finding.kind,
      detail: finding.detail,
    }));
}
