import type { SectionRead } from "../../note-surface/rules.ts";
import { noteLinkReferenceFindings } from "../link-guard/rules.ts";
import { relationshipSectionWords } from "../section/body/rules.ts";
import type { BlockBodyItem } from "../section/body/rules.ts";
import { relationshipSectionLimits } from "../section/rules.ts";
import type {
  ParsedBriefBlock,
  ParsedChapterBlock,
  ParsedPlansSectionBlock,
  ParsedRelationshipBlock,
  ParsedRelationshipSection,
  ParsedStandingFactsSectionBlock,
  ParsedSupersededFactsSectionBlock,
} from "../section/rules.ts";
import type { ParsedVolumeBlock } from "../volume/rules.ts";
import {
  volumeOrderFindings,
  volumeShapeFindings,
} from "../volume/shape/rules.ts";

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
    ...noteLinkReferenceFindings(block.items),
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
      detail: `"${block.heading}" holds ${String(block.contentLineCount)} lines; the limit is ${String(relationshipSectionLimits.briefLines)}.`,
    });
  }
  return findings;
}

type OrderedChapterEntry = {
  readonly key: string;
  readonly firstLocalDate: string | null;
  readonly lastLocalDate: string | null;
};

function orderedChapterEntryOf(
  block: ParsedChapterBlock,
): OrderedChapterEntry | null {
  if (block.title.key === null) return null;
  const provenanceWindow = block.provenance?.window ?? null;
  if (provenanceWindow !== null) {
    return {
      key: block.title.key,
      firstLocalDate: provenanceWindow.firstLocalDate,
      lastLocalDate: provenanceWindow.lastLocalDate,
    };
  }
  if (block.summaryLine !== null && block.summaryLine.ok) {
    return {
      key: block.title.key,
      firstLocalDate: block.summaryLine.firstLocalDate,
      lastLocalDate: block.summaryLine.lastLocalDate,
    };
  }
  return { key: block.title.key, firstLocalDate: null, lastLocalDate: null };
}

function isStrictlyEarlierChapter(
  earlier: OrderedChapterEntry,
  later: OrderedChapterEntry,
): boolean {
  if (earlier.key > later.key) return false;
  if (earlier.lastLocalDate !== null && later.firstLocalDate !== null) {
    return earlier.lastLocalDate < later.firstLocalDate;
  }
  return earlier.key < later.key;
}

function descendingKeyFindings(
  entries: readonly OrderedChapterEntry[],
  detail: string,
): ShapeFinding[] {
  const findings: ShapeFinding[] = [];
  for (let index = 1; index < entries.length; index += 1) {
    const current = entries[index];
    const previous = entries[index - 1];
    if (
      current !== undefined &&
      previous !== undefined &&
      !isStrictlyEarlierChapter(current, previous)
    ) {
      findings.push({ kind: "shape-chapter-order", detail });
    }
  }
  return findings;
}

function draftKeyOrderFindings(
  draftEntries: readonly OrderedChapterEntry[],
  approvedEntries: readonly OrderedChapterEntry[],
): ShapeFinding[] {
  const latestApproved = approvedEntries.reduce<OrderedChapterEntry | null>(
    (best, entry) =>
      best === null || isStrictlyEarlierChapter(best, entry) ? entry : best,
    null,
  );
  if (latestApproved === null) return [];
  return draftEntries
    .filter(
      (draftEntry) => !isStrictlyEarlierChapter(latestApproved, draftEntry),
    )
    .map((draftEntry) => ({
      kind: "shape-chapter-order",
      detail: `Draft chapter "${draftEntry.key}" must come after approved chapter "${latestApproved.key}" by key and non-overlapping window. Repair: start the draft chapter after approved chapter "${latestApproved.key}" ends.`,
    }));
}

type KnownOrderedBlock =
  | ParsedBriefBlock
  | ParsedStandingFactsSectionBlock
  | ParsedPlansSectionBlock
  | ParsedSupersededFactsSectionBlock
  | ParsedChapterBlock
  | ParsedVolumeBlock;

