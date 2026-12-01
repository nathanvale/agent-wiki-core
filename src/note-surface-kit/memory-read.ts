import { cloneHeaderFields } from "../note-contract/header-values/rules.ts";
import { planHeaderFieldWrites } from "../note-contract/header-write/rules.ts";
import {
  blockKeyFromPlainBlock,
  nativeBlockHandle,
  normalizePlainBlock,
  privacyLevelExceeds,
  surfaceRevision,
} from "../note-surface/rules.ts";
import {
  readArchetypeExtras,
  readFamilyTable,
} from "../shared/family-table.ts";
import type {
  BlockKey,
  NativeBlockHandle,
  NoteRead,
  ObservedBlock,
  PrepareInput,
  RecordId,
  SectionEditEntry,
  SectionHeading,
  SurfaceFault,
  SurfaceFinding,
  SurfaceProfile,
  SurfaceRevision,
} from "../note-surface/rules.ts";
import {
  cloneStoredBlock,
  sectionSeedsToBlocks,
  toObservedAppearance,
} from "./memory-helpers.ts";
import type {
  HandleBinding,
  MemoryBlockSeed,
  MemoryNoteSurfaceSeed,
  MemorySectionSeed,
  StoredBlock,
  StoredRecord,
  StoredSection,
} from "./memory-helpers.ts";

export type RevisionInfo = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly revisionNumber: number;
};

export type MemoryStoreContext = {
  readonly assignAdapterKeys: boolean;
  readonly allocateAdapterKey: () => string;
  readonly revisionMap: WeakMap<SurfaceRevision, RevisionInfo>;
  readonly handleMap: WeakMap<NativeBlockHandle, HandleBinding>;
};

export function createStoredBlock(
  context: MemoryStoreContext,
  blockSeed: MemoryBlockSeed,
): StoredBlock {
  const normalizedPlain =
    blockSeed.plain === null ? null : normalizePlainBlock(blockSeed.plain);
  const derivedKey =
    blockSeed.key ??
    (normalizedPlain === null ? "" : blockKeyFromPlainBlock(normalizedPlain));
  const adapterKey =
    blockSeed.adapterKey !== undefined
      ? blockSeed.adapterKey
      : context.assignAdapterKeys
        ? context.allocateAdapterKey()
        : null;
  return {
    key: derivedKey,
    plain: normalizedPlain,
    appearance: blockSeed.appearance ?? { kind: "plain" },
    adapterKey,
    finding: blockSeed.finding ?? null,
    nativeBytes: blockSeed.nativeBytes ?? normalizedPlain ?? "",
    line: blockSeed.line ?? null,
  };
}

export function planMemoryHeaderWrites(
  wikiRoot: string | undefined,
  unsupportedHeaderKeys: ReadonlySet<string> | undefined,
  record: StoredRecord,
  input: PrepareInput,
):
  | { readonly ok: true; readonly headerFields: Record<string, unknown> }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  if (input.headerFields.length === 0) {
    return {
      ok: true,
      headerFields: cloneHeaderFields(input.base.context.headerFields),
    };
  }
  const loadedTable = wikiRoot === undefined ? null : readFamilyTable(wikiRoot);
  if (loadedTable !== null && !loadedTable.ok) {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: `Fix ${loadedTable.path}: ${loadedTable.detail}`,
      },
    };
  }
  const loadedExtras =
    wikiRoot === undefined ? null : readArchetypeExtras(wikiRoot);
  if (loadedExtras !== null && !loadedExtras.ok) {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: `Fix ${loadedExtras.path}: ${loadedExtras.detail}`,
      },
    };
  }
  const headerPlan = planHeaderFieldWrites({
    notePath: input.base.location.label,
    familyName: record.family,
    baseHeaderFields: input.base.context.headerFields,
    writes: input.headerFields,
    commandIdentity: input.commandIdentity,
    table: loadedTable === null ? null : loadedTable.table,
    archetypeExtras: loadedExtras === null ? null : loadedExtras.table,
    ...(unsupportedHeaderKeys === undefined
      ? {}
      : { unsupportedKeys: unsupportedHeaderKeys }),
  });
  if (!headerPlan.ok) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: headerPlan.refusal.repair,
      },
    };
  }
  return { ok: true, headerFields: headerPlan.headerFields };
}

export function createInitialRecords(
  storeContext: MemoryStoreContext,
  seeds: MemoryNoteSurfaceSeed["records"],
): Map<RecordId, StoredRecord> {
  const records = new Map<RecordId, StoredRecord>();
  for (const recordSeed of seeds ?? []) {
    const sections = new Map<SectionHeading, StoredSection>();
    const seededFindings = recordSeed.sectionFindings ?? {};
    for (const [heading, sectionSeed] of Object.entries(
      recordSeed.sections ?? {},
    )) {
      sections.set(
        heading,
        createStoredSection(
          storeContext,
          sectionSeed,
          seededFindings[heading] ?? [],
        ),
      );
    }
    records.set(recordSeed.recordId, {
      recordId: recordSeed.recordId,
      family: recordSeed.family,
      location: recordSeed.location ?? {
        label: `${recordSeed.family}/${recordSeed.recordId}.md`,
        href: null,
      },
      title: recordSeed.title ?? null,
      headerFields: cloneHeaderFields(recordSeed.headerFields ?? {}),
      sections,
      revisionNumber: 1,
    });
  }
  return records;
}

export function createStoredSection(
  context: MemoryStoreContext,
  sectionSeed: MemorySectionSeed,
  findings: readonly SurfaceFinding[] = [],
): StoredSection {
  return {
    blocks: sectionSeedsToBlocks(sectionSeed).map((block) =>
      createStoredBlock(context, block),
    ),
    findings: [...findings],
  };
}

