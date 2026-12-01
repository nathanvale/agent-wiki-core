import { createHash } from "node:crypto";
import { planHeaderFieldWrites } from "../note-contract/header-write/rules.ts";
import {
  readArchetypeExtras,
  readFamilyTable,
} from "../shared/family-table.ts";
import {
  checkpointPendingPublication,
  commitBlockEntries,
  readSectionStoreState,
  recordPendingPublication,
} from "../shared/item-store/blocks.ts";
import type {
  BlockEntryWrite,
  StoredBlockEntry,
} from "../shared/item-store/blocks.ts";
import { sha256Canonical } from "../shared/item-store/fingerprints.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  normalizePlainBlock,
  titleNoteForAppearance,
} from "../note-surface/rules.ts";
import type {
  BlockEntry,
  BlockKey,
  HeaderFieldWrite,
  ObservedBlock,
  PlainBlock,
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

const maxSingleLineBytes = 65_536;

function sealForPlainBlock(plain: PlainBlock): string {
  const normalized = normalizePlainBlock(plain);
  const digest = createHash("sha256").update(normalized, "utf8").digest("hex");
  return `v1:sha256:${digest}`;
}

function routeFromCommandIdentity(commandIdentity: string): string {
  const parts = commandIdentity.split(".");
  return parts.length > 1 ? parts.slice(1).join(" ") : commandIdentity;
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function canonicalEditEntry(entry: SectionEditEntry): Record<string, unknown> {
  if (entry.kind === "keep") {
    return {
      kind: "keep",
      key: entry.block.key,
      plain: entry.block.plain,
      adapterKey: entry.block.adapterKey,
      appearance: entry.block.appearance,
    };
  }
  return {
    kind: "put",
    key: entry.block.key,
    plain: entry.block.plain,
    appearance: entry.block.appearance,
  };
}

export function intentKeyFor(
  commandIdentity: string,
  recordId: RecordId,
  section: SectionHeading,
  edit: readonly SectionEditEntry[],
  fields: Readonly<Record<BlockKey, string>>,
  headerFields: readonly HeaderFieldWrite[],
): string {
  const sortedFields = Object.entries(fields)
    .toSorted(([left], [right]) => compareCodeUnits(left, right))
    .map(([key, value]) => [key, value]);
  const digest = sha256Canonical({
    commandIdentity,
    recordId,
    section,
    edit: edit.map(canonicalEditEntry),
    fields: sortedFields,
    headerFields: headerFields.map((field) => ({
      name: field.name,
      value: field.value,
    })),
  });
  return `v1:sha256:${digest}`;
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

function inForceEntriesFrom(
  storedEntries: readonly StoredBlockEntry[],
): readonly StoredBlockEntry[] {
  const latestByKey = new Map<BlockKey, StoredBlockEntry>();
  for (const entry of storedEntries) {
    const existing = latestByKey.get(entry.blockKey);
    if (existing === undefined || entry.version > existing.version) {
      latestByKey.set(entry.blockKey, entry);
    }
  }
  return [...latestByKey.values()].filter((entry) => entry.state === "in-note");
}

function joinLiveEntries(
  blocks: readonly ObservedBlock[],
  storedEntries: readonly StoredBlockEntry[],
): ReadonlyMap<BlockKey, BlockEntry> {
  const inForce = inForceEntriesFrom(storedEntries);
  const byAdapterKey = new Map<string, StoredBlockEntry>();
  const byBlockKey = new Map<BlockKey, StoredBlockEntry>();
  for (const stored of inForce) {
    byBlockKey.set(stored.blockKey, stored);
    if (stored.adapterKey !== null) {
      byAdapterKey.set(stored.adapterKey, stored);
    }
  }
  const claimed = new Set<StoredBlockEntry>();
  const matchedBlocks = new Set<ObservedBlock>();
  const joined = new Map<BlockKey, BlockEntry>();
  for (const block of blocks) {
    if (block.adapterKey === null) continue;
    const matched = byAdapterKey.get(block.adapterKey);
    if (matched !== undefined && !claimed.has(matched)) {
      claimed.add(matched);
      matchedBlocks.add(block);
      joined.set(block.key, toBlockEntry(matched));
    }
  }
  for (const block of blocks) {
    if (matchedBlocks.has(block)) continue;
    const matched = byBlockKey.get(block.key);
    if (matched !== undefined && !claimed.has(matched)) {
      claimed.add(matched);
      joined.set(block.key, toBlockEntry(matched));
    }
  }
  return joined;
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
  return {
    kind: "read",
    section: {
      note: noteOutcome.note,
      entries: joinLiveEntries(noteOutcome.note.blocks, storedEntries),
      leftNote: [],
      pending: null,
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

function baseBlocksJsonFor(blocks: readonly ObservedBlock[]): string {
  return JSON.stringify(
    blocks.map((block) => ({
      key: block.key,
      seal: block.plain === null ? null : sealForPlainBlock(block.plain),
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

function targetBlocksJsonFor(write: SectionWrite): string {
  return JSON.stringify(
    write.edit.map((entry) => {
      if (entry.kind === "keep") {
        return {
          kind: "keep",
          key: entry.block.key,
          seal:
            entry.block.plain === null
              ? null
              : sealForPlainBlock(entry.block.plain),
          titleNote:
            entry.block.appearance.kind === "callout"
              ? entry.block.appearance.titleNote
              : null,
        };
      }
      const normalizedPlain = normalizePlainBlock(entry.block.plain);
      return {
        kind: "put",
        key: entry.block.key,
        seal: sealForPlainBlock(normalizedPlain),
        titleNote: titleNoteForAppearance(entry.block.appearance),
        fields: provenanceFieldsFor(write.fields, entry.block.key),
        appearance: entry.block.appearance,
        plainText:
          entry.block.appearance.kind === "approved" ? normalizedPlain : null,
      };
    }),
  );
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
  run: SectionPublishRunInput,
): Promise<PublishOutcome> {
  const recordId = write.base.note.recordId;
  const section = write.base.note.section;
  recordPendingPublication(selection, {
    recordId,
    section,
    intentKey,
    commandIdentity: write.commandIdentity,
    operationId: run.operationId,
    baseBlocksJson: baseBlocksJsonFor(write.base.note.blocks),
    targetBlocksJson: targetBlocksJsonFor(write),
    stepState: null,
  });
  const publishOutcome = await access.surface.publish(prepared, {
    operationId: run.operationId,
    commandIdentity: write.commandIdentity,
    signal: run.signal ?? new AbortController().signal,
    resume: null,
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
  commitBlockEntries(selection, {
    recordId,
    section,
    operationId: run.operationId,
    route: routeFromCommandIdentity(write.commandIdentity),
    writtenAt: new Date().toISOString(),
    puts: buildEntryWrites(write, publishOutcome.after.blocks),
  });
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
  if (write.headerFields.length > 0) {
    const loadedTable = readFamilyTable(context.wikiRoot);
    if (loadedTable.ok) {
      const loadedExtras = readArchetypeExtras(context.wikiRoot);
      const headerPlan = planHeaderFieldWrites({
        notePath: write.base.note.location.label,
        baseHeaderFields: write.base.note.context.headerFields,
        writes: write.headerFields,
        commandIdentity: write.commandIdentity,
        table: loadedTable.table,
        archetypeExtras: loadedExtras.ok ? loadedExtras.table : null,
      });
      if (!headerPlan.ok) {
        return {
          kind: "refused",
          fault: {
            kind: "invalid-edit",
            repair: headerPlan.refusal.repair,
          },
        };
      }
    }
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
  const prepared = preparedOutcome.prepared;
  return {
    kind: "ready",
    publication: {
      intentKey,
      prepared,
      preflight: (signal?: AbortSignal) =>
        access.surface.preflight(prepared, signal),
      commit: (run: SectionPublishRunInput) =>
        runSectionCommit(
          access,
          resolved.selection,
          write,
          intentKey,
          prepared,
          run,
        ),
    },
  };
}
