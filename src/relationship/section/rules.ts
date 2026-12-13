import { thirdLevelHeadingPattern } from "../../note-surface/rules.ts";
import type {
  BlockEntry,
  ObservedBlock,
  PlainBlock,
  SectionRead,
} from "../../note-surface/rules.ts";
import { sectionContentLines } from "../../shared/rules.ts";
import {
  type ParsedPlansBlock,
  type PlansBlockEntry,
  parsePlansBlock,
  parsePlansBlockEntry,
  plansHeading,
} from "../fact-tables/plans/rules.ts";
import {
  type ParsedStandingFactsBlock,
  type StandingFactsBlockEntry,
  parseStandingFactsBlock,
  parseStandingFactsBlockEntry,
  standingFactsHeading,
} from "../fact-tables/rules.ts";
import {
  type ParsedSupersededFactsBlock,
  type SupersededFactsBlockEntry,
  parseSupersededFactsBlock,
  parseSupersededFactsBlockEntry,
  supersededFactsHeading,
} from "../fact-tables/superseded/rules.ts";
import {
  isNonSummaryLine,
  nextContentLineIndex,
  readDraftChapterLines,
  readRevisionReasonLine,
  relationshipSectionWords,
  scanBodyItems,
} from "./body/rules.ts";
import type { BlockBodyItem, SectionBodyLine } from "./body/rules.ts";
import type { ClaimEvidenceMap } from "./claim-evidence/rules.ts";
import {
  parseBriefProvenance,
  parseChapterProvenance,
} from "./provenance/rules.ts";
import type { ParsedProvenance } from "./provenance/rules.ts";
import type { ParsedRevisionReason } from "./revision/rules.ts";
import { parseSummaryLine } from "./summary-line/rules.ts";
import type { ParsedSummaryLine } from "./summary-line/rules.ts";
import { isChapterHeading, parseChapterTitle } from "./title/rules.ts";
import type { ChapterTitle } from "./title/rules.ts";
import {
  isVolumeHeading,
  parseVolumeBlock,
  type ParsedVolumeBlock,
} from "../volume/rules.ts";
import {
  comingUpHeading,
  parseComingUpBlock,
  type ParsedComingUpBlock,
} from "../shape/coming-up/rules.ts";

export type { ParsedComingUpBlock };

export const relationshipSectionLimits = {
  briefLines: 5,
} as const;

export const relationshipSectionHeadings: readonly string[] = [
  relationshipSectionWords.briefHeading,
  "Coming up",
  standingFactsHeading,
  plansHeading,
  supersededFactsHeading,
];

export type ParsedBriefBlock = {
  readonly kind: "brief";
  readonly entry: BlockEntry | null;
  readonly provenance: ParsedProvenance | null;
  readonly heading: string;
  readonly headingLine: number;
  readonly items: readonly BlockBodyItem[];
  readonly contentLineCount: number;
};

export type ParsedChapterBlock = {
  readonly kind: "chapter";
  readonly entry: BlockEntry | null;
  readonly sealVerified: boolean;
  readonly provenance: ParsedProvenance | null;
  readonly heading: string;
  readonly headingLine: number;
  readonly title: ChapterTitle;
  readonly isDraft: boolean;
  readonly summaryLinePresent: boolean;
  readonly summaryLineRaw: string | null;
  readonly summaryLineNumber: number | null;
  readonly summaryLine: ParsedSummaryLine | null;
  readonly revisionReason: ParsedRevisionReason;
  readonly hasSpacingFault: boolean;
  readonly items: readonly BlockBodyItem[];
};

export type ParsedStandingFactsSectionBlock = {
  readonly kind: "standing-facts";
  readonly entry: BlockEntry | null;
  readonly blockEntry: StandingFactsBlockEntry | null;
  readonly heading: string;
  readonly headingLine: number;
  readonly table: ParsedStandingFactsBlock;
  readonly items: readonly BlockBodyItem[];
};

export type ParsedPlansSectionBlock = {
  readonly kind: "plans";
  readonly entry: BlockEntry | null;
  readonly blockEntry: PlansBlockEntry | null;
  readonly heading: string;
  readonly headingLine: number;
  readonly table: ParsedPlansBlock;
  readonly items: readonly BlockBodyItem[];
};

export type ParsedSupersededFactsSectionBlock = {
  readonly kind: "superseded-facts";
  readonly entry: BlockEntry | null;
  readonly blockEntry: SupersededFactsBlockEntry | null;
  readonly heading: string;
  readonly headingLine: number;
  readonly table: ParsedSupersededFactsBlock;
  readonly items: readonly BlockBodyItem[];
};

