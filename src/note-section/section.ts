import {
  checkpointPendingPublication,
  commitBlockEntries,
  readSectionStoreState,
} from "../shared/item-store/blocks.ts";
import type {
  BlockEntryWrite,
  StoredBlockEntry,
} from "../shared/item-store/blocks.ts";
import { sha256Canonical } from "../shared/item-store/fingerprints.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  effectiveHeaderWrites,
  provenanceFieldsFor,
} from "../shared/pending-publication-codec.ts";
import { settleSectionRead } from "../shared/pending-publication.ts";
import {
  resolveSectionCommit,
  sealForPlainBlock,
} from "../shared/section-seals.ts";
import {
  normalizePlainBlock,
  routeFromCommandIdentity,
} from "../note-surface/rules.ts";
import type {
  BlockKey,
  HeaderFieldWrite,
  ObservedBlock,
  PublishOutcome,
  PublishSectionOutcome,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionEditEntry,
  SectionHeading,
  SectionPublishRunInput,
  SectionReadOutcome,
  SectionWrite,
  SurfaceFault,
} from "../note-surface/rules.ts";
import { resolveSectionStore, sectionContextOf } from "./access.ts";
import {
  planPendingSettlement,
  preflightPendingRow,
  recordCommitStart,
} from "./pending.ts";
import type { PendingCommitPlan } from "./pending.ts";

const maxSingleLineBytes = 65_536;

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function intentKeyFor(
  commandIdentity: string,
  recordId: RecordId,
  section: SectionHeading,
  edit: readonly SectionEditEntry[],
  fields: Readonly<Record<BlockKey, string>>,
  headerFields: readonly HeaderFieldWrite[],
): string {
  const keeps: BlockKey[] = [];
  const puts: {
    readonly key: BlockKey;
    readonly plain: string;
    readonly appearance: Extract<
      SectionEditEntry,
      { readonly kind: "put" }
    >["block"]["appearance"];
  }[] = [];
  for (const entry of edit) {
    if (entry.kind === "keep") {
      keeps.push(entry.block.key);
      continue;
    }
    puts.push({
      key: entry.block.key,
      plain: normalizePlainBlock(entry.block.plain),
      appearance: entry.block.appearance,
    });
  }
  const sortedKeeps = keeps.toSorted(compareCodeUnits);
  const sortedPuts = puts.toSorted((left, right) =>
    compareCodeUnits(left.key, right.key),
  );
  const sortedFields = Object.entries(fields)
    .toSorted(([left], [right]) => compareCodeUnits(left, right))
    .map(([key, value]) => [key, value]);
  const digest = sha256Canonical({
    commandIdentity,
    recordId,
    section,
    keeps: sortedKeeps,
    puts: sortedPuts,
    fields: sortedFields,
    headerFields: effectiveHeaderWrites(headerFields),
  });
  return `v1:sha256:${digest}`;
}

export async function readSection(
  access: SectionAccess,
  recordId: RecordId,
  section: SectionHeading,
  options?: ReadOptions,
): Promise<SectionReadOutcome> {
  const noteOutcome = await access.surface.read(recordId, section, options);
  if (noteOutcome.kind === "refused") {
    return noteOutcome;
  }
  const context = sectionContextOf(access);
  if (context === null) {
    return {
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair: "Create SectionAccess through sectionAccessFor before reading.",
      },
    };
  }
  const resolved = resolveSectionStore(context, false);
  if (resolved.kind === "refused") {
    return resolved;
  }
  if (resolved.kind === "none") {
    return {
      kind: "read",
      section: {
        note: noteOutcome.note,
        entries: new Map(),
        leftNote: [],
        pending: null,
      },
    };
  }
  const storeOutcome = readSectionStoreState(
    resolved.selection,
    recordId,
    section,
  );
  if (storeOutcome.kind === "refused") {
    return {
      kind: "refused",
      fault: { kind: "unavailable", repair: storeOutcome.message },
    };
  }
  const storedEntries =
    storeOutcome.kind === "ok" ? storeOutcome.value.entries : [];
  const storedPending =
    storeOutcome.kind === "ok" ? storeOutcome.value.pending : null;
  const settled = settleSectionRead(
    noteOutcome.note,
    storedEntries,
    storedPending,
    access.surface.profile.publication,
  );
  return {
    kind: "read",
    section: {
      note: noteOutcome.note,
      entries: settled.entriesByKey,
      leftNote: settled.leftNote,
      pending: settled.pending,
    },
  };
}

