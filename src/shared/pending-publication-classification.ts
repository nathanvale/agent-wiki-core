import type {
  BlockKey,
  NoteRead,
  ObservedBlock,
  PendingPublication,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import {
  headerMatchesTarget,
  pendingBlockStateOf,
  pendingBlockStatesEqual,
} from "./pending-publication-codec.ts";
import type {
  PendingBlockState,
  PendingTargetBlock,
  PendingTargetPayload,
} from "./pending-publication-codec.ts";

export type BlockSide = "both" | "base" | "target" | "hand";

export type PendingClassification = {
  readonly state: PendingPublication["state"];
  readonly sideByKey: ReadonlyMap<BlockKey, BlockSide>;
  readonly hasHandEdit: boolean;
};

type SideTally = {
  readonly sideByKey: ReadonlyMap<BlockKey, BlockSide>;
  readonly hasBaseOnly: boolean;
  readonly hasTargetOnly: boolean;
  readonly hasBlockChanges: boolean;
  readonly hasHandEdit: boolean;
  readonly hasChangedHandEdit: boolean;
  readonly hasMissingApproved: boolean;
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

function isMissingApprovedTarget(
  targetEntry: PendingTargetBlock | undefined,
  liveState: PendingBlockState | null,
): boolean {
  return (
    targetEntry !== undefined &&
    targetEntry.kind === "put" &&
    targetEntry.appearance.kind === "approved" &&
    liveState === null
  );
}

type BlockEvaluation = {
  readonly side: BlockSide;
  readonly changed: boolean;
  readonly missingApproved: boolean;
  readonly handEdit: boolean;
};

function evaluateBlockKey(
  key: BlockKey,
  live: {
    readonly byKey: ReadonlyMap<BlockKey, PendingBlockState>;
    readonly duplicates: ReadonlySet<BlockKey>;
  },
  baseByKey: ReadonlyMap<BlockKey, PendingBlockState>,
  targetByKey: ReadonlyMap<BlockKey, PendingTargetBlock>,
): BlockEvaluation {
  const baseState = baseByKey.get(key) ?? null;
  const targetEntry = targetByKey.get(key);
  const targetState = targetBlockStateOf(targetEntry);
  const liveState = live.byKey.get(key) ?? null;
  const changed = !pendingBlockStatesEqual(baseState, targetState);
  const missingApproved = isMissingApprovedTarget(targetEntry, liveState);
  const side = sideForBlock(
    live.duplicates.has(key),
    liveState,
    baseState,
    targetState,
  );
  return {
    side,
    changed,
    missingApproved,
    handEdit: side === "hand" && !missingApproved,
  };
}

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
  let hasBlockChanges = false;
  let hasHandEdit = false;
  let hasChangedHandEdit = false;
  let hasMissingApproved = false;

  for (const key of allKeys) {
    const result = evaluateBlockKey(key, live, baseByKey, targetByKey);
    sideByKey.set(key, result.side);
    hasBaseOnly ||= result.side === "base";
    hasTargetOnly ||= result.side === "target";
    hasBlockChanges ||= result.changed;
    hasMissingApproved ||= result.missingApproved;
    hasHandEdit ||= result.handEdit;
    hasChangedHandEdit ||= result.handEdit && result.changed;
  }
  return {
    sideByKey,
    hasBaseOnly,
    hasTargetOnly,
    hasBlockChanges,
    hasHandEdit,
    hasChangedHandEdit,
    hasMissingApproved,
  };
}

export function classifyPendingState(
  note: NoteRead,
  baseBlocks: readonly PendingBlockState[],
  targetPayload: PendingTargetPayload,
  stepState: string | null,
  publicationProfile: SurfaceProfile["publication"],
): PendingClassification {
  const live = indexLiveBlocks(note.blocks);
  const baseByKey = new Map<BlockKey, PendingBlockState>(
    baseBlocks.map((block) => [block.key, block]),
  );
  const targetByKey = new Map<BlockKey, PendingTargetBlock>(
    targetPayload.blocks.map((block) => [block.key, block]),
  );
  const tally = tallyBlockSides(live, baseByKey, targetByKey);
  const hasStepProgress = stepState !== null;

  if (tally.hasMissingApproved || (tally.hasBaseOnly && tally.hasTargetOnly)) {
    return {
      state: "part-written",
      sideByKey: tally.sideByKey,
      hasHandEdit: tally.hasHandEdit,
    };
  }
  if (!tally.hasTargetOnly) {
    const ambiguousChangedHandEdit =
      tally.hasChangedHandEdit &&
      (!tally.hasBaseOnly ||
        publicationProfile === "recoverable-steps" ||
        hasStepProgress);
    const revertedAfterStep = hasStepProgress && tally.hasBlockChanges;
    return {
      state:
        ambiguousChangedHandEdit || revertedAfterStep
          ? "part-written"
          : "never-started",
      sideByKey: tally.sideByKey,
      hasHandEdit: tally.hasHandEdit,
    };
  }
  const headerOk =
    publicationProfile !== "recoverable-steps" ||
    headerMatchesTarget(note.context.headerFields, targetPayload.headerFields);
  return {
    state: headerOk ? "landed" : "part-written",
    sideByKey: tally.sideByKey,
    hasHandEdit: tally.hasHandEdit,
  };
}
