import { readSectionStoreState } from "../shared/item-store/blocks.ts";
import type { StoredPendingPublication } from "../shared/item-store/blocks.ts";
import { sha256Canonical } from "../shared/item-store/fingerprints.ts";
import { recordStoreRefusalOnFault } from "../shared/item-store/store-refusals.ts";
import {
  matchLiveBlocksToEntries,
  resolveSectionCommit,
} from "../shared/section-seals.ts";
import type { MatchedSectionEntries } from "../shared/section-seals.ts";
import {
  entriesAfterSettle,
  changedLandedHeaderFields,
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
import { familyTableOrFault } from "../shared/note-surface.ts";
import { resolveSectionStore, sectionContextOf } from "./access.ts";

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
      fault: recordStoreRefusalOnFault(
        { kind: "unavailable", repair: storeOutcome.message },
        storeOutcome,
      ),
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
    pending:
      decision === null
        ? null
        : {
            intentKey: decision.row.intentKey,
            commandIdentity: decision.row.commandIdentity,
            state: decision.landed ? "landed" : "never-started",
            repair: decision.landed
              ? `An earlier write to "${section}" landed on the note before its block entries were recorded; run the same command again to settle it.`
              : `An earlier write to "${section}" stopped before changing the note; run the same command again to settle it.`,
          },
  };
  settledReads.set(sectionRead, decision);
  matchedReads.set(sectionRead, matched);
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
const matchedReads = new WeakMap<SectionRead, MatchedSectionEntries>();

export function matchedSectionEntriesOf(
  section: SectionRead,
): MatchedSectionEntries | null {
  return matchedReads.get(section) ?? null;
}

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

function writeKeepingOwnerFields(
  write: SectionWrite,
  ownerChanged: readonly string[],
): SectionWrite {
  if (ownerChanged.length === 0) return write;
  return {
    ...write,
    headerFields: write.headerFields.filter(
      (field) => !ownerChanged.includes(field.name),
    ),
  };
}

function ownerEditWarning(notePath: string, name: string): string {
  return `warning: ${notePath} "${name}" was edited by hand; your value is kept; the next ${name} run may replace it`;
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
  if (resolved.kind === "none" || context.store === null) {
    return {
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair:
          "Enable ingestion on WikiCoreOptions before writing sealed section blocks.",
      },
    };
  }
  const storeCalendar = context.store.calendar;
  const stored = readSectionStoreState(
    resolved.selection,
    write.base.note.recordId,
    write.base.note.section,
  );
  if (stored.kind === "refused") {
    return {
      kind: "refused",
      fault: recordStoreRefusalOnFault(
        { kind: "unavailable", repair: stored.message },
        stored,
      ),
    };
  }
  const storedState =
    stored.kind === "ok" ? stored.value : { entries: [], pending: null };
  const settle = settleSeenByRead(access, write.base, storedState.pending);
  if (!settle.ok) return { kind: "refused", fault: settle.fault };
  const ownerChanged = changedLandedHeaderFields(
    settle.decision,
    write.base.note.context.headerFields,
  );
  const settledWrite = writeKeepingOwnerFields(write, ownerChanged);
  const entries = entriesAfterSettle(storedState.entries, settle.decision);
  const preconditionFault = editPreconditionFault({
    baseBlocks: write.base.note.blocks,
    edit: write.edit,
    storedEntries: entries,
    fields: write.fields,
    repairApprovedKeys: write.repairApprovedKeys,
    replaceBrokenSealKeys: write.replaceBrokenSealKeys,
  });
  if (preconditionFault !== null) {
    return { kind: "refused", fault: preconditionFault };
  }
  const intentKey = intentKeyFor(
    write.commandIdentity,
    write.base.note.recordId,
    write.base.note.section,
    write.edit,
    write.fields,
    settledWrite.headerFields,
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
    headerFields: settledWrite.headerFields,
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
      warnings: ownerChanged.map((name) =>
        ownerEditWarning(write.base.note.location.label, name),
      ),
      prepared,
      preflight: (signal?: AbortSignal) =>
        access.surface.preflight(prepared, signal),
      commit: (run: SectionPublishRunInput) =>
        runSectionCommit(
          {
            surface: access.surface,
            selection: resolved.selection,
            write: settledWrite,
            intentKey,
            prepared,
            settle: settle.decision,
            leftNoteKeys: resolveSectionCommit(
              write.base.note.blocks,
              write.edit,
              entries,
            ).leftNoteEntryKeys,
            calendar: storeCalendar,
          },
          run,
        ),
    },
  };
}
