import { readClock } from "../shared/clock/rules.ts";
import {
  checkpointPendingPublication,
  commitBlockEntries,
  deletePendingPublication,
  recordPendingPublication,
} from "../shared/item-store/blocks.ts";
import type { BlockEntryWrite } from "../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  resolveSectionCommit,
  sealForSealedText,
  sealOfBlock,
} from "../shared/section-seals.ts";
import {
  pendingTargetsJson,
  readPendingTargets,
  targetHeaderValues,
} from "../shared/section-settle.ts";
import type {
  PendingTargets,
  SettleOutcome,
} from "../shared/section-settle.ts";
import { normalizePlainBlock } from "../note-surface/rules.ts";
import type {
  BlockKey,
  NoteSurface,
  ObservedBlock,
  PreparedPublication,
  PublishOutcome,
  SectionPublishRunInput,
  SectionWrite,
  SurfaceFault,
} from "../note-surface/rules.ts";

export const maxSingleLineBytes = 65_536;

type SectionCommit = {
  readonly surface: NoteSurface;
  readonly selection: ItemStoreSelection;
  readonly write: SectionWrite;
  readonly intentKey: string;
  readonly prepared: PreparedPublication;
  readonly settle: SettleOutcome | null;
  readonly leftNoteKeys: readonly BlockKey[];
  readonly clock?: () => Date;
};

function routeFromCommandIdentity(commandIdentity: string): string {
  const parts = commandIdentity.split(".");
  return parts.length > 1 ? parts.slice(1).join(" ") : commandIdentity;
}

export function preparedSealFor(
  prepared: PreparedPublication,
  key: BlockKey,
): string | null {
  const target = prepared.targetSealedTexts.find(
    (candidate) => candidate.key === key,
  );
  return target === undefined ? null : sealForSealedText(target.sealedText);
}

function baseBlocksJsonFor(blocks: readonly ObservedBlock[]): string {
  return JSON.stringify(
    blocks.map((block) => ({
      key: block.key,
      seal: sealOfBlock(block),
      titleNote:
        block.appearance.kind === "callout" ? block.appearance.titleNote : null,
    })),
  );
}

function provenanceFieldsFor(
  fields: Readonly<Record<BlockKey, string>>,
  key: BlockKey,
): string {
  return Object.hasOwn(fields, key) ? (fields[key] ?? "") : "";
}

function buildEntryWrites(
  write: SectionWrite,
  afterBlocks: readonly ObservedBlock[],
  prepared: PreparedPublication,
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
    const seal = preparedSealFor(prepared, entry.block.key);
    if (seal === null) continue;
    puts.push({
      blockKey: entry.block.key,
      seal,
      fields: provenanceFieldsFor(write.fields, entry.block.key),
      adapterKey: adapterKeyByBlockKey.get(entry.block.key) ?? null,
      plainText:
        entry.block.appearance.kind === "approved"
          ? normalizePlainBlock(entry.block.plain)
          : null,
    });
  }
  return puts;
}

async function settleBeforeWriting(commit: SectionCommit): Promise<void> {
  const decision = commit.settle;
  if (decision === null) return;
  const { row } = decision;
  const targets = readPendingTargets(row.targetBlocksJson);
  if (decision.landed && targets !== null) {
    commitBlockEntries(commit.selection, {
      recordId: row.recordId,
      section: row.section,
      operationId: row.operationId,
      route: targets.route,
      writtenAt: targets.writtenAt,
      puts: targets.puts,
      resolveLeftNoteKeys: () => targets.leftNoteKeys,
    });
    return;
  }
  const savedName = row.stepState ?? targets?.savedName ?? null;
  if (savedName !== null) {
    await commit.surface.removeSavedFile(savedName);
  }
  deletePendingPublication(
    commit.selection,
    row.recordId,
    row.section,
    row.operationId,
  );
}

function checkpointFor(
  commit: SectionCommit,
  operationId: string,
): (stepState: string) => Promise<void> {
  const { recordId, section } = commit.write.base.note;
  return (stepState) => {
    if (Buffer.byteLength(stepState, "utf8") > maxSingleLineBytes) {
      return Promise.reject(
        new Error(
          `Step state exceeds ${String(maxSingleLineBytes)} bytes for "${recordId}" / "${section}". Repair: shorten the operation ID or note path so the saved name fits within ${String(maxSingleLineBytes)} bytes, then retry publish.`,
        ),
      );
    }
    checkpointPendingPublication(
      commit.selection,
      recordId,
      section,
      operationId,
      stepState,
    );
    return Promise.resolve();
  };
}

function recordRow(
  commit: SectionCommit,
  run: SectionPublishRunInput,
  targets: PendingTargets,
): void {
  const { write } = commit;
  recordPendingPublication(commit.selection, {
    recordId: write.base.note.recordId,
    section: write.base.note.section,
    intentKey: commit.intentKey,
    commandIdentity: write.commandIdentity,
    operationId: run.operationId,
    baseBlocksJson: baseBlocksJsonFor(write.base.note.blocks),
    targetBlocksJson: pendingTargetsJson(targets),
    stepState: null,
  });
}

type ResolvedWrittenAt =
  | { readonly ok: true; readonly writtenAt: string }
  | { readonly ok: false; readonly fault: SurfaceFault };

function resolveWrittenAt(
  commit: SectionCommit,
  run: SectionPublishRunInput,
): ResolvedWrittenAt {
  if (run.writtenAt !== undefined) {
    return { ok: true, writtenAt: run.writtenAt };
  }
  const clockOutcome = readClock(commit.clock, "ingestion.clock");
  if (!clockOutcome.ok) {
    return {
      ok: false,
      fault: { kind: "unavailable", repair: clockOutcome.message },
    };
  }
  return { ok: true, writtenAt: clockOutcome.now.toISOString() };
}

export async function runSectionCommit(
  commit: SectionCommit,
  run: SectionPublishRunInput,
): Promise<PublishOutcome> {
  const writtenAtOutcome = resolveWrittenAt(commit, run);
  if (!writtenAtOutcome.ok) {
    return { kind: "refused", fault: writtenAtOutcome.fault };
  }
  await settleBeforeWriting(commit);
  const { write, prepared } = commit;
  const { recordId, section } = write.base.note;
  const savedName =
    commit.surface.savedNameFor?.(prepared, run.operationId) ?? null;
  const targets: PendingTargets = {
    writtenAt: writtenAtOutcome.writtenAt,
    route: routeFromCommandIdentity(write.commandIdentity),
    puts: buildEntryWrites(write, [], prepared),
    leftNoteKeys: commit.leftNoteKeys,
    headerValues: targetHeaderValues(write.headerFields),
    ...(savedName === null ? {} : { savedName }),
  };
  if (prepared.changed) recordRow(commit, run, targets);
  const publishOutcome = await commit.surface.publish(prepared, {
    operationId: run.operationId,
    commandIdentity: write.commandIdentity,
    signal: run.signal ?? new AbortController().signal,
    resume: null,
    checkpoint: checkpointFor(commit, run.operationId),
  });
  if (
    publishOutcome.kind === "unconfirmed" ||
    publishOutcome.kind === "refused"
  ) {
    return publishOutcome;
  }
  commitBlockEntries(commit.selection, {
    recordId,
    section,
    operationId: run.operationId,
    route: targets.route,
    writtenAt: targets.writtenAt,
    puts: buildEntryWrites(write, publishOutcome.after.blocks, prepared),
    resolveLeftNoteKeys: (storedEntries) =>
      resolveSectionCommit(write.base.note.blocks, write.edit, storedEntries)
        .leftNoteEntryKeys,
  });
  return publishOutcome;
}
