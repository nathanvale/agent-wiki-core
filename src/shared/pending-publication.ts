import { routeFromCommandIdentity } from "../note-surface/rules.ts";
import type {
  BlockEntry,
  BlockKey,
  NoteRead,
  ObservedBlock,
  PendingPublication,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import type {
  BlockEntryWrite,
  CommitBlockEntriesInput,
  StoredBlockEntry,
  StoredPendingPublication,
} from "./item-store/blocks.ts";
import { classifyPendingState } from "./pending-publication-classification.ts";
import type { PendingClassification } from "./pending-publication-classification.ts";
import {
  liveAdapterKeysFrom,
  parseBaseBlocks,
  parseTargetPayload,
  pendingRepairFor,
  reconstructPendingCommitInputs,
} from "./pending-publication-codec.ts";
import type {
  PendingBlockState,
  PendingTargetBlock,
  PendingTargetPayload,
} from "./pending-publication-codec.ts";
import {
  matchLiveBlocksToEntries,
  resolveSectionCommit,
} from "./section-seals.ts";
import type { MatchedBlockEntry } from "./section-seals.ts";

export type SettledSectionRead = {
  readonly matched: readonly MatchedBlockEntry[];
  readonly missing: readonly StoredBlockEntry[];
  readonly entriesByKey: ReadonlyMap<BlockKey, BlockEntry>;
  readonly effectiveEntries: readonly StoredBlockEntry[];
  readonly leftNote: readonly {
    readonly key: BlockKey;
    readonly entry: BlockEntry;
  }[];
  readonly pending: PendingPublication | null;
  readonly hasHandEditInPending: boolean;
  readonly landedCommitInput: CommitBlockEntriesInput | null;
  readonly resolvePendingLeftNoteKeys:
    | ((storedEntries: readonly StoredBlockEntry[]) => readonly BlockKey[])
    | null;
};

function latestByBlockKey(
  storedEntries: readonly StoredBlockEntry[],
): Map<BlockKey, StoredBlockEntry> {
  const latest = new Map<BlockKey, StoredBlockEntry>();
  for (const entry of storedEntries) {
    const existing = latest.get(entry.blockKey);
    if (existing === undefined || entry.version > existing.version) {
      latest.set(entry.blockKey, entry);
    }
  }
  return latest;
}

type PendingPutBlock = Extract<PendingTargetBlock, { readonly kind: "put" }>;

function applyPutToEffective(
  pending: StoredPendingPublication,
  putEntry: PendingPutBlock,
  existing: StoredBlockEntry | undefined,
  liveAdapterKey: string | null,
  writtenAt: string,
): StoredBlockEntry {
  if (
    existing !== undefined &&
    existing.state === "in-note" &&
    existing.seal === putEntry.seal &&
    existing.fields === putEntry.fields &&
    existing.plainText === putEntry.plainText
  ) {
    return existing.adapterKey === liveAdapterKey
      ? existing
      : { ...existing, adapterKey: liveAdapterKey };
  }
  return {
    recordId: pending.recordId,
    section: pending.section,
    blockKey: putEntry.key,
    version: existing === undefined ? 1 : existing.version + 1,
    seal: putEntry.seal,
    fields: putEntry.fields,
    writtenAt,
    route: routeFromCommandIdentity(pending.commandIdentity),
    operationId: pending.operationId,
    state: "in-note",
    adapterKey: liveAdapterKey,
    plainText: putEntry.plainText,
  };
}

function clearClaimedAdapterKeys(
  entries: readonly StoredBlockEntry[],
  claimedByKey: ReadonlyMap<string, BlockKey>,
): readonly StoredBlockEntry[] {
  if (claimedByKey.size === 0) return entries;
  return entries.map((entry) => {
    if (entry.adapterKey === null) return entry;
    const owner = claimedByKey.get(entry.adapterKey);
    if (owner === undefined || owner === entry.blockKey) return entry;
    return { ...entry, adapterKey: null };
  });
}

type EffectiveEntryContext = {
  readonly pending: StoredPendingPublication;
  readonly putByKey: ReadonlyMap<BlockKey, PendingPutBlock>;
  readonly leftNoteKeys: ReadonlySet<BlockKey>;
  readonly liveAdapterByKey: ReadonlyMap<BlockKey, string | null>;
  readonly writtenAt: string;
  readonly classification: PendingClassification;
};

function putEntriesByKey(
  blocks: readonly PendingTargetBlock[],
): ReadonlyMap<BlockKey, PendingPutBlock> {
  const putByKey = new Map<BlockKey, PendingPutBlock>();
  for (const block of blocks) {
    if (block.kind === "put") {
      putByKey.set(block.key, block);
    }
  }
  return putByKey;
}

function effectiveEntryForKey(
  key: BlockKey,
  existing: StoredBlockEntry | undefined,
  context: EffectiveEntryContext,
): {
  readonly entry: StoredBlockEntry | null;
  readonly claimedAdapterKey: string | null;
} {
  const useTarget =
    context.classification.state === "landed" ||
    context.classification.sideByKey.get(key) === "target";
  if (!useTarget) {
    return { entry: existing ?? null, claimedAdapterKey: null };
  }
  const putEntry = context.putByKey.get(key);
  if (putEntry !== undefined) {
    const next = applyPutToEffective(
      context.pending,
      putEntry,
      existing,
      context.liveAdapterByKey.get(key) ?? null,
      context.writtenAt,
    );
    return { entry: next, claimedAdapterKey: next.adapterKey };
  }
  if (context.leftNoteKeys.has(key)) {
    const entry =
      existing !== undefined && existing.plainText !== null
        ? { ...existing, state: "left-note" as const, adapterKey: null }
        : null;
    return { entry, claimedAdapterKey: null };
  }
  return { entry: existing ?? null, claimedAdapterKey: null };
}

function pickResolvedAdapterKey(
  candidates: readonly (string | null)[],
  claimed: ReadonlySet<string>,
): string | null {
  for (const candidate of candidates) {
    if (candidate !== null && !claimed.has(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolvePutAdapterKeys(
  noteBlocks: readonly ObservedBlock[],
  storedEntries: readonly StoredBlockEntry[],
  baseBlocks: readonly PendingBlockState[],
  targetBlocks: readonly PendingTargetBlock[],
): ReadonlyMap<BlockKey, string | null> {
  const matched = matchLiveBlocksToEntries(noteBlocks, storedEntries);
  const matchedByEntryKey = new Map<BlockKey, string | null>(
    matched.matched.map((pair) => [pair.entry.blockKey, pair.block.adapterKey]),
  );
  const liveAdapterByKey = liveAdapterKeysFrom(noteBlocks);
  const liveAdapterKeys = new Set<string>();
  for (const block of noteBlocks) {
    if (block.adapterKey !== null) {
      liveAdapterKeys.add(block.adapterKey);
    }
  }
  const baseAdapterByKey = new Map<BlockKey, string | null>(
    baseBlocks.map((block) => [block.key, block.adapterKey]),
  );
  const resolved = new Map<BlockKey, string | null>();
  const claimed = new Set<string>();
  for (const entry of targetBlocks) {
    if (entry.kind !== "put") continue;
    const fromBase = baseAdapterByKey.get(entry.key) ?? null;
    const liveBase =
      fromBase !== null && liveAdapterKeys.has(fromBase) ? fromBase : null;
    const chosen = pickResolvedAdapterKey(
      [
        matchedByEntryKey.get(entry.key) ?? null,
        liveAdapterByKey.get(entry.key) ?? null,
        liveBase,
      ],
      claimed,
    );
    if (chosen !== null) claimed.add(chosen);
    resolved.set(entry.key, chosen);
  }
  return resolved;
}

function buildEffectiveEntries(
  storedEntries: readonly StoredBlockEntry[],
  pending: StoredPendingPublication,
  targetPayload: PendingTargetPayload,
  classification: PendingClassification,
  putAdapterKeys: ReadonlyMap<BlockKey, string | null>,
  resolvePendingLeftNoteKeys: (
    entries: readonly StoredBlockEntry[],
  ) => readonly BlockKey[],
): readonly StoredBlockEntry[] {
  if (classification.state === "never-started") {
    return storedEntries;
  }
  const latest = latestByBlockKey(storedEntries);
  const putByKey = putEntriesByKey(targetPayload.blocks);
  const context: EffectiveEntryContext = {
    pending,
    putByKey,
    leftNoteKeys: new Set(resolvePendingLeftNoteKeys(storedEntries)),
    liveAdapterByKey: putAdapterKeys,
    writtenAt: targetPayload.writtenAt ?? new Date().toISOString(),
    classification,
  };
  const keys = new Set<BlockKey>([...latest.keys(), ...putByKey.keys()]);
  const result: StoredBlockEntry[] = [];
  const claimedByKey = new Map<string, BlockKey>();

  for (const key of keys) {
    const resolved = effectiveEntryForKey(key, latest.get(key), context);
    if (resolved.entry !== null) {
      result.push(resolved.entry);
      if (resolved.claimedAdapterKey !== null) {
        claimedByKey.set(resolved.claimedAdapterKey, resolved.entry.blockKey);
      }
    }
  }
  return clearClaimedAdapterKeys(result, claimedByKey);
}

function buildLandedCommitInput(
  pending: StoredPendingPublication,
  targetPayload: PendingTargetPayload,
  putAdapterKeys: ReadonlyMap<BlockKey, string | null>,
  resolveLeftNoteKeys: (
    storedEntries: readonly StoredBlockEntry[],
  ) => readonly BlockKey[],
): CommitBlockEntriesInput {
  const puts: BlockEntryWrite[] = [];
  for (const entry of targetPayload.blocks) {
    if (entry.kind !== "put") continue;
    puts.push({
      blockKey: entry.key,
      seal: entry.seal,
      fields: entry.fields,
      adapterKey: putAdapterKeys.get(entry.key) ?? null,
      plainText: entry.plainText,
    });
  }
  return {
    recordId: pending.recordId,
    section: pending.section,
    operationId: pending.operationId,
    route: routeFromCommandIdentity(pending.commandIdentity),
    writtenAt: targetPayload.writtenAt ?? new Date().toISOString(),
    puts,
    resolveLeftNoteKeys,
  };
}

export function settleSectionRead(
  note: NoteRead,
  storedEntries: readonly StoredBlockEntry[],
  pending: StoredPendingPublication | null,
  publicationProfile: SurfaceProfile["publication"],
): SettledSectionRead {
  if (pending === null) {
    const matched = matchLiveBlocksToEntries(note.blocks, storedEntries);
    return {
      matched: matched.matched,
      missing: matched.missing,
      entriesByKey: matched.entriesByKey,
      effectiveEntries: storedEntries,
      leftNote: matched.leftNote,
      pending: null,
      hasHandEditInPending: false,
      landedCommitInput: null,
      resolvePendingLeftNoteKeys: null,
    };
  }
  const baseBlocks = parseBaseBlocks(pending.baseBlocksJson);
  const targetPayload = parseTargetPayload(pending.targetBlocksJson);
  const classification = classifyPendingState(
    note,
    baseBlocks,
    targetPayload,
    pending.stepState,
    publicationProfile,
  );
  const commitInputs = reconstructPendingCommitInputs(
    baseBlocks,
    targetPayload.blocks,
  );
  const resolvePendingLeftNoteKeys = (
    entries: readonly StoredBlockEntry[],
  ): readonly BlockKey[] =>
    resolveSectionCommit(commitInputs.baseBlocks, commitInputs.edit, entries)
      .leftNoteEntryKeys;
  const putAdapterKeys = resolvePutAdapterKeys(
    note.blocks,
    storedEntries,
    baseBlocks,
    targetPayload.blocks,
  );
  const effectiveEntries = buildEffectiveEntries(
    storedEntries,
    pending,
    targetPayload,
    classification,
    putAdapterKeys,
    resolvePendingLeftNoteKeys,
  );
  const matched = matchLiveBlocksToEntries(note.blocks, effectiveEntries);
  return {
    matched: matched.matched,
    missing: matched.missing,
    entriesByKey: matched.entriesByKey,
    effectiveEntries,
    leftNote: matched.leftNote,
    pending: {
      intentKey: pending.intentKey,
      commandIdentity: pending.commandIdentity,
      state: classification.state,
      repair: pendingRepairFor(
        pending.commandIdentity,
        classification.hasHandEdit,
      ),
    },
    hasHandEditInPending: classification.hasHandEdit,
    landedCommitInput:
      classification.state === "landed"
        ? buildLandedCommitInput(
            pending,
            targetPayload,
            putAdapterKeys,
            resolvePendingLeftNoteKeys,
          )
        : null,
    resolvePendingLeftNoteKeys,
  };
}
