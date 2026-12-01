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
  parseBaseBlocks,
  parseTargetPayload,
  pendingBlockStateOf,
  pendingBlockStatesEqual,
  routeFromCommandIdentity,
} from "./pending-publication-codec.ts";
import type {
  PendingBlockState,
  PendingTargetBlock,
  PendingTargetPayload,
} from "./pending-publication-codec.ts";
import { matchLiveBlocksToEntries } from "./section-seals.ts";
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

function liveAdapterKeysFrom(
  blocks: readonly ObservedBlock[],
): ReadonlyMap<BlockKey, string | null> {
  const adapterByKey = new Map<BlockKey, string | null>();
  for (const block of blocks) {
    if (!adapterByKey.has(block.key)) {
      adapterByKey.set(block.key, block.adapterKey);
    }
  }
  return adapterByKey;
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

function applyTargetEntryForKey(
  pending: StoredPendingPublication,
  targetEntry: PendingTargetBlock | undefined,
  existing: StoredBlockEntry | undefined,
  liveAdapterKey: string | null,
  writtenAt: string,
): StoredBlockEntry | null {
  if (targetEntry === undefined) {
    return existing !== undefined && existing.plainText !== null
      ? { ...existing, state: "left-note" }
      : null;
  }
  if (targetEntry.kind === "keep") {
    return existing ?? null;
  }
  if (
    existing !== undefined &&
    existing.state === "in-note" &&
    existing.seal === targetEntry.seal &&
    existing.fields === targetEntry.fields &&
    existing.plainText === targetEntry.plainText
  ) {
    return existing;
  }
  return {
    recordId: pending.recordId,
    section: pending.section,
    blockKey: targetEntry.key,
    version: existing === undefined ? 1 : existing.version + 1,
    seal: targetEntry.seal,
    fields: targetEntry.fields,
    writtenAt,
    route: routeFromCommandIdentity(pending.commandIdentity),
    operationId: pending.operationId,
    state: "in-note",
    adapterKey: liveAdapterKey ?? existing?.adapterKey ?? null,
    plainText: targetEntry.plainText,
  };
}

function buildEffectiveEntries(
  note: NoteRead,
  storedEntries: readonly StoredBlockEntry[],
  pending: StoredPendingPublication,
  targetPayload: PendingTargetPayload,
  classification: Classification,
): readonly StoredBlockEntry[] {
  if (classification.state === "never-started") {
    return storedEntries;
  }
  const latest = latestByBlockKey(storedEntries);
  const targetByKey = new Map<BlockKey, PendingTargetBlock>(
    targetPayload.blocks.map((block) => [block.key, block]),
  );
  const liveAdapterByKey = liveAdapterKeysFrom(note.blocks);
  const writtenAt = targetPayload.writtenAt ?? new Date().toISOString();
  const keys = new Set<BlockKey>([...latest.keys(), ...targetByKey.keys()]);
  const result: StoredBlockEntry[] = [];

  for (const key of keys) {
    const existing = latest.get(key);
    const useTarget =
      classification.state === "landed" ||
      classification.sideByKey.get(key) === "target";
    if (!useTarget) {
      if (existing !== undefined) result.push(existing);
      continue;
    }
    const next = applyTargetEntryForKey(
      pending,
      targetByKey.get(key),
      existing,
      liveAdapterByKey.get(key) ?? null,
      writtenAt,
    );
    if (next !== null) result.push(next);
  }
  return result;
}

function buildLandedCommitInput(
  note: NoteRead,
  pending: StoredPendingPublication,
  targetPayload: PendingTargetPayload,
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
    retainedKeys: targetPayload.blocks.map((entry) => entry.key),
  };
}

function leftNoteEntriesFrom(
  entries: readonly StoredBlockEntry[],
): readonly { readonly key: BlockKey; readonly entry: BlockEntry }[] {
  const latest = latestByBlockKey(entries);
  const leftNote: { readonly key: BlockKey; readonly entry: BlockEntry }[] = [];
  for (const stored of latest.values()) {
    if (stored.state !== "left-note" || stored.plainText === null) continue;
    leftNote.push({
      key: stored.blockKey,
      entry: {
        seal: stored.seal,
        fields: stored.fields,
        writtenAt: stored.writtenAt,
        route: stored.route,
        version: stored.version,
      },
    });
  }
  return leftNote;
}

function pendingRepairFor(
  commandIdentity: string,
  hasHandEdit: boolean,
): string {
  const route = routeFromCommandIdentity(commandIdentity);
  if (hasHandEdit) {
    return `Rescue the hand-edited block, then run \`${route}\` again to finish the pending publication.`;
  }
  return `Run \`${route}\` again to settle the pending publication.`;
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
      leftNote: leftNoteEntriesFrom(storedEntries),
      pending: null,
      hasHandEditInPending: false,
      landedCommitInput: null,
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
  const effectiveEntries = buildEffectiveEntries(
    note,
    storedEntries,
    pending,
    targetPayload,
    classification,
  );
  const matched = matchLiveBlocksToEntries(note.blocks, effectiveEntries);
  return {
    matched: matched.matched,
    missing: matched.missing,
    entriesByKey: matched.entriesByKey,
    effectiveEntries,
    leftNote: leftNoteEntriesFrom(effectiveEntries),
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
        ? buildLandedCommitInput(note, pending, targetPayload)
        : null,
  };
}
