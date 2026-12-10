import {
  type BlockKey,
  type PlainBlock,
  type SectionRead,
  blockKeyFromHeading,
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../../note-surface/rules.ts";

type UnmarkedBlocksSplit = {
  readonly section: SectionRead;
  readonly matchedKeys: ReadonlySet<BlockKey>;
};

function unmarkedBlockKeyOf(plain: PlainBlock): BlockKey | null {
  const firstLine = normalizePlainBlock(plain).split("\n")[0] ?? "";
  const heading = thirdLevelHeadingPattern.exec(firstLine)?.[1];
  return heading === undefined ? null : blockKeyFromHeading(heading);
}

export function withoutUnmarkedBlocks(
  section: SectionRead,
  keys: ReadonlySet<BlockKey>,
): UnmarkedBlocksSplit {
  const matchedKeys = new Set<BlockKey>();
  const unmarkedBlocks = (section.note.unmarkedBlocks ?? []).filter((block) => {
    const key = unmarkedBlockKeyOf(block.plain);
    if (key === null || !keys.has(key)) return true;
    matchedKeys.add(key);
    return false;
  });
  if (matchedKeys.size === 0) return { section, matchedKeys };
  return {
    section: { ...section, note: { ...section.note, unmarkedBlocks } },
    matchedKeys,
  };
}