export type ParsedUnknownBlock = {
  readonly kind: "unknown";
  readonly heading: string;
  readonly headingLine: number;
  readonly bodyLines: readonly SectionBodyLine[];
  readonly items: readonly BlockBodyItem[];
};

type ParsedLooseBlock = {
  readonly kind: "loose";
  readonly line: number;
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
  block: ParsedBriefBlock | ParsedComingUpBlock | ParsedChapterBlock,
): ClaimEvidenceMap | null {
  return block.entry === null
    ? null
    : (block.provenance?.claimEvidence ?? null);
}

export type ParsedRelationshipBlock =
  | ParsedBriefBlock
  | ParsedComingUpBlock
  | ParsedStandingFactsSectionBlock
  | ParsedPlansSectionBlock
  | ParsedSupersededFactsSectionBlock
  | ParsedChapterBlock
  | ParsedVolumeBlock
  | ParsedUnknownBlock
  | ParsedLooseBlock;

export function standingFactsBlockOf(
  parsed: ParsedRelationshipSection,
): ParsedStandingFactsSectionBlock | null {
  for (const block of parsed.blocks) {
    if (block.kind === "standing-facts") return block;
  }
  return null;
}

export function plansBlockOf(
  parsed: ParsedRelationshipSection,
): ParsedPlansSectionBlock | null {
  for (const block of parsed.blocks) {
    if (block.kind === "plans") return block;
  }
  return null;
}

export function supersededFactsBlockOf(
  parsed: ParsedRelationshipSection,
): ParsedSupersededFactsSectionBlock | null {
  for (const block of parsed.blocks) {
    if (block.kind === "superseded-facts") return block;
  }
  return null;
}

export type ParsedRelationshipSection = {
  readonly carriesSection: boolean;
  readonly blocks: readonly ParsedRelationshipBlock[];
};

function countLeadingBlankLines(
  lines: readonly SectionBodyLine[],
  start: number,
): number {
  let count = 0;
  while (
    start + count < lines.length &&
    (lines[start + count]?.text ?? "").trim() === ""
  )
    count += 1;
  return count;
}

function parseChapterBlock(
  entry: BlockEntry | null,
  sealVerified: boolean,
  heading: string,
  headingLine: number,
  bodyLines: readonly SectionBodyLine[],
): ParsedChapterBlock {
  const title = parseChapterTitle(heading);
  const isDraft =
    title.kind === "draft" || (title.kind === "malformed" && title.isDraft);
  const provenance =
    entry === null ? null : parseChapterProvenance(entry.fields, isDraft);
  let cursor = nextContentLineIndex(bodyLines, 0);
  const firstEntry = bodyLines[cursor];
  const hasSummaryLine =
    firstEntry !== undefined && !isNonSummaryLine(firstEntry.text);
  const summaryLine = hasSummaryLine
    ? parseSummaryLine(firstEntry.text, {
        isDraft,
        allowOutOfOrderCounted:
          provenance !== null && provenance.counted !== null,
        allowSingleMiddlePart: provenance !== null,
      })
    : null;
  if (hasSummaryLine) cursor += 1;

  const isRevised =
    !isDraft &&
    (provenance?.revision.kind === "revised" ||
      (summaryLine?.ok === true && summaryLine.revision.kind === "revised"));
  const revisionDetails = hasSummaryLine
    ? readRevisionReasonLine({ bodyLines, start: cursor, isDraft, isRevised })
    : {
        nextCursor: cursor,
        revisionReason: { kind: "absent" as const },
        items: [],
      };
  const draftDetails = readDraftChapterLines(
    bodyLines,
    revisionDetails.nextCursor,
    isDraft,
  );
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
    headingLine,
    title,
    isDraft,
    summaryLinePresent: hasSummaryLine,
    summaryLineRaw: hasSummaryLine ? firstEntry.text : null,
    summaryLineNumber: hasSummaryLine ? firstEntry.line : null,
    summaryLine,
    revisionReason: revisionDetails.revisionReason,
    hasSpacingFault:
      hasSummaryLine && remainingScan.items.length > 0 && blankCount !== 1,
    items: [
      ...revisionDetails.items,
      ...draftDetails.items,
      ...remainingScan.items,
    ],
  };
}

