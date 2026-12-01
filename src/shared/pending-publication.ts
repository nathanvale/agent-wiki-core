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
import {
  headerMatchesTarget,
  liveAdapterKeysFrom,
  parseBaseBlocks,
  parseTargetPayload,
  pendingBlockStateOf,
  pendingBlockStatesEqual,
  pendingRepairFor,
  reconstructPendingCommitInputs,
  routeFromCommandIdentity,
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

type BlockSide = "both" | "base" | "target" | "hand";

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

type Classification = {
  readonly state: PendingPublication["state"];
  readonly sideByKey: ReadonlyMap<BlockKey, BlockSide>;
  readonly hasHandEdit: boolean;
};

function indexLiveBlocks(blocks: readonly ObservedBlock[]): {
  readonly byKey: ReadonlyMap<BlockKey, PendingBlockState>;
  readonly duplicates: ReadonlySet<BlockKey>;
} {
  const byKey = new Map<BlockKey, PendingBlockState>();
  const duplicates = new Set<BlockKey>();
  for (const block of blocks) {
    if (byKey.has(block.key)) {
      duplicates.add(block.key);
    } else {
      byKey.set(block.key, pendingBlockStateOf(block));
    }
  }
  return { byKey, duplicates };
}

function targetBlockStateOf(
  entry: PendingTargetBlock | undefined,
): PendingBlockState | null {
  if (entry === undefined) return null;
  return {
    key: entry.key,
    seal: entry.seal,
    titleNote: entry.titleNote,
    approved:
      entry.kind === "put"
        ? entry.appearance.kind === "approved"
        : entry.approved,
    adapterKey: entry.kind === "keep" ? entry.adapterKey : null,
  };
}

function sideForBlock(
  isDuplicate: boolean,
  liveState: PendingBlockState | null,
  baseState: PendingBlockState | null,
  targetState: PendingBlockState | null,
): BlockSide {
  if (isDuplicate) return "hand";
  const matchesBase = pendingBlockStatesEqual(liveState, baseState);
  const matchesTarget = pendingBlockStatesEqual(liveState, targetState);
  if (matchesBase && matchesTarget) return "both";
  if (matchesBase) return "base";
  if (matchesTarget) return "target";
  return "hand";
}

type SideTally = {
  readonly sideByKey: ReadonlyMap<BlockKey, BlockSide>;
  readonly hasBaseOnly: boolean;
  readonly hasTargetOnly: boolean;
  readonly hasHandEdit: boolean;
  readonly hasChangedHandEdit: boolean;
};

function tallyBlockSides(
  live: {
    readonly byKey: ReadonlyMap<BlockKey, PendingBlockState>;
    readonly duplicates: ReadonlySet<BlockKey>;
  },
  baseByKey: ReadonlyMap<BlockKey, PendingBlockState>,
  targetByKey: ReadonlyMap<BlockKey, PendingTargetBlock>,
): SideTally {
  const allKeys = new Set<BlockKey>([
    ...live.byKey.keys(),
    ...baseByKey.keys(),
    ...targetByKey.keys(),
  ]);
  const sideByKey = new Map<BlockKey, BlockSide>();
  let hasBaseOnly = false;
  let hasTargetOnly = false;
  let hasHandEdit = false;
  let hasChangedHandEdit = false;

  for (const key of allKeys) {
    const baseState = baseByKey.get(key) ?? null;
    const targetState = targetBlockStateOf(targetByKey.get(key));
    const side = sideForBlock(
      live.duplicates.has(key),
      live.byKey.get(key) ?? null,
      baseState,
      targetState,
    );
    sideByKey.set(key, side);
    if (side === "base") hasBaseOnly = true;
    if (side === "target") hasTargetOnly = true;
    if (side === "hand") {
      hasHandEdit = true;
      if (!pendingBlockStatesEqual(baseState, targetState)) {
        hasChangedHandEdit = true;
      }
    }
  }
  return {
    sideByKey,
    hasBaseOnly,
    hasTargetOnly,
    hasHandEdit,
    hasChangedHandEdit,
  };
}

function classifyPendingState(
  note: NoteRead,
  baseBlocks: readonly PendingBlockState[],
  targetPayload: PendingTargetPayload,
  publicationProfile: SurfaceProfile["publication"],
): Classification {
  const live = indexLiveBlocks(note.blocks);
  const baseByKey = new Map<BlockKey, PendingBlockState>(
    baseBlocks.map((block) => [block.key, block]),
  );
  const targetByKey = new Map<BlockKey, PendingTargetBlock>(
    targetPayload.blocks.map((block) => [block.key, block]),
  );
  const tally = tallyBlockSides(live, baseByKey, targetByKey);
  const missingNewApproved = targetPayload.blocks.some(
    (entry) =>
      entry.kind === "put" &&
      entry.appearance.kind === "approved" &&
      !live.byKey.has(entry.key) &&
      !(baseByKey.get(entry.key)?.approved ?? false),
  );

  if (
    (tally.hasChangedHandEdit && !tally.hasBaseOnly && !tally.hasTargetOnly) ||
    missingNewApproved
  ) {
    return {
      state: "part-written",
      sideByKey: tally.sideByKey,
      hasHandEdit: tally.hasHandEdit,
    };
  }
  if (!tally.hasTargetOnly) {
    return {
      state: "never-started",
      sideByKey: tally.sideByKey,
      hasHandEdit: tally.hasHandEdit,
    };
  }
  if (!tally.hasBaseOnly) {
    const headerOk =
      publicationProfile !== "recoverable-steps" ||
      headerMatchesTarget(
        note.context.headerFields,
        targetPayload.headerFields,
      );
    return {
      state: headerOk ? "landed" : "part-written",
      sideByKey: tally.sideByKey,
      hasHandEdit: tally.hasHandEdit,
    };
  }
  return {
    state: "part-written",
    sideByKey: tally.sideByKey,
    hasHandEdit: tally.hasHandEdit,
  };
}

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
  readonly classification: Classification;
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

function buildEffectiveEntries(
  note: NoteRead,
  storedEntries: readonly StoredBlockEntry[],
  pending: StoredPendingPublication,
  targetPayload: PendingTargetPayload,
  classification: Classification,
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
    liveAdapterByKey: liveAdapterKeysFrom(note.blocks),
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
  note: NoteRead,
  pending: StoredPendingPublication,
  targetPayload: PendingTargetPayload,
  resolveLeftNoteKeys: (
    storedEntries: readonly StoredBlockEntry[],
  ) => readonly BlockKey[],
): CommitBlockEntriesInput {
  const liveAdapterByKey = liveAdapterKeysFrom(note.blocks);
  const puts: BlockEntryWrite[] = [];
  for (const entry of targetPayload.blocks) {
    if (entry.kind !== "put") continue;
    puts.push({
      blockKey: entry.key,
      seal: entry.seal,
      fields: entry.fields,
      adapterKey: liveAdapterByKey.get(entry.key) ?? null,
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
  const effectiveEntries = buildEffectiveEntries(
    note,
    storedEntries,
    pending,
    targetPayload,
    classification,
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
            note,
            pending,
            targetPayload,
            resolvePendingLeftNoteKeys,
          )
        : null,
    resolvePendingLeftNoteKeys,
  };
}
