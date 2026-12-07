import {
  blockKeyFromHeading,
  nativeBlockHandle,
  normalizePlainBlock,
  thirdLevelHeadingPattern,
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
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import {
  isChapterHeading,
  parseChapterTitle,
} from "../../section/title/rules.ts";
import type {
  ParsedDraftBlock,
  ParsedDraftUnmarkedBlock,
} from "../parse/rules.ts";

type NoteApprovedChapter = {
  readonly blockKey: BlockKey;
  readonly chapterKey: string | null;
  readonly plain: PlainBlock;
  readonly entry: BlockEntry | null;
  readonly observedBlock: ObservedBlock | null;
};

type NoteDraftChapter = {
  readonly chapterKey: string | null;
  readonly observedBlock: ObservedBlock;
  readonly entry: BlockEntry | null;
};

type NoteBriefBlock = {
  readonly plain: PlainBlock;
  readonly observedBlock: ObservedBlock;
  readonly entry: BlockEntry | null;
};

type NoteSectionClassification = {
  readonly approvedChapters: NoteApprovedChapter[];
  readonly draftChapters: NoteDraftChapter[];
  brief: NoteBriefBlock | null;
};

export type DraftAuditSection = {
  readonly splicedSection: SectionRead;
  readonly earlierApproved: readonly NoteApprovedChapter[];
  readonly earlierMatchByNoteKey: ReadonlyMap<BlockKey, ParsedDraftBlock>;
  readonly draftEarlierKeysInOrder: readonly BlockKey[];
  readonly newChapters: readonly ParsedDraftBlock[];
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly noteBriefPlain: PlainBlock | null;
  readonly otherBlockChanged: boolean;
  readonly resolveLine: (location: RelationshipAuditFindingLocation) => number;
};

function firstHeadingOfPlain(plain: PlainBlock): string | null {
  return (
    thirdLevelHeadingPattern.exec(plain.split("\n")[0] ?? "")?.[1]?.trim() ??
    null
  );
}

function isDraftTitle(heading: string) {
  const title = parseChapterTitle(heading);
  return {
    isDraft:
      title.kind === "draft" || (title.kind === "malformed" && title.isDraft),
    key: title.key,
  };
}

type OrderedNoteBlock =
  | {
      readonly kind: "marked";
      readonly block: ObservedBlock;
      readonly line: number | null;
      readonly order: number;
    }
  | {
      readonly kind: "unmarked";
      readonly plain: PlainBlock;
      readonly line: number;
      readonly order: number;
    };

function classifyNoteItem(
  plainRaw: PlainBlock | null,
  observedBlock: ObservedBlock | null,
  entry: BlockEntry | null,
  state: NoteSectionClassification,
): void {
  if (plainRaw === null) return;
  const plain = normalizePlainBlock(plainRaw);
  const heading = firstHeadingOfPlain(plain);
  if (heading === null) return;
  if (
    observedBlock !== null &&
    heading === relationshipSectionWords.briefHeading
  ) {
    state.brief = { plain, observedBlock, entry };
    return;
  }
  if (!isChapterHeading(heading)) return;
  const { isDraft, key } = isDraftTitle(heading);
  if (isDraft) {
    if (observedBlock !== null) {
      state.draftChapters.push({ chapterKey: key, observedBlock, entry });
    }
    return;
  }
  if (entry === null || parseChapterProvenance(entry.fields, false).approved) {
    state.approvedChapters.push({
      blockKey: observedBlock?.key ?? blockKeyFromHeading(heading),
      chapterKey: key,
      plain,
      entry,
      observedBlock,
    });
  }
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

function classifyNoteBlocks(section: SectionRead): NoteSectionClassification {
  const state: NoteSectionClassification = {
    approvedChapters: [],
    draftChapters: [],
    brief: null,
  };
  for (const item of noteBlocksInOrder(section)) {
    switch (item.kind) {
      case "marked":
        classifyNoteItem(
          item.block.plain,
          item.block,
          section.entries.get(item.block.key) ?? null,
          state,
        );
        break;
      case "unmarked":
        classifyNoteItem(item.plain, null, null, state);
        break;
      default: {
        const unhandled: never = item;
        return unhandled;
      }
    }
  }
  return state;
}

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
    return block.headingLine;
  };
}

