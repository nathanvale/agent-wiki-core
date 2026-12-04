import { thirdLevelHeadingPattern } from "../../note-surface/rules.ts";
import type {
  BlockEntry,
  ObservedBlock,
  PlainBlock,
  SectionRead,
} from "../../note-surface/rules.ts";
import { sectionContentLines } from "../../shared/rules.ts";
import {
  isNonSummaryLine,
  nextContentLineIndex,
  readDraftChapterLines,
  relationshipSectionWords,
  scanBodyItems,
} from "./body/rules.ts";
import type { BlockBodyItem } from "./body/rules.ts";
import type { ClaimEvidenceMap } from "./claim-evidence/rules.ts";
import {
  parseBriefProvenance,
  parseChapterProvenance,
} from "./provenance/rules.ts";
import type { ParsedProvenance } from "./provenance/rules.ts";
import { parseSummaryLine } from "./summary-line/rules.ts";
import type { ParsedSummaryLine } from "./summary-line/rules.ts";
import { isChapterHeading, parseChapterTitle } from "./title/rules.ts";
import type { ChapterTitle } from "./title/rules.ts";

export const relationshipSectionLimits = {
  briefLines: 5,
} as const;

export type ParsedBriefBlock = {
  readonly kind: "brief";
  readonly entry: BlockEntry | null;
  readonly provenance: ParsedProvenance | null;
  readonly heading: string;
  readonly items: readonly BlockBodyItem[];
  readonly contentLineCount: number;
};

export type ParsedChapterBlock = {
  readonly kind: "chapter";
  readonly entry: BlockEntry | null;
  readonly sealVerified: boolean;
  readonly provenance: ParsedProvenance | null;
  readonly heading: string;
  readonly title: ChapterTitle;
  readonly isDraft: boolean;
  readonly summaryLinePresent: boolean;
  readonly summaryLine: ParsedSummaryLine | null;
  readonly hasSpacingFault: boolean;
  readonly items: readonly BlockBodyItem[];
};

type ParsedUnknownBlock = {
  readonly kind: "unknown";
  readonly heading: string;
  readonly items: readonly BlockBodyItem[];
};

type ParsedLooseBlock = {
  readonly kind: "loose";
  readonly items: readonly BlockBodyItem[];
};

export type ChapterClaimItem = Extract<
  BlockBodyItem,
  { readonly kind: "chapter-claim" }
>;

export function chapterClaimsOf(
  block: ParsedChapterBlock,
): readonly ChapterClaimItem[] {
  return block.items.flatMap((item) =>
    item.kind === "chapter-claim" ? [item] : [],
  );
}

export function recordedClaimEvidenceOf(
  block: ParsedBriefBlock | ParsedChapterBlock,
): ClaimEvidenceMap | null {
  return block.entry === null
    ? null
    : (block.provenance?.claimEvidence ?? null);
}

export type ParsedRelationshipBlock =
  | ParsedBriefBlock
  | ParsedChapterBlock
  | ParsedUnknownBlock
  | ParsedLooseBlock;

export type ParsedRelationshipSection = {
  readonly carriesSection: boolean;
  readonly blocks: readonly ParsedRelationshipBlock[];
};

function countLeadingBlankLines(
  lines: readonly string[],
  start: number,
): number {
  let count = 0;
  while (
    start + count < lines.length &&
    (lines[start + count] ?? "").trim() === ""
  )
    count += 1;
  return count;
}

