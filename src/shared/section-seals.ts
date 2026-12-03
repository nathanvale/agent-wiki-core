import { createHash } from "node:crypto";
import type {
  BlockEntry,
  BlockKey,
  NativeBlockHandle,
  ObservedBlock,
  SectionEditEntry,
  SectionRead,
} from "../note-surface/rules.ts";
import type { StoredBlockEntry } from "./item-store/blocks.ts";

export type MatchedBlockEntry = {
  readonly block: ObservedBlock;
  readonly entry: StoredBlockEntry;
};

export type MatchedSectionEntries = {
  readonly matched: readonly MatchedBlockEntry[];
  readonly missing: readonly StoredBlockEntry[];
  readonly entriesByKey: ReadonlyMap<BlockKey, BlockEntry>;
  readonly leftNote: SectionRead["leftNote"];
};

export function sealForSealedText(sealedText: string): string {
  const digest = createHash("sha256").update(sealedText, "utf8").digest("hex");
  return `v1:sha256:${digest}`;
}

export function sealOfBlock(block: ObservedBlock): string | null {
  return block.plain === null ? null : sealForSealedText(block.sealedText);
}

function toBlockEntry(stored: StoredBlockEntry): BlockEntry {
  return {
    seal: stored.seal,
    fields: stored.fields,
    writtenAt: stored.writtenAt,
    route: stored.route,
    version: stored.version,
  };
}

function compareBlockKey(left: BlockKey, right: BlockKey): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function latestEntriesByKey(
  storedEntries: readonly StoredBlockEntry[],
): ReadonlyMap<BlockKey, StoredBlockEntry> {
  const latestByKey = new Map<BlockKey, StoredBlockEntry>();
  for (const entry of storedEntries) {
    const existing = latestByKey.get(entry.blockKey);
    if (existing === undefined || entry.version > existing.version) {
      latestByKey.set(entry.blockKey, entry);
    }
  }
  return latestByKey;
}

function leftNoteEntriesFrom(
  latestByKey: ReadonlyMap<BlockKey, StoredBlockEntry>,
): SectionRead["leftNote"] {
  const leftNote: { readonly key: BlockKey; readonly entry: BlockEntry }[] = [];
  for (const key of [...latestByKey.keys()].toSorted(compareBlockKey)) {
    const entry = latestByKey.get(key);
    if (
      entry === undefined ||
      entry.state !== "left-note" ||
      entry.plainText === null
    ) {
      continue;
    }
    leftNote.push({ key, entry: toBlockEntry(entry) });
  }
  return leftNote;
}

function compareNewestEntry(
  left: StoredBlockEntry,
  right: StoredBlockEntry,
): number {
  if (left.writtenAt !== right.writtenAt) {
    return left.writtenAt > right.writtenAt ? -1 : 1;
  }
  if (left.version !== right.version) {
    return right.version - left.version;
  }
  return left.blockKey < right.blockKey
    ? -1
    : left.blockKey > right.blockKey
      ? 1
      : 0;
}

function pickAdapterMatch(
  candidates: readonly StoredBlockEntry[],
  blockKey: BlockKey,
  claimed: ReadonlySet<StoredBlockEntry>,
): StoredBlockEntry | undefined {
  const available = candidates.filter((entry) => !claimed.has(entry));
  if (available.length === 0) return undefined;
  const exact = available.find((entry) => entry.blockKey === blockKey);
  if (exact !== undefined) return exact;
  return available.toSorted(compareNewestEntry)[0];
}

type EntryLookup = {
  readonly byAdapterKey: ReadonlyMap<string, readonly StoredBlockEntry[]>;
  readonly byBlockKey: ReadonlyMap<BlockKey, StoredBlockEntry>;
};

function indexInForceEntries(
  inForce: readonly StoredBlockEntry[],
): EntryLookup {
  const byAdapterKey = new Map<string, StoredBlockEntry[]>();
  const byBlockKey = new Map<BlockKey, StoredBlockEntry>();
  for (const stored of inForce) {
    byBlockKey.set(stored.blockKey, stored);
    if (stored.adapterKey !== null) {
      const list = byAdapterKey.get(stored.adapterKey) ?? [];
      list.push(stored);
      byAdapterKey.set(stored.adapterKey, list);
    }
  }
  return { byAdapterKey, byBlockKey };
}

