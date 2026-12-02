import {
  checkpointPendingPublication,
  commitBlockEntries,
  readSectionStoreState,
  recordPendingPublication,
} from "../shared/item-store/blocks.ts";
import type { BlockEntryWrite } from "../shared/item-store/blocks.ts";
import { sha256Canonical } from "../shared/item-store/fingerprints.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  matchLiveBlocksToEntries,
  resolveSectionCommit,
  sealForSealedText,
  sealOfBlock,
} from "../shared/section-seals.ts";
import {
  normalizePlainBlock,
  titleNoteForAppearance,
} from "../note-surface/rules.ts";
import type {
  BlockKey,
  HeaderFieldWrite,
  NoteRead,
  ObservedBlock,
  PreparedPublication,
  PrepareInput,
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
import { editPreconditionFault } from "./edit-precondition.ts";
import {
  familyTableOrFault,
  resolveSectionStore,
  sectionContextOf,
} from "./access.ts";

const maxSingleLineBytes = 65_536;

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
  if (context.mountFault !== null) {
    return { kind: "refused", fault: context.mountFault };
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
  const matched = matchLiveBlocksToEntries(
    noteOutcome.note.blocks,
    storedEntries,
  );
  return {
    kind: "read",
    section: {
      note: noteOutcome.note,
      entries: matched.entriesByKey,
      leftNote: matched.leftNote,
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

function preparedSealFor(
  prepared: PreparedPublication,
  key: BlockKey,
): string | null {
  const target = prepared.targetSealedTexts.find(
    (candidate) => candidate.key === key,
  );
  return target === undefined ? null : sealForSealedText(target.sealedText);
}

function targetBlocksJsonFor(
  write: SectionWrite,
  prepared: PreparedPublication,
): string {
  return JSON.stringify(
    write.edit.map((entry) => {
      if (entry.kind === "keep") {
        return {
          kind: "keep",
          key: entry.block.key,
          seal: sealOfBlock(entry.block),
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
        seal: preparedSealFor(prepared, entry.block.key),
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
    const normalizedPlain = normalizePlainBlock(entry.block.plain);
    const seal = preparedSealFor(prepared, entry.block.key);
    if (seal === null) continue;
    puts.push({
      blockKey: entry.block.key,
      seal,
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
  prepared: PreparedPublication,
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
    targetBlocksJson: targetBlocksJsonFor(write, prepared),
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
    puts: buildEntryWrites(write, publishOutcome.after.blocks, prepared),
    resolveLeftNoteKeys: (storedEntries) =>
      resolveSectionCommit(write.base.note.blocks, write.edit, storedEntries)
        .leftNoteEntryKeys,
  });
  return publishOutcome;
}

type FamilyHeadings =
  | { readonly ok: true; readonly headings: readonly string[] }
  | { readonly ok: false; readonly fault: SurfaceFault };

function familyHeadingsFor(wikiRoot: string, note: NoteRead): FamilyHeadings {
  const fields = note.context.headerFields;
  const family = Object.hasOwn(fields, "family") ? fields["family"] : undefined;
  if (typeof family !== "string") return { ok: true, headings: [] };
  const loaded = familyTableOrFault(wikiRoot);
  if (!loaded.ok) return loaded;
  const entry = loaded.table.families.find((item) => item.family === family);
  return {
    ok: true,
    headings: entry?.headings.map((heading) => heading.name) ?? [],
  };
}

type MissingSectionPlacement =
  | {
      readonly ok: true;
      readonly missingSection: PrepareInput["missingSection"] | null;
    }
  | { readonly ok: false; readonly fault: SurfaceFault };

function missingSectionFor(
  wikiRoot: string,
  note: NoteRead,
): MissingSectionPlacement {
  const held = new Set(note.context.headings.map((heading) => heading.name));
  if (held.has(note.section)) return { ok: true, missingSection: null };
  const family = familyHeadingsFor(wikiRoot, note);
  if (!family.ok) return family;
  const position = family.headings.indexOf(note.section);
  const nextHeading =
    position === -1
      ? null
      : (family.headings.slice(position + 1).find((name) => held.has(name)) ??
        null);
  return {
    ok: true,
    missingSection: { heading: note.section, nextHeading },
  };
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
  if (context.mountFault !== null) {
    return { kind: "refused", fault: context.mountFault };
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
  const stored = readSectionStoreState(
    resolved.selection,
    write.base.note.recordId,
    write.base.note.section,
  );
  if (stored.kind === "refused") {
    return {
      kind: "refused",
      fault: { kind: "unavailable", repair: stored.message },
    };
  }
  const preconditionFault = editPreconditionFault(
    write.base.note.blocks,
    write.edit,
    stored.kind === "ok" ? stored.value.entries : [],
  );
  if (preconditionFault !== null) {
    return { kind: "refused", fault: preconditionFault };
  }
  const intentKey = intentKeyFor(
    write.commandIdentity,
    write.base.note.recordId,
    write.base.note.section,
    write.edit,
    write.fields,
    write.headerFields,
  );
  const placement = missingSectionFor(context.wikiRoot, write.base.note);
  if (!placement.ok) return { kind: "refused", fault: placement.fault };
  const missingSection = placement.missingSection;
  const preparedOutcome = access.surface.prepare({
    base: write.base.note,
    ...(missingSection === null || missingSection === undefined
      ? {}
      : { missingSection }),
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
  const unsealedPut = write.edit.find(
    (entry) =>
      entry.kind === "put" &&
      preparedSealFor(prepared, entry.block.key) === null,
  );
  if (unsealedPut !== undefined) {
    return {
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair: `The note surface gave no sealed text for block "${unsealedPut.block.key}"; fix the surface so prepare reports each target block's sealed text.`,
      },
    };
  }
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
