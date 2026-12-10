import {
  nativeBlockHandle,
  normalizePlainBlock,
} from "../../../note-surface/rules.ts";
import type {
  BlockEntry,
  BlockKey,
  ObservedBlock,
  PlainBlock,
  SectionRead,
} from "../../../note-surface/rules.ts";
import type { RelationshipAuditFindingLocation } from "../../rules.ts";
import { relationshipSectionWords } from "../../section/body/rules.ts";
import { isChapterHeading } from "../../section/title/rules.ts";
import {
  type SplicedDraftBlock,
  approvedSectionFromSpliced,
  extractNoteGeneratedBlocks,
  isGeneratedBlockHeading,
} from "../generated/rules.ts";
import type {
  ParsedDraftBlock,
  ParsedDraftUnmarkedBlock,
} from "../parse/rules.ts";
import {
  changedLinesForOtherBlocks,
  type DraftChangedLine,
} from "./changed-lines/rules.ts";
import {
  firstHeadingOfPlain,
  isDraftTitle,
  readNoteSectionBlocks,
  type NoteApprovedChapter,
  type NoteDraftChapter,
  type NoteSectionBlocks,
  type OrderedNoteBlock,
} from "./note-blocks/rules.ts";

export type { DraftChangedLine };

export type DraftAuditSection = {
  readonly splicedSection: SectionRead;
  readonly stepOneSection: SectionRead;
  readonly earlierApproved: readonly NoteApprovedChapter[];
  readonly earlierMatchByNoteKey: ReadonlyMap<BlockKey, ParsedDraftBlock>;
  readonly draftEarlierKeysInOrder: readonly BlockKey[];
  readonly newChapters: readonly ParsedDraftBlock[];
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly otherBlockChanged: boolean;
  readonly changedLines: readonly DraftChangedLine[];
  readonly resolveLine: (location: RelationshipAuditFindingLocation) => number;
};

function isDraftChapterBlock(block: ParsedDraftBlock): boolean {
  return (
    block.chapterTitle !== null &&
    (block.chapterTitle.kind === "draft" ||
      (block.chapterTitle.kind === "malformed" && block.chapterTitle.isDraft))
  );
}

function findMatchingNoteChapter(
  draftBlock: ParsedDraftBlock,
  noteChapters: readonly NoteApprovedChapter[],
  matchedNoteKeys: ReadonlySet<BlockKey>,
  draftBlockKeys: ReadonlySet<BlockKey>,
): NoteApprovedChapter | null {
  const exact = noteChapters.find(
    (c) => !matchedNoteKeys.has(c.blockKey) && c.blockKey === draftBlock.key,
  );
  if (exact !== undefined) return exact;
  const draftKey = draftBlock.chapterTitle?.key ?? null;
  if (draftKey === null) return null;
  return (
    noteChapters.find(
      (c) =>
        !matchedNoteKeys.has(c.blockKey) &&
        !draftBlockKeys.has(c.blockKey) &&
        c.chapterKey === draftKey,
    ) ?? null
  );
}

function pushSyntheticBlock(
  draftBlock: ParsedDraftBlock,
  fallbackEntry: BlockEntry | null,
  acc: SpliceAccumulator,
): void {
  const block: ObservedBlock = {
    key: draftBlock.key,
    plain: draftBlock.plain,
    sealedText: draftBlock.plain,
    appearance: { kind: "plain" },
    handle: nativeBlockHandle(),
    adapterKey: null,
  };
  acc.splicedBlocks.push(block);
  const entry: BlockEntry | null =
    draftBlock.provenanceRaw !== null
      ? {
          seal: acc.sealForText(draftBlock.plain),
          fields: draftBlock.provenanceRaw,
          writtenAt: "",
          route: "chapter plan",
          version: 1,
        }
      : fallbackEntry;
  if (entry !== null) {
    acc.splicedEntries.set(block.key, entry);
  }
}

function spliceHeadings(
  existingHeadings: SectionRead["note"]["context"]["headings"],
  sectionHeading: string,
  hasContent: boolean,
): SectionRead["note"]["context"]["headings"] {
  const lower = sectionHeading.toLowerCase();
  let found = false;
  const updated = existingHeadings.map((heading) => {
    if (heading.name.toLowerCase() !== lower) return heading;
    found = true;
    return { ...heading, hasContent };
  });
  return found ? updated : [...updated, { name: sectionHeading, hasContent }];
}

