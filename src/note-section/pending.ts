import {
  readSectionStoreState,
  settleAndRecordPendingPublication,
  storedPendingPublicationsEqual,
} from "../shared/item-store/blocks.ts";
import type {
  CommitBlockEntriesInput,
  StoredBlockEntry,
  StoredPendingPublication,
} from "../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  baseBlocksJsonFor,
  effectiveHeaderWrites,
  parseTargetPayload,
  pendingRepairFor,
  provenanceFieldsFor,
  targetBlocksJsonFor,
} from "../shared/pending-publication-codec.ts";
import { settleSectionRead } from "../shared/pending-publication.ts";
import { sealForPlainBlock } from "../shared/section-seals.ts";
import { normalizePlainBlock } from "../note-surface/rules.ts";
import type {
  BlockKey,
  SectionAccess,
  SectionWrite,
  SurfaceFault,
} from "../note-surface/rules.ts";

export type PendingCommitPlan =
  | {
      readonly kind: "none";
      readonly expectedPending: StoredPendingPublication | null;
    }
  | {
      readonly kind: "drop-never-started";
      readonly expectedPending: StoredPendingPublication;
    }
  | {
      readonly kind: "settle-landed";
      readonly expectedPending: StoredPendingPublication;
      readonly landedCommitInput: CommitBlockEntriesInput;
      readonly sameIntentKey: boolean;
    }
  | {
      readonly kind: "resume";
      readonly expectedPending: StoredPendingPublication;
      readonly stepState: string | null;
      readonly resolveLeftNoteKeys:
        | ((storedEntries: readonly StoredBlockEntry[]) => readonly BlockKey[])
        | null;
    };

export type CommitStartOutcome =
  | { readonly ok: true; readonly resumeStepState: string | null }
  | { readonly ok: false; readonly fault: SurfaceFault };

function pendingChangedFault(
  currentPending: StoredPendingPublication | null,
  fallbackCommandIdentity: string,
): SurfaceFault {
  return {
    kind: "pending-publication",
    repair: pendingRepairFor(
      currentPending?.commandIdentity ?? fallbackCommandIdentity,
      false,
    ),
  };
}

export function preflightPendingRow(
  selection: ItemStoreSelection,
  write: SectionWrite,
  expectedPending: StoredPendingPublication | null,
): SurfaceFault | null {
  const storeOutcome = readSectionStoreState(
    selection,
    write.base.note.recordId,
    write.base.note.section,
  );
  if (storeOutcome.kind === "refused") {
    return { kind: "unavailable", repair: storeOutcome.message };
  }
  const currentPending =
    storeOutcome.kind === "ok" ? storeOutcome.value.pending : null;
  if (!storedPendingPublicationsEqual(currentPending, expectedPending)) {
    return pendingChangedFault(currentPending, write.commandIdentity);
  }
  return null;
}

function matchesWriteWithAbsentKeeps(
  storedPending: StoredPendingPublication,
  write: SectionWrite,
): boolean {
  if (storedPending.commandIdentity !== write.commandIdentity) return false;
  const payload = parseTargetPayload(storedPending.targetBlocksJson);
  const pendingPuts = payload.blocks.filter((block) => block.kind === "put");
  const writePuts = write.edit.filter((entry) => entry.kind === "put");
  if (pendingPuts.length !== writePuts.length) return false;
  const writePutByKey = new Map(
    writePuts.map((entry) => [entry.block.key, entry.block]),
  );
  for (const put of pendingPuts) {
    const candidate = writePutByKey.get(put.key);
    if (candidate === undefined) return false;
    const normalized = normalizePlainBlock(candidate.plain);
    if (
      sealForPlainBlock(normalized) !== put.seal ||
      provenanceFieldsFor(write.fields, put.key) !== put.fields ||
      candidate.appearance.kind !== put.appearance.kind
    ) {
      return false;
    }
  }
  const pendingHeaders = effectiveHeaderWrites(payload.headerFields);
  const writeHeaders = effectiveHeaderWrites(write.headerFields);
  if (JSON.stringify(pendingHeaders) !== JSON.stringify(writeHeaders)) {
    return false;
  }
  const liveKeys = new Set(write.base.note.blocks.map((block) => block.key));
  const writeKeepKeys = new Set(
    write.edit
      .filter((entry) => entry.kind === "keep")
      .map((entry) => entry.block.key),
  );
  for (const block of payload.blocks) {
    if (block.kind !== "keep") continue;
    if (!writeKeepKeys.has(block.key) && liveKeys.has(block.key)) {
      return false;
    }
  }
  return true;
}