function validateProvenanceFields(
  fields: Readonly<Record<BlockKey, string>>,
): SurfaceFault | null {
  for (const [key, value] of Object.entries(fields)) {
    if (value.includes("\n") || value.includes("\r")) {
      return {
        kind: "invalid-edit",
        repair: `Keep provenance fields for block "${key}" on a single line.`,
      };
    }
    if (Buffer.byteLength(value, "utf8") > maxSingleLineBytes) {
      return {
        kind: "invalid-edit",
        repair: `Keep provenance fields for block "${key}" within ${String(maxSingleLineBytes)} bytes.`,
      };
    }
  }
  return null;
}

function latestStoredByKey(
  entries: readonly StoredBlockEntry[],
): ReadonlyMap<BlockKey, StoredBlockEntry> {
  const latest = new Map<BlockKey, StoredBlockEntry>();
  for (const entry of entries) {
    const existing = latest.get(entry.blockKey);
    if (existing === undefined || entry.version > existing.version) {
      latest.set(entry.blockKey, entry);
    }
  }
  return latest;
}

function entriesWillChange(
  write: SectionWrite,
  effectiveEntries: readonly StoredBlockEntry[],
): boolean {
  const latestStored = latestStoredByKey(effectiveEntries);
  for (const entry of write.edit) {
    if (entry.kind !== "put") continue;
    const existing = write.base.entries.get(entry.block.key);
    if (existing === undefined) return true;
    const normalizedPlain = normalizePlainBlock(entry.block.plain);
    const seal = sealForPlainBlock(normalizedPlain);
    const fields = provenanceFieldsFor(write.fields, entry.block.key);
    if (existing.seal !== seal || existing.fields !== fields) {
      return true;
    }
    if (entry.block.appearance.kind === "approved") {
      const stored = latestStored.get(entry.block.key);
      if (
        stored === undefined ||
        stored.state !== "in-note" ||
        stored.plainText !== normalizedPlain
      ) {
        return true;
      }
    }
  }
  return false;
}

function buildEntryWrites(
  write: SectionWrite,
  afterBlocks: readonly ObservedBlock[],
): readonly BlockEntryWrite[] {
  const adapterKeyByBlockKey = new Map<BlockKey, string | null>();
  for (const block of afterBlocks) {
    if (!adapterKeyByBlockKey.has(block.key)) {
      adapterKeyByBlockKey.set(block.key, block.adapterKey);
    }
  }
  const puts: BlockEntryWrite[] = [];
  for (const entry of write.edit) {
    if (entry.kind !== "put") continue;
    const normalizedPlain = normalizePlainBlock(entry.block.plain);
    puts.push({
      blockKey: entry.block.key,
      seal: sealForPlainBlock(normalizedPlain),
      fields: provenanceFieldsFor(write.fields, entry.block.key),
      adapterKey: adapterKeyByBlockKey.get(entry.block.key) ?? null,
      plainText:
        entry.block.appearance.kind === "approved" ? normalizedPlain : null,
    });
  }
  return puts;
}