function lineResolverFor(
  blocksByHeading: ReadonlyMap<string, ParsedDraftBlock>,
  sectionHeadingLine: number,
): (location: RelationshipAuditFindingLocation) => number {
  return (location) => {
    if (location.blockHeading === undefined) {
      return location.line ?? sectionHeadingLine;
    }
    const block = blocksByHeading.get(location.blockHeading);
    if (block === undefined) return sectionHeadingLine;
    if (location.isProvenance === true) {
      return block.provenanceLine ?? block.headingLine;
    }
    if (location.isSummaryLine === true) {
      return block.summaryLineNumber ?? block.headingLine;
    }
    if (location.claimPosition !== undefined) {
      return block.claimLines[location.claimPosition - 1] ?? block.headingLine;
    }
    if (location.itemIndex !== undefined) {
      return block.itemLines[location.itemIndex] ?? block.headingLine;
    }
    if (location.line !== undefined) {
      return location.line;
    }
    return block.headingLine;
  };
}

type SpliceAccumulator = {
  readonly section: SectionRead;
  readonly due: boolean;
  readonly briefHeading: string;
  readonly noteState: NoteSectionBlocks;
  readonly draftBlockKeys: ReadonlySet<BlockKey>;
  readonly matchedNoteKeys: Set<BlockKey>;
  readonly earlierMatchByNoteKey: Map<BlockKey, ParsedDraftBlock>;
  readonly draftEarlierKeysInOrder: BlockKey[];
  readonly newChapters: ParsedDraftBlock[];
  readonly draftOtherBlocks: ParsedDraftBlock[];
  readonly splicedBlocks: ObservedBlock[];
  readonly splicedEntries: Map<BlockKey, BlockEntry>;
  readonly blocksByHeading: Map<string, ParsedDraftBlock>;
  readonly sealForText: (sealedText: string) => string;
  otherBlockChanged: boolean;
};

function isUnchangedProvenance(
  provenanceRaw: string | null,
  entry: BlockEntry | null,
): boolean {
  return provenanceRaw === null || provenanceRaw === entry?.fields;
}

function spliceMatchedEarlierChapter(
  draftBlock: ParsedDraftBlock,
  matched: NoteApprovedChapter,
  acc: SpliceAccumulator,
): void {
  acc.matchedNoteKeys.add(matched.blockKey);
  acc.earlierMatchByNoteKey.set(matched.blockKey, draftBlock);
  acc.draftEarlierKeysInOrder.push(matched.blockKey);
  if (
    draftBlock.plain === matched.plain &&
    isUnchangedProvenance(draftBlock.provenanceRaw, matched.entry) &&
    matched.observedBlock !== null
  ) {
    acc.splicedBlocks.push(matched.observedBlock);
    if (matched.entry !== null)
      acc.splicedEntries.set(matched.blockKey, matched.entry);
    return;
  }
  pushSyntheticBlock(draftBlock, matched.entry, acc);
}

function tryKeepUnchangedOtherBlock(
  draftBlock: ParsedDraftBlock,
  acc: SpliceAccumulator,
): BlockEntry | null | "kept" {
  const existingNoteBlock = acc.section.note.blocks.find(
    (block) => block.key === draftBlock.key,
  );
  const existingNoteEntry =
    existingNoteBlock === undefined
      ? null
      : (acc.section.entries.get(existingNoteBlock.key) ?? null);
  if (
    existingNoteBlock !== undefined &&
    existingNoteBlock.plain !== null &&
    normalizePlainBlock(existingNoteBlock.plain) === draftBlock.plain &&
    isUnchangedProvenance(draftBlock.provenanceRaw, existingNoteEntry)
  ) {
    acc.splicedBlocks.push(existingNoteBlock);
    if (existingNoteEntry !== null) {
      acc.splicedEntries.set(existingNoteBlock.key, existingNoteEntry);
    }
    return "kept";
  }
  return existingNoteEntry;
}

function spliceOtherDraftBlock(
  draftBlock: ParsedDraftBlock,
  acc: SpliceAccumulator,
): void {
  const existingEntry = tryKeepUnchangedOtherBlock(draftBlock, acc);
  if (existingEntry === "kept") return;
  acc.otherBlockChanged = true;
  pushSyntheticBlock(draftBlock, existingEntry, acc);
}