function parseFactTableSectionBlock(
  heading: string,
  headingLine: number,
  bodyLines: readonly SectionBodyLine[],
  entry: BlockEntry | null,
):
  | ParsedStandingFactsSectionBlock
  | ParsedPlansSectionBlock
  | ParsedSupersededFactsSectionBlock
  | null {
  if (heading === standingFactsHeading) {
    return {
      kind: "standing-facts",
      entry,
      blockEntry:
        entry === null
          ? null
          : parseStandingFactsBlockEntry({ raw: entry.fields }),
      heading,
      headingLine,
      table: parseStandingFactsBlock({ bodyLines }),
      items: [],
    };
  }
  if (heading === plansHeading) {
    return {
      kind: "plans",
      entry,
      blockEntry:
        entry === null ? null : parsePlansBlockEntry({ raw: entry.fields }),
      heading,
      headingLine,
      table: parsePlansBlock({ bodyLines }),
      items: [],
    };
  }
  if (heading === supersededFactsHeading) {
    return {
      kind: "superseded-facts",
      entry,
      blockEntry:
        entry === null
          ? null
          : parseSupersededFactsBlockEntry({ raw: entry.fields }),
      heading,
      headingLine,
      table: parseSupersededFactsBlock({ bodyLines }),
      items: [],
    };
  }
  return null;
}

export function parseBlockLines(
  rawLines: readonly SectionBodyLine[],
  entry: BlockEntry | null,
  sealVerified: boolean,
  options: { readonly briefHeading?: string } = {},
): ParsedRelationshipBlock | null {
  const firstEntry = rawLines[0];
  if (firstEntry === undefined) return null;
  const headingMatch = thirdLevelHeadingPattern.exec(firstEntry.text);
  if (headingMatch === null || headingMatch[1] === undefined) {
    return {
      kind: "loose",
      line: firstEntry.line,
      items: scanBodyItems(rawLines, "plain-lines").items,
    };
  }
  const heading = headingMatch[1].trim();
  const bodyLines = rawLines.slice(1);
  const activeBriefHeading =
    options.briefHeading ?? relationshipSectionWords.briefHeading;
  if (heading === activeBriefHeading) {
    const scanned = scanBodyItems(bodyLines, "brief");
    return {
      kind: "brief",
      entry,
      provenance: entry === null ? null : parseBriefProvenance(entry.fields),
      heading,
      headingLine: firstEntry.line,
      ...scanned,
    };
  }
  if (heading === comingUpHeading) {
    return parseComingUpBlock({
      heading,
      headingLine: firstEntry.line,
      bodyLines,
      entry,
    });
  }
  const factTableBlock = parseFactTableSectionBlock(
    heading,
    firstEntry.line,
    bodyLines,
    entry,
  );
  if (factTableBlock !== null) return factTableBlock;
  if (isVolumeHeading(heading)) {
    return parseVolumeBlock({
      heading,
      headingLine: firstEntry.line,
      bodyLines,
      entry,
      sealVerified,
    }).block;
  }
  if (isChapterHeading(heading)) {
    return parseChapterBlock(
      entry,
      sealVerified,
      heading,
      firstEntry.line,
      bodyLines,
    );
  }
  return {
    kind: "unknown",
    heading,
    headingLine: firstEntry.line,
    bodyLines,
    items: scanBodyItems(bodyLines, "plain-lines").items,
  };
}

function parseBlock(
  plain: PlainBlock | null,
  entry: BlockEntry | null,
  sealVerified: boolean,
  baseLine: number | null,
  briefHeading?: string,
): ParsedRelationshipBlock | null {
  if (plain === null) return null;
  const offset = baseLine === null ? 0 : baseLine - 1;
  const rawLines = sectionContentLines(plain).map((item) => ({
    text: item.text,
    line: item.line + offset,
  }));
  return parseBlockLines(
    rawLines,
    entry,
    sealVerified,
    briefHeading === undefined ? {} : { briefHeading },
  );
}

export function parseRelationshipSection(
  section: SectionRead,
  sectionHeading: string,
  options: {
    readonly sealOf?: (block: ObservedBlock) => string | null;
    readonly briefHeading?: string;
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
  const blocks = orderedBlocks.flatMap(
    ({ plain, entry, sealVerified, line }) => {
      const parsed = parseBlock(
        plain,
        entry,
        sealVerified,
        line,
        options.briefHeading,
      );
      return parsed === null ? [] : [parsed];
    },
  );
  return { carriesSection: headingHasContent || blocks.length > 0, blocks };
}
