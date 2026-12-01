import { join } from "node:path";
import { placementOf } from "../family-table/rules.ts";
import type { FamilyTable } from "../family-table/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { readRecords } from "../shared/markdown-files.ts";
import {
  bodyOf,
  parseNote,
  splitMarkdownSections,
} from "../shared/markdown-sections.ts";
import { validateKeepHandle } from "../shared/note-surface.ts";
import type { Note } from "../shared/rules.ts";
import {
  extractThirdLevelHeading,
  parseObsidianSectionBlocks,
  renderCalloutBlock,
} from "./obsidian-callout.ts";
import type { ParsedObsidianBlock } from "./obsidian-callout.ts";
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

export type ObsidianRevisionInfo = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly filePath: string;
  readonly relativePath: string;
  readonly fileBytes: Buffer;
  readonly layout: ParsedObsidianNoteLayout;
  readonly existingBlocks: readonly ParsedObsidianBlock[];
};

export type ObsidianHandleBinding = {
  readonly revision: SurfaceRevision;
  readonly key: BlockKey;
  readonly block: ParsedObsidianBlock;
};

type LoadedWikiRecords =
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

function loadFiledRecords(
  mount: SurfaceMount,
  onWikiWalk?: () => void,
): LoadedWikiRecords {
  let loadedTable: ReturnType<typeof readFamilyTable>;
  try {
    loadedTable = readFamilyTable(mount.wikiRoot);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Could not read family-table.json.";
    return {
      ok: false,
      fault: { kind: "unavailable", repair: message },
    };
  }
  if (!loadedTable.ok) {
    return {
      ok: false,
      fault: {
        kind: "unavailable",
        repair: `${loadedTable.path}: ${loadedTable.detail} Create or fix family-table.json at the wiki root and run the command again.`,
      },
    };
  }
  let records: readonly Note[];
  try {
    onWikiWalk?.();
    records = readRecords(mount.wikiRoot);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not read wiki notes.";
    return {
      ok: false,
      fault: { kind: "unavailable", repair: message },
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
  recordId: RecordId,
  section: SectionHeading,
  onWikiWalk?: () => void,
): ResolvedFiledRecordTarget {
  const loaded = loadFiledRecords(mount, onWikiWalk);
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

export function listEntriesForMount(
  mount: SurfaceMount,
  onWikiWalk?: () => void,
): readonly RecordListEntry[] {
  const loaded = loadFiledRecords(mount, onWikiWalk);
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

function validateEditEntry(
  entry: SectionEditEntry,
  input: PrepareInput,
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
  existingByKey: ReadonlyMap<BlockKey, ParsedObsidianBlock>,
):
  | {
      readonly ok: true;
      readonly key: BlockKey;
      readonly planned: PlannedBlockEntry;
    }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  if (entry.kind === "keep") {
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
    };
  }

  const normalizedPlain = normalizePlainBlock(entry.block.plain);
  const heading = extractThirdLevelHeading(normalizedPlain);
  if (heading === null) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: `Put block "${entry.block.key}" must start with a level-3 heading (### ).`,
      },
    };
  }
  const derivedKey = blockKeyFromPlainBlock(normalizedPlain);
  if (derivedKey !== entry.block.key) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: `Put block key "${entry.block.key}" does not match its heading key "${derivedKey}".`,
      },
    };
  }
  const rendered = renderCalloutBlock(
    entry.block.key,
    normalizedPlain,
    entry.block.appearance,
  );
  return {
    ok: true,
    key: entry.block.key,
    planned: {
      kind: "put",
      renderedLines: rendered.split("\n"),
      existing: existingByKey.get(entry.block.key) ?? null,
    },
  };
}

export function validateAndPlanEdit(
  input: PrepareInput,
  existingBlocks: readonly ParsedObsidianBlock[],
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
):
  | { readonly ok: true; readonly planned: readonly PlannedBlockEntry[] }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  const existingByKey = new Map<BlockKey, ParsedObsidianBlock>();
  for (const block of existingBlocks) {
    if (!existingByKey.has(block.key)) {
      existingByKey.set(block.key, block);
    }
  }
  const seenKeys = new Set<BlockKey>();
  const planned: PlannedBlockEntry[] = [];

  for (const entry of input.edit) {
    const validated = validateEditEntry(entry, input, handleMap, existingByKey);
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
  }
  return { ok: true, planned };
}

export function buildObsidianNoteRead(
  recordId: RecordId,
  section: SectionHeading,
  relativePath: string,
  filePath: string,
  fileBytes: Buffer,
  revisionMap: WeakMap<SurfaceRevision, ObsidianRevisionInfo>,
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
): NoteRead {
  const fileText = fileBytes.toString("utf8");
  const parsedNote = parseNote(relativePath, fileText);
  const layout = parseObsidianNoteLayout(fileText, section);
  const parsedBlocks = layout.matchingSections.flatMap((span) =>
    parseObsidianSectionBlocks(
      layout.plainLines,
      span.bodyStartLine,
      span.bodyEndLine,
    ),
  );
  const revision = surfaceRevision();
  revisionMap.set(revision, {
    recordId,
    section,
    filePath,
    relativePath,
    fileBytes,
    layout,
    existingBlocks: parsedBlocks,
  });

  const seenKeys = new Set<BlockKey>();
  const blocks: ObservedBlock[] = [];
  const findings: SurfaceFinding[] = [];

  for (const parsed of parsedBlocks) {
    const handle = nativeBlockHandle();
    handleMap.set(handle, {
      revision,
      key: parsed.key,
      block: parsed,
    });
    if (seenKeys.has(parsed.key)) {
      findings.push({
        block: parsed.key,
        kind: "duplicate-block",
        line: parsed.line,
        detail: `Duplicate block key "${parsed.key}" in section "${section}".`,
      });
    } else {
      seenKeys.add(parsed.key);
    }
    blocks.push({
      key: parsed.key,
      plain: parsed.plain,
      appearance: parsed.appearance,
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