function spliceOneDraftBlock(
  draftBlock: ParsedDraftBlock,
  acc: SpliceAccumulator,
): void {
  acc.blocksByHeading.set(draftBlock.heading, draftBlock);
  if (isGeneratedBlockHeading(draftBlock.heading, acc.briefHeading)) {
    return;
  }
  if (draftBlock.isChapter && !isDraftChapterBlock(draftBlock)) {
    const matched = findMatchingNoteChapter(
      draftBlock,
      acc.noteState.approvedChapters,
      acc.matchedNoteKeys,
      acc.draftBlockKeys,
    );
    if (matched !== null) {
      spliceMatchedEarlierChapter(draftBlock, matched, acc);
      return;
    }
    acc.newChapters.push(draftBlock);
    if (acc.due) {
      pushSyntheticBlock(draftBlock, null, acc);
    }
    return;
  }
  if (!draftBlock.isChapter) {
    acc.draftOtherBlocks.push(draftBlock);
  }
  spliceOtherDraftBlock(draftBlock, acc);
}

export function orderKeptDraftChapters<T>(
  items: readonly T[],
  keptDrafts: readonly T[],
  plainOf: (item: T) => PlainBlock | null,
): readonly T[] {
  if (keptDrafts.length === 0) return items;
  const firstApprovedIndex = items.findIndex((item) => {
    const plain = plainOf(item);
    const heading =
      plain === null ? null : firstHeadingOfPlain(normalizePlainBlock(plain));
    return (
      heading !== null &&
      isChapterHeading(heading) &&
      !isDraftTitle(heading).isDraft
    );
  });
  const at = firstApprovedIndex === -1 ? items.length : firstApprovedIndex;
  return [...items.slice(0, at), ...keptDrafts, ...items.slice(at)];
}

function insertKeptDraftChapters(
  splicedBlocks: readonly ObservedBlock[],
  splicedEntries: Map<BlockKey, BlockEntry>,
  noteDraftChapters: readonly NoteDraftChapter[],
  replacedDraftKey: string | null,
): readonly ObservedBlock[] {
  const splicedBlockKeys = new Set(splicedBlocks.map((block) => block.key));
  const keptObserved = noteDraftChapters
    .filter(
      (d) =>
        (replacedDraftKey === null || d.chapterKey !== replacedDraftKey) &&
        !splicedBlockKeys.has(d.observedBlock.key),
    )
    .map((d) => {
      if (d.entry !== null) splicedEntries.set(d.observedBlock.key, d.entry);
      return d.observedBlock;
    });
  return orderKeptDraftChapters(
    splicedBlocks,
    keptObserved,
    (block) => block.plain,
  );
}

function orderSplicedBlocks(
  blocks: readonly ObservedBlock[],
  unmarkedBlocks: readonly ParsedDraftUnmarkedBlock[],
  sectionHeadingLine: number,
): readonly ObservedBlock[] {
  const firstOrderLine =
    Math.max(sectionHeadingLine, ...unmarkedBlocks.map((b) => b.line)) + 1;
  return blocks.map((block, index) => ({
    ...block,
    line: firstOrderLine + index,
  }));
}

function noteBlocksInOrder(section: SectionRead): readonly OrderedNoteBlock[] {
  const markedCount = section.note.blocks.length;
  return [
    ...section.note.blocks.map(
      (block, order): OrderedNoteBlock => ({
        kind: "marked",
        block,
        line: block.line ?? null,
        order,
      }),
    ),
    ...(section.note.unmarkedBlocks ?? []).map(
      (block, index): OrderedNoteBlock => ({
        kind: "unmarked",
        plain: block.plain,
        line: block.line,
        order: markedCount + index,
      }),
    ),
  ].toSorted((left, right) =>
    left.line !== null && right.line !== null && left.line !== right.line
      ? left.line - right.line
      : left.order - right.order,
  );
}

