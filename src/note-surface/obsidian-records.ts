import { join } from "node:path";
import { placementOf } from "../family-table/rules.ts";
import type { FamilyTable } from "../family-table/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { readRecords } from "../shared/markdown-files.ts";
import { bodyOf, splitMarkdownSections } from "../shared/markdown-sections.ts";
import {
  readErrorSurfaceFault,
  validateKeepHandle,
} from "../shared/note-surface.ts";
import type { Note } from "../shared/rules.ts";
import {
  extractThirdLevelHeading,
  renderCalloutBlock,
  readCallout,
} from "./obsidian-callout.ts";
import { isBlockMarkerKey } from "./obsidian-markers.ts";
import type { BlockMarkerSpan } from "./obsidian-markers.ts";
import { parseObsidianNoteLayout } from "./obsidian-section-edit.ts";
import type {
  ParsedObsidianNoteLayout,
  PlannedBlockEntry,
} from "./obsidian-section-edit.ts";
import {
  blockKeyFromPlainBlock,
  nativeBlockHandle,
  normalizePlainBlock,
  surfaceRevision,
} from "./rules.ts";
import type {
  BlockKey,
  NativeBlockHandle,
  NoteRead,
  ObservedBlock,
  PrepareInput,
  RecordId,
  RecordListEntry,
  SectionEditEntry,
  SectionHeading,
  SurfaceFault,
  SurfaceFinding,
  SurfaceMount,
  SurfaceRevision,
} from "./rules.ts";

export type ObsidianSealedBlock = BlockMarkerSpan & {
  readonly sealedText: string;
};

export type ObsidianRevisionInfo = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly filePath: string;
  readonly relativePath: string;
  readonly fileBytes: Buffer;
  readonly layout: ParsedObsidianNoteLayout;
  readonly existingBlocks: readonly ObsidianSealedBlock[];
  readonly faultedKeys: ReadonlySet<BlockKey>;
};

export type ObsidianHandleBinding = {
  readonly revision: SurfaceRevision;
  readonly key: BlockKey;
  readonly block: ObsidianSealedBlock;
};

export type PlannedSectionEdit = {
  readonly planned: readonly PlannedBlockEntry[];
  readonly targetSealedTexts: readonly {
    readonly key: BlockKey;
    readonly sealedText: string;
  }[];
};

export type FiledWikiRecords =
  | {
      readonly ok: true;
      readonly familyByPath: ReadonlyMap<string, string>;
      readonly enabled: ReadonlyMap<string, readonly Note[]>;
      readonly anyFamily: ReadonlyMap<string, readonly Note[]>;
    }
  | { readonly ok: false; readonly fault: SurfaceFault };

type ResolvedFiledRecordTarget =
  | {
      readonly ok: true;
      readonly relativePath: string;
      readonly filePath: string;
    }
  | { readonly ok: false; readonly fault: SurfaceFault };

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function sitsDirectlyIn(notePath: string, folder: string): boolean {
  return (
    notePath.startsWith(folder) && !notePath.slice(folder.length).includes("/")
  );
}

function groupedByRecordId(notes: readonly Note[]): Map<string, Note[]> {
  const byId = new Map<string, Note[]>();
  for (const note of notes) {
    if (note.recordId === null) continue;
    byId.set(note.recordId, [...(byId.get(note.recordId) ?? []), note]);
  }
  return byId;
}

function filedNotesForMount(
  records: readonly Note[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
): {
  readonly enabled: ReadonlyMap<string, readonly Note[]>;
  readonly anyFamily: ReadonlyMap<string, readonly Note[]>;
} {
  const filed = records.flatMap((note) => {
    const placement = placementOf(note, table);
    if (
      (placement.kind !== "family-folder" &&
        placement.kind !== "family-free") ||
      placement.effectiveFamily === null ||
      !sitsDirectlyIn(note.path, placement.folder)
    )
      return [];
    return [{ note, family: placement.effectiveFamily.family }];
  });
  return {
    enabled: groupedByRecordId(
      filed
        .filter((entry) => enabledFamilies.includes(entry.family))
        .map((entry) => entry.note),
    ),
    anyFamily: groupedByRecordId(filed.map((entry) => entry.note)),
  };
}

export function loadFiledRecords(
  mount: SurfaceMount,
  onWikiWalk?: () => void,
): FiledWikiRecords {
  let loadedTable: ReturnType<typeof readFamilyTable>;
  try {
    loadedTable = readFamilyTable(mount.wikiRoot);
  } catch (error) {
    return {
      ok: false,
      fault: readErrorSurfaceFault(error, "Could not read family-table.json."),
    };
  }
  if (!loadedTable.ok) {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: `${loadedTable.path}: ${loadedTable.detail} Repair: create or fix family-table.json at the wiki root and run the command again.`,
      },
    };
  }
  let records: readonly Note[];
  try {
    onWikiWalk?.();
    records = readRecords(mount.wikiRoot);
  } catch (error) {
    return {
      ok: false,
      fault: readErrorSurfaceFault(error, "Could not read wiki notes."),
    };
  }
  const familyByPath = new Map<string, string>();
  for (const note of records) {
    const placement = placementOf(note, loadedTable.table);
    if (placement.effectiveFamily !== null) {
      familyByPath.set(note.path, placement.effectiveFamily.family);
    }
  }
  const filed = filedNotesForMount(records, loadedTable.table, mount.families);
  return {
    ok: true,
    familyByPath,
    enabled: filed.enabled,
    anyFamily: filed.anyFamily,
  };
}

