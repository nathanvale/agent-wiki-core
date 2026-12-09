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
  readonly observedBlock: ObservedBlock | null;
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

export type OrderedNoteBlock =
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

function recordNoteBlock(input: {
  readonly plainRaw: PlainBlock | null;
  readonly observedBlock: ObservedBlock | null;
  readonly entry: BlockEntry | null;
  readonly briefHeading: string;
  readonly state: NoteSectionBlocks;
}): void {
  const { plainRaw, observedBlock, entry, briefHeading, state } = input;
  if (plainRaw === null) return;
  const plain = normalizePlainBlock(plainRaw);
  const heading = firstHeadingOfPlain(plain);
  if (heading === null) return;
  if (heading === briefHeading) {
    state.brief = { plain, observedBlock, entry };
    state.otherBlocks.set(
      observedBlock?.key ?? blockKeyFromHeading(heading),
      plain,
    );
    return;
  }
  if (!isChapterHeading(heading)) {
    state.otherBlocks.set(
      observedBlock?.key ?? blockKeyFromHeading(heading),
      plain,
    );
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

export function readNoteSectionBlocks(
  orderedItems: readonly OrderedNoteBlock[],
  entries: SectionRead["entries"],
  briefHeading: string = relationshipSectionWords.briefHeading,
): NoteSectionBlocks {
  const state: NoteSectionBlocks = {
    approvedChapters: [],
    draftChapters: [],
    otherBlocks: new Map<BlockKey, PlainBlock>(),
    brief: null,
  };
  for (const item of orderedItems) {
    switch (item.kind) {
      case "marked":
        recordNoteBlock({
          plainRaw: item.block.plain,
          observedBlock: item.block,
          entry: entries.get(item.block.key) ?? null,
          briefHeading,
          state,
        });
        break;
      case "unmarked":
        recordNoteBlock({
          plainRaw: item.plain,
          observedBlock: null,
          entry: null,
          briefHeading,
          state,
        });
        break;
      default: {
        const unhandled: never = item;
        return unhandled;
      }
    }
  }
  return state;
}