function blockRankOf(block: KnownOrderedBlock): number {
  switch (block.kind) {
    case "brief":
      return 0;
    case "standing-facts":
      return 1;
    case "plans":
      return 2;
    case "chapter":
      return block.isDraft ? 3 : 4;
    case "volume":
      return 5;
    case "superseded-facts":
      return 6;
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}

type FactTableBlockKind = "standing-facts" | "plans" | "superseded-facts";

function factTableOrderDetail(
  tableKind: FactTableBlockKind,
  briefHeading: string,
): string {
  const details: Readonly<Record<FactTableBlockKind, string>> = {
    "standing-facts": `Standing facts must appear once after "${briefHeading}" and before "Plans" and chapters. Repair: place "Standing facts" after "${briefHeading}" and before "Plans" and any chapter.`,
    plans: `Plans must appear once after "Standing facts" (and "${briefHeading}") and before chapters. Repair: place "Plans" after "Standing facts" and before any chapter.`,
    "superseded-facts":
      'Superseded facts must appear once at the end of the relationship section after all chapters. Repair: place "Superseded facts" after all chapters.',
  };
  return details[tableKind];
}

function factTableKindOf(
  kind: KnownOrderedBlock["kind"],
): FactTableBlockKind | null {
  if (
    kind === "standing-facts" ||
    kind === "plans" ||
    kind === "superseded-facts"
  ) {
    return kind;
  }
  return null;
}

function orderFindingForBlock(
  block: KnownOrderedBlock,
  rank: number,
  state: {
    readonly maxRank: number;
    readonly seenBrief: boolean;
    readonly seenFactTables: ReadonlySet<FactTableBlockKind>;
    readonly briefHeading: string;
  },
): ShapeFinding | null {
  const tableKind = factTableKindOf(block.kind);
  if (tableKind !== null) {
    if (rank < state.maxRank || state.seenFactTables.has(tableKind)) {
      return {
        kind: "fact-table-order",
        detail: factTableOrderDetail(tableKind, state.briefHeading),
      };
    }
    return null;
  }
  if (
    block.kind === "brief" &&
    !state.seenBrief &&
    state.seenFactTables.size > 0
  ) {
    return {
      kind: "fact-table-order",
      detail: `Fact tables must appear after "${state.briefHeading}". Repair: move fact tables below "${state.briefHeading}".`,
    };
  }
  if (
    (block.kind === "chapter" || block.kind === "volume") &&
    state.seenFactTables.has("superseded-facts")
  ) {
    return {
      kind: "fact-table-order",
      detail:
        'Superseded facts must appear after all chapters and volumes. Repair: move "Superseded facts" below the last chapter or volume.',
    };
  }
  if (rank < state.maxRank || (block.kind === "brief" && state.seenBrief)) {
    return {
      kind: "shape-block-order",
      detail: `Relationship blocks must appear in order: "${state.briefHeading}", "Standing facts", "Plans", draft chapters, approved chapters, volumes, then "Superseded facts".`,
    };
  }
  return null;
}

function collectChapterOrderEntry(
  block: KnownOrderedBlock,
  draftEntries: OrderedChapterEntry[],
  approvedEntries: OrderedChapterEntry[],
): void {
  if (block.kind !== "chapter") return;
  const entry = orderedChapterEntryOf(block);
  if (entry === null) return;
  (block.isDraft ? draftEntries : approvedEntries).push(entry);
}

function knownBlockOrderFindings(
  blocks: readonly KnownOrderedBlock[],
  briefHeading: string,
): ShapeFinding[] {
  const findings: ShapeFinding[] = [];
  let maxRank = -1;
  let seenBrief = false;
  const seenFactTables = new Set<FactTableBlockKind>();
  const draftEntries: OrderedChapterEntry[] = [];
  const approvedEntries: OrderedChapterEntry[] = [];
  const volumeBlocks: ParsedVolumeBlock[] = [];

  for (const block of blocks) {
    const rank = blockRankOf(block);
    const finding = orderFindingForBlock(block, rank, {
      maxRank,
      seenBrief,
      seenFactTables,
      briefHeading,
    });
    if (finding !== null) findings.push(finding);
    if (block.kind === "brief") seenBrief = true;
    const tableKind = factTableKindOf(block.kind);
    if (tableKind !== null) seenFactTables.add(tableKind);
    collectChapterOrderEntry(block, draftEntries, approvedEntries);
    if (block.kind === "volume") volumeBlocks.push(block);
    maxRank = Math.max(maxRank, rank);
  }

  return [
    ...findings,
    ...descendingKeyFindings(
      draftEntries,
      "Draft chapters must appear in strictly descending key and non-overlapping window order. Repair: order draft chapters newest first with non-overlapping windows.",
    ),
    ...descendingKeyFindings(
      approvedEntries,
      "Approved chapters must appear in strictly descending key and non-overlapping window order. Repair: order approved chapters newest first with non-overlapping windows.",
    ),
    ...draftKeyOrderFindings(draftEntries, approvedEntries),
    ...volumeOrderFindings(volumeBlocks),
  ];
}

export function blockOrderFindings(
  parsed: ParsedRelationshipSection,
  composedSectionTitles?: ReadonlySet<string>,
  briefHeading: string = relationshipSectionWords.briefHeading,
): ShapeFinding[] {
  const unknownFindings: ShapeFinding[] = parsed.blocks.flatMap((block) =>
    block.kind === "unknown" &&
    !(composedSectionTitles?.has(block.heading) ?? false)
      ? [
          {
            kind: "shape-unknown-heading",
            detail: `Third-level heading "${block.heading}" is not a known relationship block.`,
          },
        ]
      : [],
  );
  const knownBlocks = parsed.blocks.flatMap((block) =>
    block.kind === "brief" ||
    block.kind === "standing-facts" ||
    block.kind === "plans" ||
    block.kind === "superseded-facts" ||
    block.kind === "chapter" ||
    block.kind === "volume"
      ? [block]
      : [],
  );
  return [
    ...unknownFindings,
    ...knownBlockOrderFindings(knownBlocks, briefHeading),
  ];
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
    case "standing-facts":
    case "plans":
    case "superseded-facts":
      return [];
    case "chapter":
      return chapterShapeFindings(block);
    case "volume":
      return volumeShapeFindings({ block, itemShapeFindings });
    case "unknown":
    case "loose":
      return [
        ...noteLinkReferenceFindings(block.items),
        ...block.items.flatMap((item, index) => itemShapeFindings(item, index)),
      ];
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}