function ambiguousRecordFault(recordId: RecordId): SurfaceFault {
  return {
    kind: "ambiguous-record",
    repair: `Remove the duplicate record_id "${recordId}" so only one filed note carries it.`,
  };
}

export function resolveFiledRecordTarget(
  mount: SurfaceMount,
  loaded: FiledWikiRecords,
  recordId: RecordId,
  section: SectionHeading,
): ResolvedFiledRecordTarget {
  if (!loaded.ok) {
    return { ok: false, fault: loaded.fault };
  }
  const anyMatches = loaded.anyFamily.get(recordId) ?? [];
  if (anyMatches.length > 1) {
    return {
      ok: false,
      fault: ambiguousRecordFault(recordId),
    };
  }
  const enabledMatches = loaded.enabled.get(recordId) ?? [];
  const target = enabledMatches[0];
  if (target === undefined) {
    return {
      ok: false,
      fault: {
        kind: "missing-record",
        repair: `File a record with record_id "${recordId}" before reading "${section}".`,
      },
    };
  }
  return {
    ok: true,
    relativePath: target.path,
    filePath: join(mount.wikiRoot, target.path),
  };
}

export function listFiledRecordEntries(
  loaded: FiledWikiRecords,
): readonly RecordListEntry[] {
  if (!loaded.ok) {
    return [{ kind: "refused", recordId: null, fault: loaded.fault }];
  }
  const allRecordIds = new Set<string>([
    ...loaded.anyFamily.keys(),
    ...loaded.enabled.keys(),
  ]);
  const sortedIds = [...allRecordIds].toSorted(compareCodeUnits);
  const entries: RecordListEntry[] = [];

  for (const recordId of sortedIds) {
    const anyMatches = loaded.anyFamily.get(recordId) ?? [];
    if (anyMatches.length > 1) {
      entries.push({
        kind: "refused",
        recordId,
        fault: ambiguousRecordFault(recordId),
      });
      continue;
    }
    const enabledMatches = loaded.enabled.get(recordId) ?? [];
    const only = enabledMatches[0];
    if (only === undefined) continue;
    const family = loaded.familyByPath.get(only.path) ?? only.family ?? "";
    entries.push({
      kind: "record",
      recordId,
      family,
      location: { label: only.path, href: null },
    });
  }
  return entries;
}

type ValidatedEditEntry =
  | {
      readonly ok: true;
      readonly key: BlockKey;
      readonly planned: PlannedBlockEntry;
      readonly sealedText: string;
    }
  | { readonly ok: false; readonly fault: SurfaceFault };

function invalidEdit(repair: string): ValidatedEditEntry {
  return { ok: false, fault: { kind: "invalid-edit", repair } };
}

function validatePutEntry(
  block: Extract<SectionEditEntry, { readonly kind: "put" }>["block"],
  revision: ObsidianRevisionInfo,
  existingByKey: ReadonlyMap<BlockKey, ObsidianSealedBlock>,
): ValidatedEditEntry {
  if (!isBlockMarkerKey(block.key)) {
    return invalidEdit(
      `Put block key "${block.key}" must be 1 to 120 characters with no line break, "--" or ">", and no space at either end.`,
    );
  }
  if (revision.faultedKeys.has(block.key)) {
    return invalidEdit(
      `Block "${block.key}" in "${revision.section}" has a broken block marker; put back or remove the marker named, then run the command again.`,
    );
  }
  const normalizedPlain = normalizePlainBlock(block.plain);
  if (extractThirdLevelHeading(normalizedPlain) === null) {
    return invalidEdit(
      `Put block "${block.key}" must start with a level-3 heading (### ).`,
    );
  }
  const derivedKey = blockKeyFromPlainBlock(normalizedPlain);
  if (derivedKey !== block.key) {
    return invalidEdit(
      `Put block key "${block.key}" does not match its heading key "${derivedKey}".`,
    );
  }
  const renderedLines = renderCalloutBlock(
    block.key,
    normalizedPlain,
    block.appearance,
  ).split("\n");
  return {
    ok: true,
    key: block.key,
    planned: {
      kind: "put",
      key: block.key,
      renderedLines,
      existing: existingByKey.get(block.key) ?? null,
    },
    sealedText: renderedLines.join("\n"),
  };
}