export function buildNoteRead(
  context: MemoryStoreContext,
  record: StoredRecord,
  sectionHeading: SectionHeading,
): NoteRead {
  const storedSection = record.sections.get(sectionHeading);
  const revision = surfaceRevision();
  context.revisionMap.set(revision, {
    recordId: record.recordId,
    section: sectionHeading,
    revisionNumber: record.revisionNumber,
  });
  const seenKeys = new Set<BlockKey>();
  const blocks: ObservedBlock[] = [];
  const findings: SurfaceFinding[] = [...(storedSection?.findings ?? [])];

  for (const stored of storedSection?.blocks ?? []) {
    const handle = nativeBlockHandle();
    context.handleMap.set(handle, {
      revision,
      recordId: record.recordId,
      section: sectionHeading,
      stored: cloneStoredBlock(stored),
    });
    if (seenKeys.has(stored.key)) {
      findings.push({
        block: stored.key,
        kind: "duplicate-block",
        line: stored.line,
        detail: `Duplicate block key "${stored.key}" in section "${sectionHeading}".`,
      });
    } else {
      seenKeys.add(stored.key);
    }
    if (stored.finding !== null) {
      findings.push(stored.finding);
    } else if (stored.plain === null) {
      findings.push({
        block: stored.key,
        kind: "unsupported-content",
        line: stored.line,
        detail: `Block "${stored.key}" cannot be read into plain form.`,
      });
    }
    blocks.push({
      key: stored.key,
      plain: stored.plain,
      appearance: stored.appearance,
      handle,
      adapterKey: stored.adapterKey,
    });
  }

  const headings = [...record.sections.entries()].map(([name, section]) => ({
    name,
    hasContent: section.blocks.length > 0,
  }));

  return {
    recordId: record.recordId,
    section: sectionHeading,
    revision,
    location: record.location,
    context: {
      title: record.title,
      headerFields: cloneHeaderFields(record.headerFields),
      headings,
    },
    blocks,
    findings,
  };
}

function buildSingleTargetBlock(
  context: MemoryStoreContext,
  existingByKey: ReadonlyMap<BlockKey, StoredBlock>,
  entry: SectionEditEntry,
): StoredBlock {
  if (entry.kind === "keep") {
    const binding = context.handleMap.get(entry.block.handle);
    if (binding !== undefined) {
      return cloneStoredBlock(binding.stored);
    }
    return createStoredBlock(context, {
      key: entry.block.key,
      plain: entry.block.plain,
      appearance: entry.block.appearance,
      adapterKey: entry.block.adapterKey,
    });
  }
  const normalizedPlain = normalizePlainBlock(entry.block.plain);
  const existing = existingByKey.get(entry.block.key);
  const adapterKey =
    existing?.adapterKey ??
    (context.assignAdapterKeys ? context.allocateAdapterKey() : null);
  return {
    key: entry.block.key,
    plain: normalizedPlain,
    appearance: toObservedAppearance(entry.block.appearance),
    adapterKey,
    finding: null,
    nativeBytes: normalizedPlain,
    line: null,
  };
}

export function buildTargetBlocks(
  context: MemoryStoreContext,
  record: StoredRecord,
  section: SectionHeading,
  edit: readonly SectionEditEntry[],
): StoredBlock[] {
  const existingByKey = new Map<BlockKey, StoredBlock>();
  for (const existing of record.sections.get(section)?.blocks ?? []) {
    if (!existingByKey.has(existing.key)) {
      existingByKey.set(existing.key, existing);
    }
  }
  return edit.map((entry) =>
    buildSingleTargetBlock(context, existingByKey, entry),
  );
}

export function validatePrepareInput(
  context: MemoryStoreContext,
  profile: SurfaceProfile,
  input: PrepareInput,
):
  | { readonly ok: true; readonly revisionInfo: RevisionInfo }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  if (privacyLevelExceeds(input.privacy, profile.highestLevel)) {
    return {
      ok: false,
      fault: {
        kind: "privacy-refused",
        repair: `Keep ${input.privacy} notes in locked storage; surface "${profile.surface}" holds at most "${profile.highestLevel}".`,
      },
    };
  }
  const revisionInfo = context.revisionMap.get(input.base.revision);
  if (
    revisionInfo === undefined ||
    revisionInfo.recordId !== input.base.recordId ||
    revisionInfo.section !== input.base.section
  ) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: "Prepare edits from a NoteRead produced by this surface.",
      },
    };
  }
  const seenKeys = new Set<BlockKey>();
  for (const entry of input.edit) {
    let key = entry.block.key;
    if (entry.kind === "keep") {
      const binding = context.handleMap.get(entry.block.handle);
      if (binding === undefined || binding.revision !== input.base.revision) {
        return {
          ok: false,
          fault: {
            kind: "invalid-edit",
            repair: `Keep entries must use handles from the base NoteRead for "${input.base.section}".`,
          },
        };
      }
      if (entry.block.key !== binding.stored.key) {
        return {
          ok: false,
          fault: {
            kind: "invalid-edit",
            repair: `Keep entry key "${entry.block.key}" does not match its base block key "${binding.stored.key}" in "${input.base.section}".`,
          },
        };
      }
      key = binding.stored.key;
    }
    if (seenKeys.has(key)) {
      return {
        ok: false,
        fault: {
          kind: "invalid-edit",
          repair: `Remove duplicate block key "${key}" from the edit for "${input.base.section}".`,
        },
      };
    }
    seenKeys.add(key);
  }
  return { ok: true, revisionInfo };
}