function planSettledPending(
  settled: ReturnType<typeof settleSectionRead>,
  storedPending: StoredPendingPublication,
  write: SectionWrite,
  intentKey: string,
):
  | {
      readonly ok: true;
      readonly plan: PendingCommitPlan;
      readonly effectiveEntries: readonly StoredBlockEntry[];
    }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  if (settled.pending === null) {
    return {
      ok: true,
      plan: { kind: "none", expectedPending: storedPending },
      effectiveEntries: settled.effectiveEntries,
    };
  }
  const sameIntentKey =
    settled.pending.intentKey === intentKey ||
    matchesWriteWithAbsentKeeps(storedPending, write);
  if (settled.pending.state === "part-written") {
    if (!sameIntentKey || settled.hasHandEditInPending) {
      return {
        ok: false,
        fault: {
          kind: "pending-publication",
          repair: settled.pending.repair,
        },
      };
    }
    return {
      ok: true,
      plan: {
        kind: "resume",
        expectedPending: storedPending,
        stepState: storedPending.stepState,
        resolveLeftNoteKeys: settled.resolvePendingLeftNoteKeys,
      },
      effectiveEntries: settled.effectiveEntries,
    };
  }
  if (sameIntentKey && settled.hasHandEditInPending) {
    return {
      ok: false,
      fault: {
        kind: "pending-publication",
        repair: settled.pending.repair,
      },
    };
  }
  if (
    settled.pending.state === "landed" &&
    settled.landedCommitInput !== null
  ) {
    return {
      ok: true,
      plan: {
        kind: "settle-landed",
        expectedPending: storedPending,
        landedCommitInput: settled.landedCommitInput,
        sameIntentKey,
      },
      effectiveEntries: settled.effectiveEntries,
    };
  }
  return {
    ok: true,
    plan: { kind: "drop-never-started", expectedPending: storedPending },
    effectiveEntries: settled.effectiveEntries,
  };
}

export function planPendingSettlement(
  access: SectionAccess,
  selection: ItemStoreSelection,
  write: SectionWrite,
  intentKey: string,
):
  | {
      readonly ok: true;
      readonly plan: PendingCommitPlan;
      readonly effectiveEntries: readonly StoredBlockEntry[];
    }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  const storeOutcome = readSectionStoreState(
    selection,
    write.base.note.recordId,
    write.base.note.section,
  );
  if (storeOutcome.kind === "refused") {
    return {
      ok: false,
      fault: { kind: "unavailable", repair: storeOutcome.message },
    };
  }
  const storedEntries =
    storeOutcome.kind === "ok" ? storeOutcome.value.entries : [];
  const storedPending =
    storeOutcome.kind === "ok" ? storeOutcome.value.pending : null;
  if (write.base.pending === null && storedPending !== null) {
    return {
      ok: false,
      fault: pendingChangedFault(storedPending, write.commandIdentity),
    };
  }
  if (write.base.pending === null || storedPending === null) {
    return {
      ok: true,
      plan: { kind: "none", expectedPending: storedPending },
      effectiveEntries: storedEntries,
    };
  }
  const settled = settleSectionRead(
    write.base.note,
    storedEntries,
    storedPending,
    access.surface.profile.publication,
  );
  return planSettledPending(settled, storedPending, write, intentKey);
}

function runSettleAndRecord(
  selection: ItemStoreSelection,
  commandIdentity: string,
  input: Parameters<typeof settleAndRecordPendingPublication>[1],
  resumeStepState: string | null,
): CommitStartOutcome {
  const outcome = settleAndRecordPendingPublication(selection, input);
  if (!outcome.ok) {
    return {
      ok: false,
      fault: pendingChangedFault(outcome.currentPending, commandIdentity),
    };
  }
  return { ok: true, resumeStepState };
}

export function recordCommitStart(
  selection: ItemStoreSelection,
  write: SectionWrite,
  intentKey: string,
  operationId: string,
  writtenAt: string,
  pendingPlan: PendingCommitPlan,
  needsWrite: boolean,
): CommitStartOutcome {
  const recordId = write.base.note.recordId;
  const section = write.base.note.section;
  if (pendingPlan.kind === "resume") {
    return runSettleAndRecord(
      selection,
      write.commandIdentity,
      {
        recordId,
        section,
        expectedPending: pendingPlan.expectedPending,
        resumeOperationId: operationId,
      },
      pendingPlan.stepState,
    );
  }
  const nextPending: StoredPendingPublication | undefined = needsWrite
    ? {
        recordId,
        section,
        intentKey,
        commandIdentity: write.commandIdentity,
        operationId,
        baseBlocksJson: baseBlocksJsonFor(write.base.note.blocks),
        targetBlocksJson: targetBlocksJsonFor(
          write.edit,
          write.fields,
          write.headerFields,
          writtenAt,
          write.base.note.blocks,
        ),
        stepState: null,
      }
    : undefined;
  const nextPatch = nextPending === undefined ? {} : { nextPending };
  if (pendingPlan.kind === "settle-landed") {
    return runSettleAndRecord(
      selection,
      write.commandIdentity,
      {
        recordId,
        section,
        expectedPending: pendingPlan.expectedPending,
        settleLanded: pendingPlan.landedCommitInput,
        ...nextPatch,
      },
      null,
    );
  }
  if (pendingPlan.kind === "drop-never-started") {
    return runSettleAndRecord(
      selection,
      write.commandIdentity,
      {
        recordId,
        section,
        expectedPending: pendingPlan.expectedPending,
        dropPending: true,
        ...nextPatch,
      },
      null,
    );
  }
  if (nextPending !== undefined) {
    return runSettleAndRecord(
      selection,
      write.commandIdentity,
      {
        recordId,
        section,
        expectedPending: pendingPlan.expectedPending,
        nextPending,
      },
      null,
    );
  }
  return { ok: true, resumeStepState: null };
}
