import { readSectionStoreState } from "../shared/item-store/blocks.ts";
import type { StoredPendingPublication } from "../shared/item-store/blocks.ts";
import { sha256Canonical } from "../shared/item-store/fingerprints.ts";
import {
  matchLiveBlocksToEntries,
  resolveSectionCommit,
} from "../shared/section-seals.ts";
import {
  entriesAfterSettle,
  changedLandedHeaderField,
  settleFor,
} from "../shared/section-settle.ts";
import type { SettleOutcome } from "../shared/section-settle.ts";
import type {
  BlockKey,
  HeaderFieldWrite,
  NoteRead,
  PrepareInput,
  PublishSectionOutcome,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionEditEntry,
  SectionHeading,
  SectionPublishRunInput,
  SectionRead,
  SectionReadOutcome,
  SectionWrite,
  SurfaceFault,
} from "../note-surface/rules.ts";
import { editPreconditionFault } from "./edit-precondition.ts";
import {
  maxSingleLineBytes,
  preparedSealFor,
  runSectionCommit,
} from "./section-commit.ts";
import {
  familyTableOrFault,
  resolveSectionStore,
  sectionContextOf,
} from "./access.ts";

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
  const stored =
    storeOutcome.kind === "ok"
      ? storeOutcome.value
      : { entries: [], pending: null };
  const decision = await settleFor(access.surface, stored.pending);
  const matched = matchLiveBlocksToEntries(
    noteOutcome.note.blocks,
    entriesAfterSettle(stored.entries, decision),
  );
  const sectionRead: SectionRead = {
    note: noteOutcome.note,
    entries: matched.entriesByKey,
    leftNote: matched.leftNote,
    pending: null,
  };
  settledReads.set(sectionRead, decision);
  return { kind: "read", section: sectionRead };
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

const settledReads = new WeakMap<SectionRead, SettleOutcome | null>();

type SettleSeen =
  | { readonly ok: true; readonly decision: SettleOutcome | null }
  | { readonly ok: false; readonly fault: SurfaceFault };

function settleSeenByRead(
  access: SectionAccess,
  base: SectionRead,
  pending: StoredPendingPublication | null,
): SettleSeen {
  if (pending === null || access.surface.profile.publication !== "atomic-file")
    return { ok: true, decision: null };
  const decision = settledReads.get(base);
  if (decision?.row.operationId !== pending.operationId) {
    return {
      ok: false,
      fault: {
        kind: "conflict",
        repair: `A stopped write to "${base.note.section}" is waiting to be settled; read the section again with readSection, which settles it, and prepare the edit from that read.`,
      },
    };
  }
  return { ok: true, decision };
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
  const storedState =
    stored.kind === "ok" ? stored.value : { entries: [], pending: null };
  const settle = settleSeenByRead(access, write.base, storedState.pending);
  if (!settle.ok) return { kind: "refused", fault: settle.fault };
  const changedField = changedLandedHeaderField(
    settle.decision,
    write.base.note.context.headerFields,
  );
  if (changedField !== null) {
    return {
      kind: "refused",
      fault: {
        kind: "invalid-edit",
        repair: `Header field "${changedField}" was changed in the note after a stopped write to "${write.base.note.section}" landed; the note's value is kept and nothing was written. To let that write settle, set "${changedField}" back to the value it wrote, then run the command again.`,
      },
    };
  }
  const entries = entriesAfterSettle(storedState.entries, settle.decision);
  const preconditionFault = editPreconditionFault(
    write.base.note.blocks,
    write.edit,
    entries,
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
          {
            surface: access.surface,
            selection: resolved.selection,
            write,
            intentKey,
            prepared,
            settle: settle.decision,
            leftNoteKeys: resolveSectionCommit(
              write.base.note.blocks,
              write.edit,
              entries,
            ).leftNoteEntryKeys,
          },
          run,
        ),
    },
  };
}