function parseChapterBlock(
  entry: BlockEntry | null,
  sealVerified: boolean,
  heading: string,
  bodyLines: readonly string[],
): ParsedChapterBlock {
  const title = parseChapterTitle(heading);
  const isDraft =
    title.kind === "draft" || (title.kind === "malformed" && title.isDraft);
  const provenance =
    entry === null ? null : parseChapterProvenance(entry.fields, isDraft);
  let cursor = nextContentLineIndex(bodyLines, 0);
  const firstLine = bodyLines[cursor];
  const hasSummaryLine =
    firstLine !== undefined && !isNonSummaryLine(firstLine);
  const summaryLine = hasSummaryLine
    ? parseSummaryLine(firstLine, {
        isDraft,
        allowOutOfOrderCounted:
          provenance !== null && provenance.counted !== null,
        allowSingleMiddlePart: provenance !== null,
      })
    : null;
  if (hasSummaryLine) cursor += 1;

  const draftDetails = readDraftChapterLines(bodyLines, cursor, isDraft);
  const blankCount = countLeadingBlankLines(bodyLines, draftDetails.nextCursor);
  const remainingScan = scanBodyItems(
    bodyLines.slice(draftDetails.nextCursor + blankCount),
    "chapter-body",
  );

  return {
    kind: "chapter",
    entry,
    sealVerified,
    provenance,
    heading,
    title,
    isDraft,
    summaryLinePresent: hasSummaryLine,
    summaryLine,
    hasSpacingFault:
      hasSummaryLine && remainingScan.items.length > 0 && blankCount !== 1,
    items: [...draftDetails.items, ...remainingScan.items],
  };
}

function parseBlock(
  plain: PlainBlock | null,
  entry: BlockEntry | null,
  sealVerified: boolean,
): ParsedRelationshipBlock | null {
  if (plain === null) return null;
  const rawLines = sectionContentLines(plain).map((item) => item.text);
  if (rawLines.length === 0) return null;
  const headingMatch = thirdLevelHeadingPattern.exec(rawLines[0] ?? "");
  if (headingMatch === null || headingMatch[1] === undefined) {
    return {
      kind: "loose",
      items: scanBodyItems(rawLines, "plain-lines").items,
    };
  }
  const heading = headingMatch[1].trim();
  const bodyLines = rawLines.slice(1);
  if (heading === relationshipSectionWords.briefHeading) {
    const scanned = scanBodyItems(bodyLines, "brief");
    return {
      kind: "brief",
      entry,
      provenance: entry === null ? null : parseBriefProvenance(entry.fields),
      heading,
      ...scanned,
    };
  }
  if (isChapterHeading(heading)) {
    return parseChapterBlock(entry, sealVerified, heading, bodyLines);
  }
  return {
    kind: "unknown",
    heading,
    items: scanBodyItems(bodyLines, "plain-lines").items,
  };
}

export function parseRelationshipSection(
  section: SectionRead,
  sectionHeading: string,
  options: {
    readonly sealOf?: (block: ObservedBlock) => string | null;
  } = {},
): ParsedRelationshipSection {
  const lowerHeading = sectionHeading.toLowerCase();
  const headingHasContent = section.note.context.headings.some(
    (heading) =>
      heading.name.toLowerCase() === lowerHeading && heading.hasContent,
  );
  const sealOf = options.sealOf;
  const orderedBlocks = [
    ...section.note.blocks.map((block, index) => {
      const entry = section.entries.get(block.key) ?? null;
      return {
        plain: block.plain,
        entry,
        sealVerified:
          entry !== null &&
          sealOf !== undefined &&
          sealOf(block) === entry.seal,
        line: block.line ?? null,
        order: index,
      };
    }),
    ...(section.note.unmarkedBlocks ?? []).map((block, index) => ({
      plain: block.plain,
      entry: null,
      sealVerified: false,
      line: block.line,
      order: section.note.blocks.length + index,
    })),
  ].toSorted((left, right) => {
    if (left.line !== null && right.line !== null && left.line !== right.line) {
      return left.line - right.line;
    }
    return left.order - right.order;
  });
  const blocks = orderedBlocks.flatMap(({ plain, entry, sealVerified }) => {
    const parsed = parseBlock(plain, entry, sealVerified);
    return parsed === null ? [] : [parsed];
  });
  return { carriesSection: headingHasContent || blocks.length > 0, blocks };
}
