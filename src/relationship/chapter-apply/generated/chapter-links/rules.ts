import {
  type BlockKey,
  type ObservedBlock,
  type PlainBlock,
  type SectionRead,
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../../../note-surface/rules.ts";
import {
  type LocalDay,
  parseLocalDay,
} from "../../../../shared/local-day/rules.ts";
import type { ParsedDraftBlock } from "../../../draft-audit/parse/rules.ts";
import { parseChapterProvenance } from "../../../section/provenance/rules.ts";
import {
  isChapterHeading,
  parseChapterTitle,
} from "../../../section/title/rules.ts";

function headingOfPlainText(plain: PlainBlock): string | null {
  const firstLine = normalizePlainBlock(plain).split("\n")[0] ?? "";
  return thirdLevelHeadingPattern.exec(firstLine)?.[1]?.trim() ?? null;
}

type ChapterWindowEntry = {
  readonly key: string;
  readonly firstLocalDate: LocalDay;
  readonly lastLocalDate: LocalDay;
};

function windowEntryFor(
  chapterKey: string,
  provenanceRaw: string | null,
  isDraft: boolean,
): ChapterWindowEntry | null {
  if (provenanceRaw === null) return null;
  const window = parseChapterProvenance(provenanceRaw, isDraft).window;
  if (window === null) return null;
  const firstLocalDate = parseLocalDay(window.firstLocalDate);
  const lastLocalDate = parseLocalDay(window.lastLocalDate);
  if (firstLocalDate === null || lastLocalDate === null) return null;
  return { key: chapterKey, firstLocalDate, lastLocalDate };
}

function collectDraftChapters(
  draftBlocks: readonly ParsedDraftBlock[],
  section: SectionRead,
  existingChapterKeys: Set<string>,
  chapterWindows: ChapterWindowEntry[],
): Set<BlockKey> {
  const draftBlockKeys = new Set<BlockKey>();
  for (const block of draftBlocks) {
    draftBlockKeys.add(block.key);
    const chapterKey = block.isChapter
      ? (block.chapterTitle?.key ?? null)
      : null;
    if (chapterKey === null) continue;
    existingChapterKeys.add(chapterKey);
    const provenanceRaw =
      block.provenanceRaw ?? section.entries.get(block.key)?.fields ?? null;
    const entry = windowEntryFor(chapterKey, provenanceRaw, false);
    if (entry !== null) chapterWindows.push(entry);
  }
  return draftBlockKeys;
}

function keptDraftChapterKeyOf(block: ObservedBlock): string | null {
  if (block.plain === null) return null;
  const heading = headingOfPlainText(block.plain);
  if (heading === null || !isChapterHeading(heading)) return null;
  const title = parseChapterTitle(heading);
  const isDraft =
    title.kind === "draft" || (title.kind === "malformed" && title.isDraft);
  return isDraft ? title.key : null;
}

export function chapterLinksOf(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
}): {
  readonly existingChapterKeys: ReadonlySet<string>;
  readonly chapterWindows: readonly ChapterWindowEntry[];
} {
  const existingChapterKeys = new Set<string>();
  const chapterWindows: ChapterWindowEntry[] = [];
  const draftBlockKeys = collectDraftChapters(
    input.draftBlocks,
    input.section,
    existingChapterKeys,
    chapterWindows,
  );
  for (const block of input.section.note.blocks) {
    if (draftBlockKeys.has(block.key)) continue;
    const key = keptDraftChapterKeyOf(block);
    if (key === null || existingChapterKeys.has(key)) continue;
    existingChapterKeys.add(key);
    const entry = windowEntryFor(
      key,
      input.section.entries.get(block.key)?.fields ?? null,
      true,
    );
    if (entry !== null) chapterWindows.push(entry);
  }
  return { existingChapterKeys, chapterWindows };
}