export function draftAuditSection(input: {
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly sectionHeadingLine: number;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly unmarkedBlocks: readonly ParsedDraftUnmarkedBlock[];
  readonly due: boolean;
  readonly briefHeading?: string;
  readonly sealForText: (sealedText: string) => string;
}): DraftAuditSection {
  const briefHeading =
    input.briefHeading ?? relationshipSectionWords.briefHeading;
  const acc: SpliceAccumulator = {
    section: input.section,
    due: input.due,
    briefHeading,
    noteState: readNoteSectionBlocks(
      noteBlocksInOrder(input.section),
      input.section.entries,
      briefHeading,
    ),
    draftBlockKeys: new Set(input.draftBlocks.map((block) => block.key)),
    matchedNoteKeys: new Set<BlockKey>(),
    earlierMatchByNoteKey: new Map<BlockKey, ParsedDraftBlock>(),
    draftEarlierKeysInOrder: [],
    newChapters: [],
    draftOtherBlocks: [],
    splicedBlocks: [],
    splicedEntries: new Map<BlockKey, BlockEntry>(),
    blocksByHeading: new Map<string, ParsedDraftBlock>(),
    sealForText: input.sealForText,
    otherBlockChanged: false,
  };

  for (const draftBlock of input.draftBlocks) {
    spliceOneDraftBlock(draftBlock, acc);
  }

  const singleNewChapter =
    acc.newChapters.length === 1 ? (acc.newChapters[0] ?? null) : null;
  const replacedDraftKey = input.due
    ? (singleNewChapter?.chapterTitle?.key ?? null)
    : null;
  const noteGeneratedBlocks = extractNoteGeneratedBlocks(
    input.section,
    briefHeading,
  );
  for (const generated of noteGeneratedBlocks) {
    if (generated.entry !== null) {
      acc.splicedEntries.set(generated.block.key, generated.entry);
    }
  }
  const approvedSplicedBlocks = insertKeptDraftChapters(
    acc.splicedBlocks,
    acc.splicedEntries,
    acc.noteState.draftChapters,
    replacedDraftKey,
  );
  const splicedBeforeOrder: readonly SplicedDraftBlock[] = [
    ...noteGeneratedBlocks.map(
      (generated): SplicedDraftBlock => ({
        kind: "generated",
        block: generated.block,
      }),
    ),
    ...approvedSplicedBlocks.map(
      (block): SplicedDraftBlock => ({
        kind: "approved",
        block,
      }),
    ),
  ];
  const finalBlocks = orderSplicedBlocks(
    splicedBeforeOrder.map((entry) => entry.block),
    input.unmarkedBlocks,
    input.sectionHeadingLine,
  );
  const finalSplicedBlocks: readonly SplicedDraftBlock[] =
    splicedBeforeOrder.map((entry, index) => ({
      kind: entry.kind,
      block: finalBlocks[index] ?? entry.block,
    }));

  const removedLeftNote = acc.noteState.approvedChapters.flatMap((chapter) =>
    !acc.matchedNoteKeys.has(chapter.blockKey) && chapter.entry !== null
      ? [{ key: chapter.blockKey, entry: chapter.entry }]
      : [],
  );

  const splicedSection: SectionRead = {
    note: {
      ...input.section.note,
      context: {
        ...input.section.note.context,
        headings: spliceHeadings(
          input.section.note.context.headings,
          input.sectionHeading,
          finalBlocks.length > 0 || input.unmarkedBlocks.length > 0,
        ),
      },
      blocks: finalBlocks,
      findings: [],
      unmarkedBlocks: input.unmarkedBlocks,
    },
    entries: acc.splicedEntries,
    leftNote: [...input.section.leftNote, ...removedLeftNote],
    pending: null,
  };
  const stepOneSection = approvedSectionFromSpliced(
    finalSplicedBlocks,
    splicedSection,
  );

  return {
    splicedSection,
    stepOneSection,
    earlierApproved: acc.noteState.approvedChapters,
    earlierMatchByNoteKey: acc.earlierMatchByNoteKey,
    draftEarlierKeysInOrder: acc.draftEarlierKeysInOrder,
    newChapters: acc.newChapters,
    singleNewChapter,
    otherBlockChanged: acc.otherBlockChanged,
    changedLines: changedLinesForOtherBlocks(
      acc.noteState.otherBlocks,
      acc.draftOtherBlocks,
    ),
    resolveLine: lineResolverFor(acc.blocksByHeading, input.sectionHeadingLine),
  };
}
