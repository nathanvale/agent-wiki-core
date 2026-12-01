import type {
  BlockKey,
  NoteRead,
  ObservedBlock,
  PendingPublication,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import type { StoredBlockEntry } from "./item-store/blocks.ts";
import {
  headerMatchesTarget,
  pendingBlockStateConsistentWithRecorded,
  pendingBlockStateOf,
  pendingBlockStatesPositivelyEqual,
} from "./pending-publication-codec.ts";
import type {
  PendingBlockState,
  PendingTargetBlock,
  PendingTargetPayload,
} from "./pending-publication-codec.ts";
import { matchLiveBlocksToEntries } from "./section-seals.ts";

export type BlockSide =
  | "both"
  | "base"
  | "unknown-base"
  | "target"
  | "hand"
  | "missing-approved"
  | "deleted-non-approved-put";

export type PendingClassification = {
  readonly state: PendingPublication["state"];
  readonly sideByKey: ReadonlyMap<BlockKey, BlockSide>;
  readonly hasHandEdit: boolean;
  readonly deletedNonApprovedPutKeys: ReadonlySet<BlockKey>;
  readonly putAdapterKeys: ReadonlyMap<BlockKey, string | null>;
};

type LiveMatchIndex = {
  readonly liveByKey: ReadonlyMap<BlockKey, ObservedBlock>;
  readonly duplicates: ReadonlySet<BlockKey>;
  readonly putAdapterKeys: ReadonlyMap<BlockKey, string | null>;
};

type SideTally = {
  readonly sideByKey: ReadonlyMap<BlockKey, BlockSide>;
  readonly deletedNonApprovedPutKeys: ReadonlySet<BlockKey>;
  readonly hasBaseOnly: boolean;
  readonly hasUnknownBase: boolean;
  readonly hasTargetOnly: boolean;
  readonly hasBlockChanges: boolean;
  readonly hasLiveLeftOut: boolean;
  readonly hasChangedHandEdit: boolean;
  readonly hasMissingApproved: boolean;
  readonly hasDeletedNonApprovedPut: boolean;
};

type BlockEvaluation = {
  readonly side: BlockSide;
  readonly changed: boolean;
  readonly liveLeftOut: boolean;
  readonly changedHandEdit: boolean;
};

function findDuplicateKeys(
  blocks: readonly ObservedBlock[],
): ReadonlySet<BlockKey> {
  const seen = new Set<BlockKey>();
  const duplicates = new Set<BlockKey>();
  for (const block of blocks) {
    if (seen.has(block.key)) {
      duplicates.add(block.key);
    } else {
      seen.add(block.key);
    }
  }
  return duplicates;
}

function claimLiveBlock(
  key: BlockKey,
  block: ObservedBlock | undefined,
  liveByKey: Map<BlockKey, ObservedBlock>,
  claimed: Set<ObservedBlock>,
): boolean {
  if (block === undefined || claimed.has(block)) return false;
  claimed.add(block);
  liveByKey.set(key, block);
  return true;
}

function matchNewRetitledPuts(
  noteBlocks: readonly ObservedBlock[],
  baseByKey: ReadonlyMap<BlockKey, PendingBlockState>,
  targetBlocks: readonly PendingTargetBlock[],
  liveByKey: Map<BlockKey, ObservedBlock>,
  claimed: Set<ObservedBlock>,
): void {
  const baseAdapterKeys = new Set<string>();
  for (const base of baseByKey.values()) {
    if (base.adapterKey !== null) baseAdapterKeys.add(base.adapterKey);
  }
  const unclaimedNewCallouts = noteBlocks.filter(
    (block) =>
      !claimed.has(block) &&
      block.adapterKey !== null &&
      !baseAdapterKeys.has(block.adapterKey) &&
      block.appearance.kind === "callout",
  );
  for (const entry of targetBlocks) {
    if (entry.kind !== "put" || liveByKey.has(entry.key)) continue;
    if (baseByKey.has(entry.key)) continue;
    const candidate = unclaimedNewCallouts.find(
      (block) =>
        !claimed.has(block) &&
        block.appearance.kind === "callout" &&
        block.appearance.callout === entry.appearance.kind,
    );
    claimLiveBlock(entry.key, candidate, liveByKey, claimed);
  }
}

function indexLiveBlocksByAdapterAndKey(noteBlocks: readonly ObservedBlock[]): {
  readonly byAdapterKey: ReadonlyMap<string, ObservedBlock>;
  readonly byExactKey: ReadonlyMap<BlockKey, ObservedBlock>;
} {
  const byAdapterKey = new Map<string, ObservedBlock>();
  const byExactKey = new Map<BlockKey, ObservedBlock>();
  for (const block of noteBlocks) {
    if (block.adapterKey !== null && !byAdapterKey.has(block.adapterKey)) {
      byAdapterKey.set(block.adapterKey, block);
    }
    if (!byExactKey.has(block.key)) {
      byExactKey.set(block.key, block);
    }
  }
  return { byAdapterKey, byExactKey };
}

function collectPutAdapterKeys(
  targetBlocks: readonly PendingTargetBlock[],
  liveByKey: ReadonlyMap<BlockKey, ObservedBlock>,
): ReadonlyMap<BlockKey, string | null> {
  const putAdapterKeys = new Map<BlockKey, string | null>();
  for (const entry of targetBlocks) {
    if (entry.kind !== "put") continue;
    putAdapterKeys.set(entry.key, liveByKey.get(entry.key)?.adapterKey ?? null);
  }
  return putAdapterKeys;
}

function matchLiveBlocksForPending(
  noteBlocks: readonly ObservedBlock[],
  storedEntries: readonly StoredBlockEntry[],
  baseByKey: ReadonlyMap<BlockKey, PendingBlockState>,
  targetBlocks: readonly PendingTargetBlock[],
): LiveMatchIndex {
  const duplicates = findDuplicateKeys(noteBlocks);
  const liveByKey = new Map<BlockKey, ObservedBlock>();
  const claimed = new Set<ObservedBlock>();

  const matchedStored = matchLiveBlocksToEntries(noteBlocks, storedEntries);
  const storedLiveByEntryKey = new Map<BlockKey, ObservedBlock>(
    matchedStored.matched.map((pair) => [pair.entry.blockKey, pair.block]),
  );
  const { byAdapterKey, byExactKey } =
    indexLiveBlocksByAdapterAndKey(noteBlocks);

  const allPendingKeys = new Set<BlockKey>([
    ...baseByKey.keys(),
    ...targetBlocks.map((entry) => entry.key),
  ]);
  for (const key of allPendingKeys) {
    if (
      claimLiveBlock(key, storedLiveByEntryKey.get(key), liveByKey, claimed)
    ) {
      continue;
    }
    const baseAdapter = baseByKey.get(key)?.adapterKey ?? null;
    if (
      baseAdapter !== null &&
      claimLiveBlock(key, byAdapterKey.get(baseAdapter), liveByKey, claimed)
    ) {
      continue;
    }
    claimLiveBlock(key, byExactKey.get(key), liveByKey, claimed);
  }

  matchNewRetitledPuts(noteBlocks, baseByKey, targetBlocks, liveByKey, claimed);
  return {
    liveByKey,
    duplicates,
    putAdapterKeys: collectPutAdapterKeys(targetBlocks, liveByKey),
  };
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

function evalBlock(
  side: BlockSide,
  changed: boolean,
  liveLeftOut = false,
  changedHandEdit = false,
): BlockEvaluation {
  return { side, changed, liveLeftOut, changedHandEdit };
}

function evaluateLeftOutBlock(
  liveState: PendingBlockState | null,
  baseState: PendingBlockState,
  isDuplicate: boolean,
): BlockEvaluation {
  if (liveState === null) return evalBlock("target", true);
  if (!isDuplicate && pendingBlockStatesPositivelyEqual(liveState, baseState)) {
    return evalBlock("base", true, true);
  }
  if (
    !isDuplicate &&
    pendingBlockStateConsistentWithRecorded(liveState, baseState)
  ) {
    return evalBlock("unknown-base", true, true);
  }
  return evalBlock("hand", true, true, true);
}

function evaluateAbsentPutBlock(
  targetEntry: Extract<PendingTargetBlock, { readonly kind: "put" }>,
  baseState: PendingBlockState | null,
  stepState: string | null,
  publicationProfile: SurfaceProfile["publication"],
): BlockEvaluation {
  if (targetEntry.appearance.kind === "approved") {
    return evalBlock("missing-approved", true);
  }
  if (
    baseState === null &&
    (stepState === null || publicationProfile === "recoverable-steps")
  ) {
    return evalBlock("base", true);
  }
  return evalBlock("deleted-non-approved-put", true);
}

function evaluatePresentPutBlock(
  liveState: PendingBlockState,
  baseState: PendingBlockState | null,
  targetState: PendingBlockState,
  isDuplicate: boolean,
): BlockEvaluation {
  if (isDuplicate) return evalBlock("hand", true, false, true);
  if (pendingBlockStatesPositivelyEqual(liveState, targetState)) {
    return evalBlock("target", true);
  }
  if (pendingBlockStatesPositivelyEqual(liveState, baseState)) {
    return evalBlock("base", true);
  }
  if (pendingBlockStateConsistentWithRecorded(liveState, baseState)) {
    return evalBlock("unknown-base", true);
  }
  return evalBlock("hand", true, false, true);
}

function evaluatePendingBlock(
  key: BlockKey,
  liveIndex: LiveMatchIndex,
  baseByKey: ReadonlyMap<BlockKey, PendingBlockState>,
  targetByKey: ReadonlyMap<BlockKey, PendingTargetBlock>,
  stepState: string | null,
  publicationProfile: SurfaceProfile["publication"],
): BlockEvaluation {
  const baseState = baseByKey.get(key) ?? null;
  const targetEntry = targetByKey.get(key);
  const targetState = targetBlockStateOf(targetEntry);
  const liveBlock = liveIndex.liveByKey.get(key);
  const liveState =
    liveBlock === undefined ? null : pendingBlockStateOf(liveBlock);
  const isDuplicate =
    liveIndex.duplicates.has(key) ||
    (liveBlock !== undefined && liveIndex.duplicates.has(liveBlock.key));

  if (targetEntry === undefined) {
    return baseState === null
      ? evalBlock("both", false)
      : evaluateLeftOutBlock(liveState, baseState, isDuplicate);
  }
  if (targetEntry.kind === "keep") {
    return evalBlock("both", false);
  }
  if (
    targetState === null ||
    pendingBlockStatesPositivelyEqual(baseState, targetState)
  ) {
    return evalBlock("both", false);
  }
  if (liveState === null) {
    return evaluateAbsentPutBlock(
      targetEntry,
      baseState,
      stepState,
      publicationProfile,
    );
  }
  return evaluatePresentPutBlock(
    liveState,
    baseState,
    targetState,
    isDuplicate,
  );
}

function tallyPendingSides(
  liveIndex: LiveMatchIndex,
  baseByKey: ReadonlyMap<BlockKey, PendingBlockState>,
  targetByKey: ReadonlyMap<BlockKey, PendingTargetBlock>,
  stepState: string | null,
  publicationProfile: SurfaceProfile["publication"],
): SideTally {
  const allKeys = new Set<BlockKey>([
    ...baseByKey.keys(),
    ...targetByKey.keys(),
  ]);
  const sideByKey = new Map<BlockKey, BlockSide>();
  const deletedNonApprovedPutKeys = new Set<BlockKey>();
  let hasBaseOnly = false;
  let hasUnknownBase = false;
  let hasTargetOnly = false;
  let hasBlockChanges = false;
  let hasLiveLeftOut = false;
  let hasChangedHandEdit = false;
  let hasMissingApproved = false;
  let hasDeletedNonApprovedPut = false;

  for (const key of allKeys) {
    const result = evaluatePendingBlock(
      key,
      liveIndex,
      baseByKey,
      targetByKey,
      stepState,
      publicationProfile,
    );
    sideByKey.set(key, result.side);
    hasBaseOnly ||= result.side === "base";
    hasUnknownBase ||= result.side === "unknown-base";
    hasTargetOnly ||= result.side === "target";
    hasBlockChanges ||= result.changed;
    hasLiveLeftOut ||= result.liveLeftOut;
    hasChangedHandEdit ||= result.changedHandEdit;
    hasMissingApproved ||= result.side === "missing-approved";
    if (result.side === "deleted-non-approved-put") {
      hasDeletedNonApprovedPut = true;
      deletedNonApprovedPutKeys.add(key);
    }
  }
  return {
    sideByKey,
    deletedNonApprovedPutKeys,
    hasBaseOnly,
    hasUnknownBase,
    hasTargetOnly,
    hasBlockChanges,
    hasLiveLeftOut,
    hasChangedHandEdit,
    hasMissingApproved,
    hasDeletedNonApprovedPut,
  };
}

function hasNeverStartedProof(
  tally: SideTally,
  stepState: string | null,
): boolean {
  if (stepState !== null) return false;
  return (
    !tally.hasTargetOnly &&
    !tally.hasUnknownBase &&
    !tally.hasChangedHandEdit &&
    !tally.hasMissingApproved &&
    !tally.hasDeletedNonApprovedPut
  );
}

function hasLandedProof(
  tally: SideTally,
  note: NoteRead,
  targetPayload: PendingTargetPayload,
  stepState: string | null,
  publicationProfile: SurfaceProfile["publication"],
): boolean {
  if (
    tally.hasBaseOnly ||
    tally.hasUnknownBase ||
    tally.hasLiveLeftOut ||
    tally.hasMissingApproved
  ) {
    return false;
  }
  const hasTargetEvidence =
    tally.hasTargetOnly ||
    tally.hasDeletedNonApprovedPut ||
    (!tally.hasBlockChanges && stepState !== null);
  if (!hasTargetEvidence) return false;
  if (publicationProfile === "recoverable-steps") {
    return headerMatchesTarget(
      note.context.headerFields,
      targetPayload.headerFields,
    );
  }
  return true;
}

export function classifyPendingState(
  note: NoteRead,
  storedEntries: readonly StoredBlockEntry[],
  baseBlocks: readonly PendingBlockState[],
  targetPayload: PendingTargetPayload,
  stepState: string | null,
  publicationProfile: SurfaceProfile["publication"],
): PendingClassification {
  const baseByKey = new Map<BlockKey, PendingBlockState>(
    baseBlocks.map((block) => [block.key, block]),
  );
  const targetByKey = new Map<BlockKey, PendingTargetBlock>(
    targetPayload.blocks.map((block) => [block.key, block]),
  );
  const liveIndex = matchLiveBlocksForPending(
    note.blocks,
    storedEntries,
    baseByKey,
    targetPayload.blocks,
  );
  const tally = tallyPendingSides(
    liveIndex,
    baseByKey,
    targetByKey,
    stepState,
    publicationProfile,
  );

  if (hasNeverStartedProof(tally, stepState)) {
    return {
      state: "never-started",
      sideByKey: tally.sideByKey,
      hasHandEdit: false,
      deletedNonApprovedPutKeys: tally.deletedNonApprovedPutKeys,
      putAdapterKeys: liveIndex.putAdapterKeys,
    };
  }
  if (
    hasLandedProof(tally, note, targetPayload, stepState, publicationProfile)
  ) {
    return {
      state: "landed",
      sideByKey: tally.sideByKey,
      hasHandEdit: tally.hasChangedHandEdit,
      deletedNonApprovedPutKeys: tally.deletedNonApprovedPutKeys,
      putAdapterKeys: liveIndex.putAdapterKeys,
    };
  }
  return {
    state: "part-written",
    sideByKey: tally.sideByKey,
    hasHandEdit: tally.hasChangedHandEdit,
    deletedNonApprovedPutKeys: tally.deletedNonApprovedPutKeys,
    putAdapterKeys: liveIndex.putAdapterKeys,
  };
}
