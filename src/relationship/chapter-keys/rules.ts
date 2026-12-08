import type { ParsedRelationshipSection } from "../section/rules.ts";
import { chapterKeyOf } from "../section/title/rules.ts";
import { parseVolumeKey } from "../volume/rules.ts";
import type { ParsedVolumeBlock, VolumeKey } from "../volume/rules.ts";

export type ChapterKeySet = {
  readonly has: (chapterKey: string) => boolean;
};

export type RecordChapterKeys = ChapterKeySet & {
  readonly inNoteKeys: ReadonlySet<string>;
  readonly volumeByFoldedKey: ReadonlyMap<string, VolumeKey>;
  readonly markdownOnlyVolumes: ReadonlySet<VolumeKey>;
};

function hasChapterKey(
  recordKeys: RecordChapterKeys,
  chapterKey: string,
): boolean {
  if (
    recordKeys.inNoteKeys.has(chapterKey) ||
    recordKeys.volumeByFoldedKey.has(chapterKey)
  ) {
    return true;
  }
  return volumeForFoldedKey(recordKeys, chapterKey) !== null;
}

export function volumeForFoldedKey(
  recordKeys: RecordChapterKeys,
  chapterKey: string,
): VolumeKey | null {
  const fromStore = recordKeys.volumeByFoldedKey.get(chapterKey);
  if (fromStore !== undefined) return fromStore;
  if (recordKeys.markdownOnlyVolumes.size === 0) return null;
  const normalized = chapterKeyOf(chapterKey);
  if (normalized === null || normalized !== chapterKey) return null;
  const volumeKey = parseVolumeKey(normalized.slice(0, 4));
  if (volumeKey === null || !recordKeys.markdownOnlyVolumes.has(volumeKey)) {
    return null;
  }
  return volumeKey;
}

function foldedKeysOfVolume(block: ParsedVolumeBlock): readonly string[] {
  if (block.blockEntry !== null) return block.blockEntry.foldedChapters;
  if (block.blockEntryOutcome?.kind === "invalid") {
    return block.blockEntryOutcome.foldedChapters ?? [];
  }
  return [];
}

function collectVolumeChapterKeys(
  block: ParsedVolumeBlock,
  volumeByFoldedKey: Map<string, VolumeKey>,
  markdownOnlyVolumes: Set<VolumeKey>,
): void {
  const volumeKey = block.title.volumeKey;
  if (volumeKey === null) return;
  if (block.entry === null) {
    markdownOnlyVolumes.add(volumeKey);
    return;
  }
  for (const key of foldedKeysOfVolume(block)) {
    volumeByFoldedKey.set(key, volumeKey);
  }
}

export function recordChapterKeysForSection(
  parsed: ParsedRelationshipSection,
): RecordChapterKeys {
  const inNoteKeys = new Set<string>();
  const volumeByFoldedKey = new Map<string, VolumeKey>();
  const markdownOnlyVolumes = new Set<VolumeKey>();

  for (const block of parsed.blocks) {
    if (block.kind === "chapter" && block.title.key !== null) {
      inNoteKeys.add(block.title.key);
    } else if (block.kind === "volume") {
      collectVolumeChapterKeys(block, volumeByFoldedKey, markdownOnlyVolumes);
    }
  }

  const recordKeys: RecordChapterKeys = {
    inNoteKeys,
    volumeByFoldedKey,
    markdownOnlyVolumes,
    has: (chapterKey: string): boolean => hasChapterKey(recordKeys, chapterKey),
  };
  return recordKeys;
}
