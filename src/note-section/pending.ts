import {
  readSectionStoreState,
  settleAndRecordPendingPublication,
} from "../shared/item-store/blocks.ts";
import type {
  CommitBlockEntriesInput,
  StoredBlockEntry,
  StoredPendingPublication,
} from "../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  baseBlocksJsonFor,
  targetBlocksJsonFor,
} from "../shared/pending-publication-codec.ts";
import { settleSectionRead } from "../shared/pending-publication.ts";
import type {
  BlockKey,
  SectionAccess,
  SectionWrite,
  SurfaceFault,
} from "../note-surface/rules.ts";

export type PendingCommitPlan =
  | { readonly kind: "none" }
  | { readonly kind: "drop-never-started" }
  | {
      readonly kind: "settle-landed";
      readonly landedCommitInput: CommitBlockEntriesInput;
      readonly sameIntentKey: boolean;
    }
  | {
      readonly kind: "resume";
      readonly stepState: string | null;
      readonly resolveLeftNoteKeys:
        | ((storedEntries: readonly StoredBlockEntry[]) => readonly BlockKey[])
        | null;
    };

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
  if (write.base.pending === null || storedPending === null) {
    return {
      ok: true,
      plan: { kind: "none" },
      effectiveEntries: storedEntries,
    };
  }
  const settled = settleSectionRead(
    write.base.note,
    storedEntries,
    storedPending,
    access.surface.profile.publication,
  );
  if (settled.pending === null) {
    return {
      ok: true,
      plan: { kind: "none" },
      effectiveEntries: settled.effectiveEntries,
    };
  }
  const sameIntentKey = settled.pending.intentKey === intentKey;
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
        landedCommitInput: settled.landedCommitInput,
        sameIntentKey,
      },
      effectiveEntries: settled.effectiveEntries,
    };
  }
  return {
    ok: true,
    plan: { kind: "drop-never-started" },
    effectiveEntries: settled.effectiveEntries,
  };
}

export function recordCommitStart(
  selection: ItemStoreSelection,
  write: SectionWrite,
  intentKey: string,
  operationId: string,
  writtenAt: string,
  pendingPlan: PendingCommitPlan,
  needsWrite: boolean,
): string | null {
  const recordId = write.base.note.recordId;
  const section = write.base.note.section;
  if (pendingPlan.kind === "resume") {
    settleAndRecordPendingPublication(selection, {
      recordId,
      section,
      resumeOperationId: operationId,
    });
    return pendingPlan.stepState;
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
  if (pendingPlan.kind === "settle-landed") {
    settleAndRecordPendingPublication(selection, {
      recordId,
      section,
      settleLanded: pendingPlan.landedCommitInput,
      ...(nextPending === undefined ? {} : { nextPending }),
    });
    return null;
  }
  if (pendingPlan.kind === "drop-never-started") {
    settleAndRecordPendingPublication(selection, {
      recordId,
      section,
      dropPending: true,
      ...(nextPending === undefined ? {} : { nextPending }),
    });
    return null;
  }
  if (nextPending !== undefined) {
    settleAndRecordPendingPublication(selection, {
      recordId,
      section,
      nextPending,
    });
  }
  return null;
}
