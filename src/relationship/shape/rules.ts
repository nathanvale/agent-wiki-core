import type { SectionRead } from "../../note-surface/rules.ts";
import { relationshipSectionWords } from "../section/body/rules.ts";
import type { BlockBodyItem } from "../section/body/rules.ts";
import { relationshipSectionLimits } from "../section/rules.ts";
import type {
  ParsedBriefBlock,
  ParsedChapterBlock,
  ParsedRelationshipBlock,
  ParsedRelationshipSection,
} from "../section/rules.ts";

export type ShapeFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly isProvenance?: true;
  readonly isSummaryLine?: true;
  readonly itemIndex?: number;
};

function itemShapeFindings(
  item: BlockBodyItem,
  itemIndex: number,
): ShapeFinding[] {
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
          itemIndex,
        },
      ];
    case "unknown-heading":
      return [
        {
          kind: "shape-unknown-heading",
          detail: `Heading "${item.heading}" is not a known relationship block.`,
          itemIndex,
        },
      ];
    case "provenance":
      return [
        {
          kind: "shape-provenance-line",
          detail:
            "A provenance: line belongs only in a draft file, never in a note.",
          itemIndex,
        },
      ];
    case "prose":
      return [
        {
          kind: "shape-prose-line",
          detail:
            "Every line in a relationship block must be a single-line bullet.",
          itemIndex,
        },
      ];
    case "wrapped-claim":
      return [
        {
          kind: "shape-wrapped-claim",
          detail:
            "A claim or brief line must stay on one physical line and never wrap.",
          itemIndex,
        },
      ];
    case "draft-line-invalid":
      return [{ kind: "shape-draft-line", detail: item.detail, itemIndex }];
    case "brief-line": {
      const findings: ShapeFinding[] = [];
      if (!item.cueValid) {
        findings.push({
          kind: "shape-brief-cue",
          detail:
            'A brief line must open with a bold cue of the form "- **<Cue>:** <text>".',
          itemIndex,
        });
      }
      if (item.hasVisibleEvidence) {
        findings.push({
          kind: "shape-claim-evidence",
          detail:
            "A brief line must show no footnote or trailing bracketed evidence list.",
          itemIndex,
        });
      }
      return findings;
    }
    case "chapter-claim": {
      const findings: ShapeFinding[] = [];
      if (item.mark === null) {
        findings.push({
          kind: "shape-memo-mark",
          detail:
            'Every chapter claim must open with "Observed:", "Inferred:", "Owner\'s word:" or "Pattern:".',
          itemIndex,
        });
      }
      if (item.hasVisibleEvidence) {
        findings.push({
          kind: "shape-claim-evidence",
          detail:
            "A claim line must show no footnote or trailing bracketed evidence list.",
          itemIndex,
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

function provenanceAndItemFindings(
  block: ParsedBriefBlock | ParsedChapterBlock,
): ShapeFinding[] {
  return [
    ...(block.provenance?.faults ?? []).map((fault) => ({
      ...fault,
      isProvenance: true as const,
    })),
    ...block.items.flatMap((item, index) => itemShapeFindings(item, index)),
  ];
}

function chapterShapeFindings(block: ParsedChapterBlock): ShapeFinding[] {
  const findings: ShapeFinding[] = [];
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
      isSummaryLine: true,
    });
  }
  if (block.hasSpacingFault) {
    findings.push({
      kind: "shape-blank-line",
      detail: `Chapter "${block.heading}" must leave exactly one blank line between its summary part and its claims.`,
      isSummaryLine: true,
    });
  }
  return [...findings, ...provenanceAndItemFindings(block)];
}

function briefShapeFindings(block: ParsedBriefBlock): ShapeFinding[] {
  const findings = provenanceAndItemFindings(block);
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
): ShapeFinding[] {
  const findings: ShapeFinding[] = [];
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
): ShapeFinding[] {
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
): ShapeFinding[] {
  const findings: ShapeFinding[] = [];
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

export function blockOrderFindings(
  parsed: ParsedRelationshipSection,
): ShapeFinding[] {
  const unknownFindings: ShapeFinding[] = parsed.blocks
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

export function emptyHeadingFindings(
  section: SectionRead,
  emptyHeadings: readonly string[],
): ShapeFinding[] {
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

export function blockShapeFindings(
  block: ParsedRelationshipBlock,
): ShapeFinding[] {
  switch (block.kind) {
    case "brief":
      return briefShapeFindings(block);
    case "chapter":
      return chapterShapeFindings(block);
    case "unknown":
    case "loose":
      return block.items.flatMap((item, index) =>
        itemShapeFindings(item, index),
      );
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}