type SpliceAccumulator = {
  readonly noteState: NoteSectionClassification;
  readonly draftBlockKeys: ReadonlySet<BlockKey>;
  readonly matchedNoteKeys: Set<BlockKey>;
  readonly earlierMatchByNoteKey: Map<BlockKey, ParsedDraftBlock>;
  readonly draftEarlierKeysInOrder: BlockKey[];
  readonly newChapters: ParsedDraftBlock[];
  readonly splicedBlocks: ObservedBlock[];
  readonly splicedEntries: Map<BlockKey, BlockEntry>;
  readonly blocksByHeading: Map<string, ParsedDraftBlock>;
  readonly sealForText: (sealedText: string) => string;
  briefKeptUnchanged: boolean;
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

function spliceOneDraftBlock(
  draftBlock: ParsedDraftBlock,
  acc: SpliceAccumulator,
): void {
  acc.blocksByHeading.set(draftBlock.heading, draftBlock);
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
    pushSyntheticBlock(draftBlock, null, acc);
    return;
  }
  const brief = acc.noteState.brief;
  if (
    draftBlock.heading === relationshipSectionWords.briefHeading &&
    brief !== null &&
    !acc.briefKeptUnchanged &&
    draftBlock.plain === brief.plain &&
    isUnchangedProvenance(draftBlock.provenanceRaw, brief.entry)
  ) {
    acc.briefKeptUnchanged = true;
    acc.splicedBlocks.push(brief.observedBlock);
    if (brief.entry !== null)
      acc.splicedEntries.set(brief.observedBlock.key, brief.entry);
    return;
  }
  acc.otherBlockChanged = true;
  pushSyntheticBlock(draftBlock, null, acc);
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
  draftBlocks: readonly ParsedDraftBlock[],
  replacedDraftKey: string | null,
): readonly ObservedBlock[] {
  const draftBlockKeys = new Set(draftBlocks.map((block) => block.key));
  const keptObserved = noteDraftChapters
    .filter(
      (d) =>
        d.chapterKey !== replacedDraftKey &&
        !draftBlockKeys.has(d.observedBlock.key),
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

export function draftAuditSection(input: {
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly sectionHeadingLine: number;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly unmarkedBlocks: readonly ParsedDraftUnmarkedBlock[];
  readonly sealForText: (sealedText: string) => string;
}): DraftAuditSection {
  const acc: SpliceAccumulator = {
    noteState: classifyNoteBlocks(input.section),
    draftBlockKeys: new Set(input.draftBlocks.map((block) => block.key)),
    matchedNoteKeys: new Set<BlockKey>(),
    earlierMatchByNoteKey: new Map<BlockKey, ParsedDraftBlock>(),
    draftEarlierKeysInOrder: [],
    newChapters: [],
    splicedBlocks: [],
    splicedEntries: new Map<BlockKey, BlockEntry>(),
    blocksByHeading: new Map<string, ParsedDraftBlock>(),
    sealForText: input.sealForText,
    briefKeptUnchanged: false,
    otherBlockChanged: false,
  };

  for (const draftBlock of input.draftBlocks) {
    spliceOneDraftBlock(draftBlock, acc);
  }

  const singleNewChapter =
    acc.newChapters.length === 1 ? (acc.newChapters[0] ?? null) : null;
  const finalBlocks = orderSplicedBlocks(
    insertKeptDraftChapters(
      acc.splicedBlocks,
      acc.splicedEntries,
      acc.noteState.draftChapters,
      input.draftBlocks,
      singleNewChapter?.chapterTitle?.key ?? null,
    ),
    input.unmarkedBlocks,
    input.sectionHeadingLine,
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
    leftNote: input.section.leftNote,
    pending: null,
  };

  return {
    splicedSection,
    earlierApproved: acc.noteState.approvedChapters,
    earlierMatchByNoteKey: acc.earlierMatchByNoteKey,
    draftEarlierKeysInOrder: acc.draftEarlierKeysInOrder,
    newChapters: acc.newChapters,
    singleNewChapter,
    noteBriefPlain: acc.noteState.brief?.plain ?? null,
    otherBlockChanged:
      acc.otherBlockChanged ||
      (acc.noteState.brief !== null && !acc.briefKeptUnchanged),
    resolveLine: lineResolverFor(acc.blocksByHeading, input.sectionHeadingLine),
  };
}
