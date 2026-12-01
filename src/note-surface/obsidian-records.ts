import { placementOf } from "../family-table/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { readRecords } from "../shared/markdown-files.ts";
import {
  bodyOf,
  parseNote,
  splitMarkdownSections,
} from "../shared/markdown-sections.ts";
import { filedRecords } from "../shared/record-resolution.ts";
import type { Note } from "../shared/rules.ts";
import {
  extractThirdLevelHeading,
  parseObsidianSectionBlocks,
  renderCalloutBlock,
} from "./obsidian-callout.ts";
import { extractSectionBodyText } from "./obsidian-file.ts";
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
  readonly fileText: string;
};

export type ObsidianHandleBinding = {
  readonly revision: SurfaceRevision;
  readonly key: BlockKey;
  readonly nativeBytes: string;
};

export type LoadedWikiRecords =
  | {
      readonly ok: true;
      readonly familyByPath: ReadonlyMap<string, string>;
      readonly enabled: ReadonlyMap<string, readonly Note[]>;
      readonly anyFamily: ReadonlyMap<string, readonly Note[]>;
    }
  | { readonly ok: false; readonly fault: SurfaceFault };

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function loadFiledRecords(mount: SurfaceMount): LoadedWikiRecords {
  const loadedTable = readFamilyTable(mount.wikiRoot);
  if (!loadedTable.ok) {
    return {
      ok: false,
      fault: { kind: "unavailable", repair: loadedTable.detail },
    };
  }
  let records: readonly Note[];
  try {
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
  const filed = filedRecords(records, loadedTable.table, mount.families);
  return {
    ok: true,
    familyByPath,
    enabled: filed.enabled,
    anyFamily: filed.anyFamily,
  };
}

export function ambiguousRecordFault(recordId: RecordId): SurfaceFault {
  return {
    kind: "ambiguous-record",
    repair: `Remove the duplicate record_id "${recordId}" so only one filed note carries it.`,
  };
}

export function listEntriesForMount(
  mount: SurfaceMount,
): readonly RecordListEntry[] {
  const loaded = loadFiledRecords(mount);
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
):
  | { readonly ok: true; readonly key: BlockKey; readonly rendered: string }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  if (entry.kind === "keep") {
    const binding = handleMap.get(entry.block.handle);
    if (binding === undefined || binding.revision !== input.base.revision) {
      return {
        ok: false,
        fault: {
          kind: "invalid-edit",
          repair: `Keep entries must use handles from the base NoteRead for "${input.base.section}".`,
        },
      };
    }
    if (entry.block.key !== binding.key) {
      return {
        ok: false,
        fault: {
          kind: "invalid-edit",
          repair: `Keep entry key "${entry.block.key}" does not match its base block key "${binding.key}" in "${input.base.section}".`,
        },
      };
    }
    return { ok: true, key: binding.key, rendered: binding.nativeBytes };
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
  return {
    ok: true,
    key: entry.block.key,
    rendered: renderCalloutBlock(
      entry.block.key,
      normalizedPlain,
      entry.block.appearance,
    ),
  };
}

export function validateAndRenderEdit(
  input: PrepareInput,
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
):
  | { readonly ok: true; readonly renderedSection: string }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  const seenKeys = new Set<BlockKey>();
  const renderedBlocks: string[] = [];

  for (const entry of input.edit) {
    const validated = validateEditEntry(entry, input, handleMap);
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
    renderedBlocks.push(validated.rendered);
  }
  return { ok: true, renderedSection: renderedBlocks.join("\n\n") };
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
  const revision = surfaceRevision();
  revisionMap.set(revision, {
    recordId,
    section,
    filePath,
    relativePath,
    fileBytes,
    fileText,
  });

  const sectionBody = extractSectionBodyText(fileText, section);
  const parsedBlocks =
    sectionBody === null ? [] : parseObsidianSectionBlocks(sectionBody);

  const seenKeys = new Set<BlockKey>();
  const blocks: ObservedBlock[] = [];
  const findings: SurfaceFinding[] = [];

  for (const parsed of parsedBlocks) {
    const handle = nativeBlockHandle();
    handleMap.set(handle, {
      revision,
      key: parsed.key,
      nativeBytes: parsed.nativeBytes,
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