function matchBlocksByAdapterKey(
  blocks: readonly ObservedBlock[],
  byAdapterKey: ReadonlyMap<string, readonly StoredBlockEntry[]>,
  claimed: Set<StoredBlockEntry>,
  matchedByBlock: Map<ObservedBlock, StoredBlockEntry>,
): void {
  for (const block of blocks) {
    if (block.adapterKey === null) continue;
    const candidates = byAdapterKey.get(block.adapterKey);
    if (candidates === undefined) continue;
    const matched = pickAdapterMatch(candidates, block.key, claimed);
    if (matched === undefined) continue;
    claimed.add(matched);
    matchedByBlock.set(block, matched);
  }
}

function matchBlocksByBlockKey(
  blocks: readonly ObservedBlock[],
  byBlockKey: ReadonlyMap<BlockKey, StoredBlockEntry>,
  claimed: Set<StoredBlockEntry>,
  matchedByBlock: Map<ObservedBlock, StoredBlockEntry>,
): void {
  for (const block of blocks) {
    if (matchedByBlock.has(block)) continue;
    const matched = byBlockKey.get(block.key);
    if (matched === undefined || claimed.has(matched)) continue;
    claimed.add(matched);
    matchedByBlock.set(block, matched);
  }
}

export function matchLiveBlocksToEntries(
  blocks: readonly ObservedBlock[],
  storedEntries: readonly StoredBlockEntry[],
): MatchedSectionEntries {
  const latestByKey = latestEntriesByKey(storedEntries);
  const inForce = [...latestByKey.values()].filter(
    (entry) => entry.state === "in-note",
  );
  const lookup = indexInForceEntries(inForce);
  const claimed = new Set<StoredBlockEntry>();
  const matchedByBlock = new Map<ObservedBlock, StoredBlockEntry>();

  matchBlocksByAdapterKey(blocks, lookup.byAdapterKey, claimed, matchedByBlock);
  matchBlocksByBlockKey(blocks, lookup.byBlockKey, claimed, matchedByBlock);

  const matched: MatchedBlockEntry[] = [];
  const entriesByKey = new Map<BlockKey, BlockEntry>();
  for (const block of blocks) {
    const entry = matchedByBlock.get(block);
    if (entry === undefined) continue;
    matched.push({ block, entry });
    if (!entriesByKey.has(block.key)) {
      entriesByKey.set(block.key, toBlockEntry(entry));
    }
  }
  const missing = inForce.filter((entry) => !claimed.has(entry));

  return {
    matched,
    missing,
    entriesByKey,
    leftNote: leftNoteEntriesFrom(latestByKey),
  };
}

export type ResolvedSectionCommit = {
  readonly keptEntryKeys: ReadonlySet<BlockKey>;
  readonly leftNoteEntryKeys: readonly BlockKey[];
};

export function resolveSectionCommit(
  baseBlocks: readonly ObservedBlock[],
  edit: readonly SectionEditEntry[],
  storedEntries: readonly StoredBlockEntry[],
): ResolvedSectionCommit {
  const keptHandles = new Set<NativeBlockHandle>();
  const putKeys = new Set<BlockKey>();
  for (const entry of edit) {
    if (entry.kind === "keep") {
      keptHandles.add(entry.block.handle);
    } else {
      putKeys.add(entry.block.key);
    }
  }
  const matched = matchLiveBlocksToEntries(baseBlocks, storedEntries);
  const keptEntryKeys = new Set<BlockKey>();
  for (const pair of matched.matched) {
    if (keptHandles.has(pair.block.handle)) {
      keptEntryKeys.add(pair.entry.blockKey);
    }
  }
  const leftNoteEntryKeys: BlockKey[] = [];
  for (const pair of matched.matched) {
    if (
      keptHandles.has(pair.block.handle) ||
      keptEntryKeys.has(pair.entry.blockKey) ||
      putKeys.has(pair.entry.blockKey)
    ) {
      continue;
    }
    leftNoteEntryKeys.push(pair.entry.blockKey);
  }
  return { keptEntryKeys, leftNoteEntryKeys };
}