async function runSectionCommit(
  access: SectionAccess,
  selection: ItemStoreSelection,
  write: SectionWrite,
  intentKey: string,
  prepared: Parameters<SectionAccess["surface"]["publish"]>[0],
  pendingPlan: PendingCommitPlan,
  entriesChanged: boolean,
  run: SectionPublishRunInput,
): Promise<PublishOutcome> {
  const recordId = write.base.note.recordId;
  const section = write.base.note.section;
  const writtenAt = new Date().toISOString();
  const alreadyLandedSameIntent =
    pendingPlan.kind === "settle-landed" && pendingPlan.sameIntentKey;
  const needsWrite =
    !alreadyLandedSameIntent && (prepared.changed || entriesChanged);
  const startOutcome = recordCommitStart(
    selection,
    write,
    intentKey,
    run.operationId,
    writtenAt,
    pendingPlan,
    needsWrite,
  );
  if (!startOutcome.ok) {
    return { kind: "unconfirmed", repair: startOutcome.fault.repair };
  }
  const resumeStepState = startOutcome.resumeStepState;
  if (alreadyLandedSameIntent) {
    return { kind: "unchanged", after: write.base.note };
  }
  const publishOutcome = await access.surface.publish(prepared, {
    operationId: run.operationId,
    commandIdentity: write.commandIdentity,
    signal: run.signal ?? new AbortController().signal,
    resume: resumeStepState,
    checkpoint: (stepState) => {
      if (Buffer.byteLength(stepState, "utf8") > maxSingleLineBytes) {
        return Promise.reject(
          new Error(
            `Step state exceeds ${String(maxSingleLineBytes)} bytes for "${recordId}" / "${section}".`,
          ),
        );
      }
      checkpointPendingPublication(
        selection,
        recordId,
        section,
        run.operationId,
        stepState,
      );
      return Promise.resolve();
    },
  });
  if (publishOutcome.kind === "unconfirmed") {
    return publishOutcome;
  }
  if (!needsWrite) {
    return publishOutcome;
  }
  commitBlockEntries(selection, {
    recordId,
    section,
    operationId: run.operationId,
    route: routeFromCommandIdentity(write.commandIdentity),
    writtenAt,
    puts: buildEntryWrites(write, publishOutcome.after.blocks),
    resolveLeftNoteKeys:
      pendingPlan.kind === "resume" && pendingPlan.resolveLeftNoteKeys !== null
        ? pendingPlan.resolveLeftNoteKeys
        : (storedEntries) =>
            resolveSectionCommit(
              write.base.note.blocks,
              write.edit,
              storedEntries,
            ).leftNoteEntryKeys,
  });
  if (publishOutcome.kind === "unchanged" && entriesChanged) {
    return { kind: "written", after: publishOutcome.after };
  }
  return publishOutcome;
}

export function publishSection(
  access: SectionAccess,
  write: SectionWrite,
): PublishSectionOutcome {
  const fieldsFault = validateProvenanceFields(write.fields);
  if (fieldsFault !== null) {
    return { kind: "refused", fault: fieldsFault };
  }
  const context = sectionContextOf(access);
  if (context === null) {
    return {
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair:
          "Create SectionAccess through sectionAccessFor before publishing.",
      },
    };
  }
  const resolved = resolveSectionStore(context, true);
  if (resolved.kind === "refused") {
    return resolved;
  }
  if (resolved.kind === "none") {
    return {
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair:
          "Enable ingestion on WikiCoreOptions before writing sealed section blocks.",
      },
    };
  }
  const intentKey = intentKeyFor(
    write.commandIdentity,
    write.base.note.recordId,
    write.base.note.section,
    write.edit,
    write.fields,
    write.headerFields,
  );
  const preparedOutcome = access.surface.prepare({
    base: write.base.note,
    edit: write.edit,
    headerFields: write.headerFields,
    privacy: write.privacy,
    intentKey,
    commandIdentity: write.commandIdentity,
  });
  if (preparedOutcome.kind === "refused") {
    return preparedOutcome;
  }
  const pendingPlan = planPendingSettlement(
    access,
    resolved.selection,
    write,
    intentKey,
  );
  if (!pendingPlan.ok) {
    return { kind: "refused", fault: pendingPlan.fault };
  }
  const prepared = preparedOutcome.prepared;
  const entriesChanged = entriesWillChange(write, pendingPlan.effectiveEntries);
  return {
    kind: "ready",
    publication: {
      intentKey,
      prepared,
      preflight: async (signal?: AbortSignal) => {
        const pendingFault = preflightPendingRow(
          resolved.selection,
          write,
          pendingPlan.plan.expectedPending,
        );
        if (pendingFault !== null) {
          return { kind: "refused" as const, fault: pendingFault };
        }
        return access.surface.preflight(prepared, signal);
      },
      commit: (run: SectionPublishRunInput) =>
        runSectionCommit(
          access,
          resolved.selection,
          write,
          intentKey,
          prepared,
          pendingPlan.plan,
          entriesChanged,
          run,
        ),
    },
  };
}
