import {
  blockKeyFromHeading,
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../../../note-surface/rules.ts";
import type {
  BlockEntry,
  BlockKey,
  ObservedBlock,
  PlainBlock,
  SectionRead,
} from "../../../../note-surface/rules.ts";
import { relationshipSectionWords } from "../../../section/body/rules.ts";
import { parseChapterProvenance } from "../../../section/provenance/rules.ts";
import {
  isChapterHeading,
  parseChapterTitle,
} from "../../../section/title/rules.ts";

export type NoteApprovedChapter = {
  readonly blockKey: BlockKey;
  readonly chapterKey: string | null;
  readonly plain: PlainBlock;
  readonly entry: BlockEntry | null;
  readonly observedBlock: ObservedBlock | null;
};

export type NoteDraftChapter = {
  readonly chapterKey: string | null;
  readonly observedBlock: ObservedBlock;
  readonly entry: BlockEntry | null;
};

type NoteBriefBlock = {
  readonly plain: PlainBlock;
  readonly observedBlock: ObservedBlock;
  readonly entry: BlockEntry | null;
};

export type NoteSectionBlocks = {
  readonly approvedChapters: NoteApprovedChapter[];
  readonly draftChapters: NoteDraftChapter[];
  readonly otherBlocks: Map<BlockKey, PlainBlock>;
  brief: NoteBriefBlock | null;
};

export function firstHeadingOfPlain(plain: PlainBlock): string | null {
  return (
    thirdLevelHeadingPattern.exec(plain.split("\n")[0] ?? "")?.[1]?.trim() ??
    null
  );
}

export function isDraftTitle(heading: string) {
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

function recordNoteBlock(
  plainRaw: PlainBlock | null,
  observedBlock: ObservedBlock | null,
  entry: BlockEntry | null,
  state: NoteSectionBlocks,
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
    state.otherBlocks.set(observedBlock.key, plain);
    return;
  }
  if (!isChapterHeading(heading)) {
    if (observedBlock !== null) {
      state.otherBlocks.set(observedBlock.key, plain);
    }
    return;
  }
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

export function readNoteSectionBlocks(section: SectionRead): NoteSectionBlocks {
  const state: NoteSectionBlocks = {
    approvedChapters: [],
    draftChapters: [],
    otherBlocks: new Map<BlockKey, PlainBlock>(),
    brief: null,
  };
  for (const item of noteBlocksInOrder(section)) {
    switch (item.kind) {
      case "marked":
        recordNoteBlock(
          item.block.plain,
          item.block,
          section.entries.get(item.block.key) ?? null,
          state,
        );
        break;
      case "unmarked":
        recordNoteBlock(item.plain, null, null, state);
        break;
      default: {
        const unhandled: never = item;
        return unhandled;
      }
    }
  }
  return state;
}