function validateEditEntry(
  entry: SectionEditEntry,
  input: PrepareInput,
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
  revision: ObsidianRevisionInfo,
  existingByKey: ReadonlyMap<BlockKey, ObsidianSealedBlock>,
): ValidatedEditEntry {
  if (entry.kind === "put") {
    return validatePutEntry(entry.block, revision, existingByKey);
  }
  const validated = validateKeepHandle(
    entry,
    input.base,
    handleMap,
    (binding) => binding.key,
  );
  if (!validated.ok) return validated;
  return {
    ok: true,
    key: validated.key,
    planned: { kind: "keep", existing: validated.binding.block },
    sealedText: validated.binding.block.sealedText,
  };
}

export function validateAndPlanEdit(
  input: PrepareInput,
  revision: ObsidianRevisionInfo,
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
):
  | { readonly ok: true; readonly edit: PlannedSectionEdit }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  if (revision.layout.matchingSections.some((section) => section.endsInFence)) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: `Section "${revision.section}" ends inside an open code fence; close the fence, then run the command again.`,
      },
    };
  }
  const existingByKey = new Map<BlockKey, ObsidianSealedBlock>();
  for (const block of revision.existingBlocks) {
    if (!existingByKey.has(block.key)) {
      existingByKey.set(block.key, block);
    }
  }
  const seenKeys = new Set<BlockKey>();
  const planned: PlannedBlockEntry[] = [];
  const targetSealedTexts: { key: BlockKey; sealedText: string }[] = [];

  for (const entry of input.edit) {
    const validated = validateEditEntry(
      entry,
      input,
      handleMap,
      revision,
      existingByKey,
    );
    if (!validated.ok) return validated;
    if (seenKeys.has(validated.key)) {
      return {
        ok: false,
        fault: {
          kind: "invalid-edit",
          repair: `Remove duplicate block key "${validated.key}" from the edit for "${input.base.section}".`,
        },
      };
    }
    seenKeys.add(validated.key);
    planned.push(validated.planned);
    targetSealedTexts.push({
      key: validated.key,
      sealedText: validated.sealedText,
    });
  }
  return { ok: true, edit: { planned, targetSealedTexts } };
}

function sealedBlocksOf(
  layout: ParsedObsidianNoteLayout,
  section: SectionHeading,
): {
  readonly markedBlocks: readonly ObsidianSealedBlock[];
  readonly faultedKeys: ReadonlySet<BlockKey>;
  readonly findings: readonly SurfaceFinding[];
} {
  const findings = layout.matchingSections.flatMap((span) => span.findings);
  const faultedKeys = new Set<BlockKey>(
    layout.matchingSections.flatMap((span) => [...span.faultedKeys]),
  );
  const seen = new Set<BlockKey>();
  for (const block of layout.matchingSections.flatMap((span) => span.blocks)) {
    if (!seen.has(block.key)) {
      seen.add(block.key);
      continue;
    }
    if (faultedKeys.has(block.key)) continue;
    faultedKeys.add(block.key);
    findings.push({
      block: block.key,
      kind: "duplicate-block",
      line: block.startLine + 1,
      detail: `Block key "${block.key}" is marked in two "${section}" sections. Repair: put back or remove the marker named.`,
    });
  }
  const markedBlocks = layout.matchingSections
    .flatMap((span) => span.blocks)
    .filter((block) => !faultedKeys.has(block.key))
    .map((block) => ({
      ...block,
      sealedText: layout.plainLines
        .slice(block.startLine + 1, block.endLine)
        .join("\n"),
    }));
  return { markedBlocks, faultedKeys, findings };
}

export function buildObsidianNoteRead(
  recordId: RecordId,
  section: SectionHeading,
  relativePath: string,
  filePath: string,
  fileBytes: Buffer,
  parsedNote: Note,
  revisionMap: WeakMap<SurfaceRevision, ObsidianRevisionInfo>,
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
): NoteRead {
  const fileText = fileBytes.toString("utf8");
  const layout = parseObsidianNoteLayout(fileText, section);
  const { markedBlocks, faultedKeys, findings } = sealedBlocksOf(
    layout,
    section,
  );
  const revision = surfaceRevision();
  revisionMap.set(revision, {
    recordId,
    section,
    filePath,
    relativePath,
    fileBytes,
    layout,
    existingBlocks: markedBlocks,
    faultedKeys,
  });

  const blocks: ObservedBlock[] = [];

  for (const marked of markedBlocks) {
    const handle = nativeBlockHandle();
    handleMap.set(handle, { revision, key: marked.key, block: marked });
    const unwrapped = readCallout(
      marked.key,
      layout.plainLines.slice(marked.startLine + 1, marked.endLine),
    );
    blocks.push({
      key: marked.key,
      plain: unwrapped.plain,
      sealedText: marked.sealedText,
      appearance: unwrapped.appearance,
      handle,
      adapterKey: null,
    });
  }

  const headings = splitMarkdownSections(bodyOf(parsedNote), 2).sections.map(
    (entry) => ({
      name: entry.name,
      hasContent: entry.body.trim().length > 0,
    }),
  );

  return {
    recordId,
    section,
    revision,
    location: { label: relativePath, href: null },
    context: {
      title: parsedNote.title,
      headerFields: { ...parsedNote.headerFields },
      headings,
    },
    blocks,
    findings,
  };
}
