import { ingestionStringShapes } from "../ingestion/rules.ts";
import type { ObservedBlock, SectionRead } from "../note-surface/rules.ts";
import { evidenceFindingsForChapter } from "./evidence/rules.ts";
import { labelFindingsForBlock } from "./label/rules.ts";
import { patternFindingsForSection } from "./pattern/rules.ts";
import { readModelFindingsForSection } from "./read-model/rules.ts";
import { relationshipSectionWords } from "./section/body/rules.ts";
import type { BlockBodyItem } from "./section/body/rules.ts";
import {
  parseRelationshipSection,
  relationshipSectionLimits,
} from "./section/rules.ts";
import type {
  ParsedBriefBlock,
  ParsedChapterBlock,
  ParsedRelationshipBlock,
  ParsedRelationshipSection,
} from "./section/rules.ts";
import { summaryMatchFindingsForChapter } from "./summary-match/rules.ts";
import { toneFindingsForChapter } from "./tone/rules.ts";

export type RelationshipSettings = {
  readonly sectionHeading: string;
  readonly labelWords: readonly string[];
  readonly toneWords: readonly string[];
  readonly writtenSources: readonly string[];
  readonly emptyHeadings: readonly string[];
};

type RelationshipFinding = {
  readonly path: string;
  readonly kind: string;
  readonly detail: string;
};

export type RelationshipRules = (
  section: SectionRead,
) => readonly RelationshipFinding[];

type RelationshipRuleOptions = {
  readonly sealOf?: (block: ObservedBlock) => string | null;
  readonly auditedChapterKey?: string;
};

type Reported = {
  readonly kind: string;
  readonly detail: string;
};

const sourceNamePattern = new RegExp(ingestionStringShapes.name);
const doubleQuotedPattern = /"([^"]*)"/g;

function escapePattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wordsPattern(words: readonly string[]): RegExp | null {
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

function hasFourWordQuotedRun(text: string): boolean {
  for (const matched of text.matchAll(doubleQuotedPattern)) {
    const inner = (matched[1] ?? "").trim();
    if (inner !== "" && inner.split(/\s+/).length >= 4) return true;
  }
  return false;
}

function stringArrayFault(
  value: unknown,
  field: string,
  entryKind: string,
): string | null {
  if (!Array.isArray(value)) return `${field} must be a list of strings`;
  for (const entry of value) {
    if (typeof entry !== "string") return `${field} must hold strings only`;
    if (entry.trim() === "") return `a ${field} ${entryKind} entry is blank`;
  }
  return null;
}

function settingsFault(settings: unknown): string | null {
  if (
    typeof settings !== "object" ||
    settings === null ||
    Array.isArray(settings)
  ) {
    return "relationship settings must be an object";
  }
  const fields = new Map<string, unknown>(Object.entries(settings));
  const sectionHeading = fields.get("sectionHeading");
  if (typeof sectionHeading !== "string") {
    return "sectionHeading must be a string";
  }
  if (sectionHeading.trim() === "") return "sectionHeading is blank";
  if (sectionHeading.trim() !== sectionHeading) {
    return "sectionHeading must not carry surrounding whitespace";
  }
  const listFault =
    stringArrayFault(fields.get("emptyHeadings"), "emptyHeadings", "heading") ??
    stringArrayFault(fields.get("labelWords"), "labelWords", "word") ??
    stringArrayFault(fields.get("toneWords"), "toneWords", "word") ??
    stringArrayFault(fields.get("writtenSources"), "writtenSources", "source");
  if (listFault !== null) return listFault;
  const writtenSources = fields.get("writtenSources");
  if (
    Array.isArray(writtenSources) &&
    writtenSources.some(
      (source) => typeof source !== "string" || !sourceNamePattern.test(source),
    )
  ) {
    return "a writtenSources entry is outside the name shape";
  }
  return null;
}

export function assertRelationshipSettings(
  settings: RelationshipSettings,
): void {
  const fault = settingsFault(settings);
  if (fault !== null) {
    throw new Error(
      `Invalid relationship settings: ${fault}. Repair: give non-blank heading names, word entries and written source names of lower-case letters, digits and hyphens starting with a letter.`,
    );
  }
}

function quoteFindingsForItems(items: readonly BlockBodyItem[]): Reported[] {
  const findings: Reported[] = [];
  for (const item of items) {
    if (item.kind === "blockquote") {
      findings.push({
        kind: "quote-blockquote",
        detail: "A blockquote copies another person's words into the section.",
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
    if (text !== null && hasFourWordQuotedRun(text)) {
      findings.push({
        kind: "quote-run",
        detail:
          "A double-quoted run of four or more words copies words into the section.",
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

function itemShapeFindings(item: BlockBodyItem): Reported[] {
  switch (item.kind) {
    case "blockquote":
    case "draft-line":
      return [];
    case "fenced-block":
      return [
        {
          kind: "shape-fenced-block",
          detail:
            "A fenced code block is not allowed inside the relationship section.",
        },
      ];
    case "unknown-heading":
      return [
        {
          kind: "shape-unknown-heading",
          detail: `Heading "${item.heading}" is not a known relationship block.`,
        },
      ];
    case "provenance":
      return [
        {
          kind: "shape-provenance-line",
          detail:
            "A provenance: line belongs only in a draft file, never in a note.",
        },
      ];
    case "prose":
      return [
        {
          kind: "shape-prose-line",
          detail:
            "Every line in a relationship block must be a single-line bullet.",
        },
      ];
    case "wrapped-claim":
      return [
        {
          kind: "shape-wrapped-claim",
          detail:
            "A claim or brief line must stay on one physical line and never wrap.",
        },
      ];
    case "draft-line-invalid":
      return [{ kind: "shape-draft-line", detail: item.detail }];
    case "brief-line": {
      const findings: Reported[] = [];
      if (!item.cueValid) {
        findings.push({
          kind: "shape-brief-cue",
          detail:
            'A brief line must open with a bold cue of the form "- **<Cue>:** <text>".',
        });
      }
      if (item.hasVisibleEvidence) {
        findings.push({
          kind: "shape-claim-evidence",
          detail:
            "A brief line must show no footnote or trailing bracketed evidence list.",
        });
      }
      return findings;
    }
    case "chapter-claim": {
      const findings: Reported[] = [];
      if (item.mark === null) {
        findings.push({
          kind: "shape-memo-mark",
          detail:
            'Every chapter claim must open with "Observed:", "Inferred:", "Owner\'s word:" or "Pattern:".',
        });
      }
      if (item.hasVisibleEvidence) {
        findings.push({
          kind: "shape-claim-evidence",
          detail:
            "A claim line must show no footnote or trailing bracketed evidence list.",
        });
      }
      return findings;
    }
    default: {
      const unhandled: never = item;
      return unhandled;
    }
  }
}

function chapterShapeFindings(block: ParsedChapterBlock): Reported[] {
  const findings: Reported[] = [];
  if (block.title.kind === "malformed") {
    findings.push({
      kind: "shape-chapter-title",
      detail: `Chapter heading "${block.heading}" is malformed: ${block.title.reason}.`,
    });
  }
  if (!block.summaryLinePresent) {
    findings.push({
      kind: "shape-summary-line",
      detail: `Chapter "${block.heading}" is missing its summary line.`,
    });
  } else if (block.summaryLine !== null && !block.summaryLine.ok) {
    findings.push({
      kind: "shape-summary-line",
      detail: `Chapter "${block.heading}" has a malformed summary line: ${block.summaryLine.reason}.`,
    });
  }
  if (block.hasSpacingFault) {
    findings.push({
      kind: "shape-blank-line",
      detail: `Chapter "${block.heading}" must leave exactly one blank line between its summary part and its claims.`,
    });
  }
  return [
    ...findings,
    ...(block.provenance?.faults ?? []),
    ...block.items.flatMap((item) => itemShapeFindings(item)),
  ];
}

function briefShapeFindings(block: ParsedBriefBlock): Reported[] {
  const findings = [
    ...(block.provenance?.faults ?? []),
    ...block.items.flatMap((item) => itemShapeFindings(item)),
  ];
  if (block.contentLineCount > relationshipSectionLimits.briefLines) {
    findings.push({
      kind: "shape-brief-cap",
      detail: `"${relationshipSectionWords.briefHeading}" holds ${String(block.contentLineCount)} lines; the limit is ${String(relationshipSectionLimits.briefLines)}.`,
    });
  }
  return findings;
}

function descendingKeyFindings(
  keys: readonly string[],
  detail: string,
): Reported[] {
  const findings: Reported[] = [];
  for (let index = 1; index < keys.length; index += 1) {
    const current = keys[index];
    const previous = keys[index - 1];
    if (
      current !== undefined &&
      previous !== undefined &&
      current >= previous
    ) {
      findings.push({ kind: "shape-chapter-order", detail });
    }
  }
  return findings;
}

function draftKeyOrderFindings(
  draftKeys: readonly string[],
  approvedKeys: readonly string[],
): Reported[] {
  const latestApproved = approvedKeys.reduce<string | null>(
    (best, key) => (best === null || key > best ? key : best),
    null,
  );
  if (latestApproved === null) return [];
  return draftKeys
    .filter((draftKey) => draftKey <= latestApproved)
    .map((draftKey) => ({
      kind: "shape-chapter-order",
      detail: `Draft chapter "${draftKey}" must have a key later than approved chapter "${latestApproved}".`,
    }));
}

function blockRankOf(block: ParsedBriefBlock | ParsedChapterBlock): number {
  if (block.kind === "brief") return 0;
  return block.isDraft ? 1 : 2;
}

function knownBlockOrderFindings(
  blocks: readonly (ParsedBriefBlock | ParsedChapterBlock)[],
): Reported[] {
  const findings: Reported[] = [];
  let maxRank = -1;
  let seenBrief = false;
  const draftKeys: string[] = [];
  const approvedKeys: string[] = [];

  for (const block of blocks) {
    const rank = blockRankOf(block);
    if (rank < maxRank || (block.kind === "brief" && seenBrief)) {
      findings.push({
        kind: "shape-block-order",
        detail:
          'Relationship blocks must appear in order: "The story so far", draft chapters, then approved chapters.',
      });
    }
    seenBrief = seenBrief || block.kind === "brief";
    if (block.kind === "chapter" && block.title.key !== null) {
      (block.isDraft ? draftKeys : approvedKeys).push(block.title.key);
    }
    maxRank = Math.max(maxRank, rank);
  }

  return [
    ...findings,
    ...descendingKeyFindings(
      draftKeys,
      "Draft chapters must appear in strictly descending key order.",
    ),
    ...descendingKeyFindings(
      approvedKeys,
      "Approved chapters must appear in strictly descending key order.",
    ),
    ...draftKeyOrderFindings(draftKeys, approvedKeys),
  ];
}

function blockOrderFindings(parsed: ParsedRelationshipSection): Reported[] {
  const unknownFindings: Reported[] = parsed.blocks
    .filter((block) => block.kind === "unknown")
    .map((block) => ({
      kind: "shape-unknown-heading",
      detail: `Third-level heading "${block.heading}" is not a known relationship block.`,
    }));
  const knownBlocks = parsed.blocks.flatMap((block) =>
    block.kind === "brief" || block.kind === "chapter" ? [block] : [],
  );
  return [...unknownFindings, ...knownBlockOrderFindings(knownBlocks)];
}

function emptyHeadingFindings(
  section: SectionRead,
  emptyHeadings: readonly string[],
): Reported[] {
  const nonEmptyLower = new Set(
    section.note.context.headings
      .filter((heading) => heading.hasContent)
      .map((heading) => heading.name.toLowerCase()),
  );
  return emptyHeadings
    .filter((heading) => nonEmptyLower.has(heading.toLowerCase()))
    .map((heading) => ({
      kind: "shape-heading-not-empty",
      detail: `"## ${heading}" must stay empty on a note that carries the relationship section.`,
    }));
}

function blockShapeFindings(block: ParsedRelationshipBlock): Reported[] {
  switch (block.kind) {
    case "brief":
      return briefShapeFindings(block);
    case "chapter":
      return chapterShapeFindings(block);
    case "unknown":
    case "loose":
      return block.items.flatMap((item) => itemShapeFindings(item));
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}

export function relationshipRulesFor(
  settings: RelationshipSettings,
  options: RelationshipRuleOptions = {},
): RelationshipRules {
  const labelPattern = wordsPattern(settings.labelWords);
  const tonePattern = wordsPattern(settings.toneWords);
  const unclearPattern = wordsPattern([relationshipSectionWords.toneUnclear]);
  const writtenSources = new Set(settings.writtenSources);
  const parseOptions =
    options.sealOf === undefined ? {} : { sealOf: options.sealOf };
  return (section): readonly RelationshipFinding[] => {
    const parsed = parseRelationshipSection(
      section,
      settings.sectionHeading,
      parseOptions,
    );
    if (!parsed.carriesSection) return [];
    const chapters = parsed.blocks.filter((block) => block.kind === "chapter");
    const reported: Reported[] = [
      ...parsed.blocks.flatMap((block) => quoteFindingsForItems(block.items)),
      ...readModelFindingsForSection(parsed),
      ...chapters.flatMap(evidenceFindingsForChapter),
      ...chapters.flatMap(summaryMatchFindingsForChapter),
      ...parsed.blocks.flatMap((block) =>
        block.kind === "chapter" &&
        skipsWordLists(block, options.auditedChapterKey)
          ? []
          : labelFindingsForBlock(block, labelPattern),
      ),
      ...chapters.flatMap((block) =>
        unclearPattern !== null &&
        !skipsWordLists(block, options.auditedChapterKey)
          ? toneFindingsForChapter(
              block,
              tonePattern,
              unclearPattern,
              writtenSources,
            )
          : [],
      ),
      ...patternFindingsForSection(parsed, section),
      ...blockOrderFindings(parsed),
      ...parsed.blocks.flatMap(blockShapeFindings),
      ...emptyHeadingFindings(section, settings.emptyHeadings),
    ];
    return reported.map((finding) => ({
      path: section.note.location.label,
      ...finding,
    }));
  };
}
