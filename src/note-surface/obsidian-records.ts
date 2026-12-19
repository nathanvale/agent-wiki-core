import { join } from "node:path";
import { placementOf } from "../family-table/rules.ts";
import type { FamilyTable } from "../family-table/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { readRecords } from "../shared/markdown-files.ts";
import { bodyOf, splitMarkdownSections } from "../shared/markdown-sections.ts";
import { readErrorSurfaceFault } from "../shared/note-surface.ts";
import { sectionContent } from "../shared/rules.ts";
import { decodeUtf8 } from "../shared/strict-text.ts";
import { textOrder } from "../shared/text/rules.ts";
import type { Note } from "../shared/rules.ts";
import { readCallout } from "./obsidian-callout.ts";
import {
  groupedByRecordId,
  groupedUnclearCandidates,
  unclearRecordIdFault,
} from "./obsidian-record-list.ts";
import { sealedTextOf } from "../block-marker/rules.ts";
import type { BlockMarkerSpan } from "../block-marker/rules.ts";
import { parseObsidianNoteLayout } from "./obsidian-section-edit.ts";
import type { ParsedObsidianNoteLayout } from "./obsidian-section-edit.ts";
import {
  nativeBlockHandle,
  parseSectionMarkdownBlocks,
  sectionPlainLinesBeforeHeading,
  surfaceRevision,
} from "./rules.ts";
import type {
  BlockKey,
  NativeBlockHandle,
  NoteRead,
  ObservedBlock,
  PlainBlock,
  RecordId,
  RecordListEntry,
  SectionHeading,
  SurfaceFault,
  SurfaceFinding,
  SurfaceMount,
  SurfaceRevision,
} from "./rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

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

export type FiledWikiRecords =
  | {
      readonly ok: true;
      readonly familyByPath: ReadonlyMap<string, string>;
      readonly enabled: ReadonlyMap<string, readonly Note[]>;
      readonly anyFamily: ReadonlyMap<string, readonly Note[]>;
      readonly unclear: ReadonlyMap<string, readonly Note[]>;
    }
  | { readonly ok: false; readonly fault: SurfaceFault };

type ResolvedFiledRecordTarget =
  | {
      readonly ok: true;
      readonly relativePath: string;
      readonly filePath: string;
    }
  | { readonly ok: false; readonly fault: SurfaceFault };

function sitsDirectlyIn(notePath: string, folder: string): boolean {
  return (
    notePath.startsWith(folder) && !notePath.slice(folder.length).includes("/")
  );
}

function filedNotesForMount(
  records: readonly Note[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
): {
  readonly enabled: ReadonlyMap<string, readonly Note[]>;
  readonly anyFamily: ReadonlyMap<string, readonly Note[]>;
  readonly unclear: ReadonlyMap<string, readonly Note[]>;
} {
  const filed: { readonly note: Note; readonly family: string }[] = [];
  const inFiledFolders: Note[] = [];
  for (const note of records) {
    const placement = placementOf(note, table);
    if (
      (placement.kind !== "family-folder" &&
        placement.kind !== "family-free") ||
      !sitsDirectlyIn(note.path, placement.folder)
    ) {
      continue;
    }
    inFiledFolders.push(note);
    if (placement.effectiveFamily === null) continue;
    filed.push({ note, family: placement.effectiveFamily.family });
  }
  return {
    enabled: groupedByRecordId(
      filed
        .filter((entry) => enabledFamilies.includes(entry.family))
        .map((entry) => entry.note),
    ),
    anyFamily: groupedByRecordId(filed.map((entry) => entry.note)),
    unclear: groupedUnclearCandidates(inFiledFolders),
  };
}

export function loadFiledRecords(
  mount: SurfaceMount,
  readWikiRecords: typeof readRecords = readRecords,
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
        repair: refusalLine({
          problem: `${loadedTable.path}: ${loadedTable.detail}`,
          repair:
            "create or fix family-table.json at the wiki root and run the command again.",
        }),
      },
    };
  }
  let records: readonly Note[];
  try {
    records = readWikiRecords(mount.wikiRoot);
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
    unclear: filed.unclear,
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
  const unclearMatches = loaded.unclear.get(recordId) ?? [];
  if (unclearMatches.length > 0) {
    return {
      ok: false,
      fault: unclearRecordIdFault(recordId, unclearMatches),
    };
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
    ...loaded.unclear.keys(),
  ]);
  const sortedIds = [...allRecordIds].toSorted(textOrder);
  const entries: RecordListEntry[] = [];

  for (const recordId of sortedIds) {
    const unclearMatches = loaded.unclear.get(recordId) ?? [];
    if (unclearMatches.length > 0) {
      entries.push({
        kind: "refused",
        recordId,
        fault: unclearRecordIdFault(recordId, unclearMatches),
      });
      continue;
    }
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

function sealedBlocksOf(
  layout: ParsedObsidianNoteLayout,
  section: SectionHeading,
): {
  readonly markedBlocks: readonly ObsidianSealedBlock[];
  readonly faultedKeys: ReadonlySet<BlockKey>;
  readonly findings: readonly SurfaceFinding[];
} {
  const findings: SurfaceFinding[] = layout.matchingSections.flatMap((span) =>
    span.faults.map((fault) => ({
      block: fault.key,
      kind: fault.kind,
      line: fault.line + 1,
      detail: fault.detail,
    })),
  );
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
      detail: refusalLine({
        problem: `Block key "${block.key}" is marked in two "${section}" sections.`,
        repair: "put back or remove the marker named.",
      }),
    });
  }
  const markedBlocks = layout.matchingSections
    .flatMap((span) => span.blocks)
    .filter((block) => !faultedKeys.has(block.key))
    .map((block) => ({
      ...block,
      sealedText: sealedTextOf(layout.read, block),
    }));
  return { markedBlocks, faultedKeys, findings };
}

function unmarkedBlocksForSegment(
  segmentLines: readonly string[],
  segmentStart: number,
): readonly { readonly plain: PlainBlock; readonly line: number }[] {
  const blocks: { readonly plain: PlainBlock; readonly line: number }[] = [];
  const unmarked = segmentLines.join("\n");
  const leading = sectionPlainLinesBeforeHeading(unmarked);
  if (leading !== null) {
    blocks.push({ plain: leading, line: segmentStart + 1 });
  }
  for (const parsed of parseSectionMarkdownBlocks(unmarked)) {
    blocks.push({ plain: parsed.plain, line: segmentStart + parsed.line });
  }
  return blocks;
}

function unmarkedBlocksOf(
  layout: ParsedObsidianNoteLayout,
): readonly { readonly plain: PlainBlock; readonly line: number }[] {
  const blocks: { readonly plain: PlainBlock; readonly line: number }[] = [];
  for (const span of layout.matchingSections) {
    let segmentStart = span.bodyStartLine;
    let segmentLines: string[] = [];
    for (let index = span.bodyStartLine; index < span.bodyEndLine; index += 1) {
      if (layout.read.insidePair[index] === true) {
        if (segmentLines.length > 0) {
          blocks.push(...unmarkedBlocksForSegment(segmentLines, segmentStart));
          segmentLines = [];
        }
        segmentStart = index + 1;
        continue;
      }
      segmentLines.push(layout.read.lines[index]?.text ?? "");
    }
    if (segmentLines.length > 0) {
      blocks.push(...unmarkedBlocksForSegment(segmentLines, segmentStart));
    }
  }
  return blocks;
}

type ObsidianNoteReadInput = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly relativePath: string;
  readonly filePath: string;
  readonly fileBytes: Buffer;
  readonly fileText: string;
  readonly parsedNote: Note;
  readonly revisionMap: WeakMap<SurfaceRevision, ObsidianRevisionInfo>;
  readonly handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>;
};

export function buildObsidianNoteRead(input: ObsidianNoteReadInput): NoteRead {
  const {
    recordId,
    section,
    relativePath,
    filePath,
    fileBytes,
    fileText,
    parsedNote,
    revisionMap,
    handleMap,
  } = input;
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
    const unwrapped = readCallout(marked.key, marked.sealedText.split("\n"));
    blocks.push({
      key: marked.key,
      plain: unwrapped.plain,
      sealedText: marked.sealedText,
      appearance: unwrapped.appearance,
      handle,
      adapterKey: null,
      line: marked.startLine + 1,
    });
  }

  const headings = splitMarkdownSections(bodyOf(parsedNote), 2).sections.map(
    (entry) => ({
      name: entry.name,
      hasContent: sectionContent(entry.body) !== "",
    }),
  );

  const unmarkedBlocks = unmarkedBlocksOf(layout);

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
    ...(unmarkedBlocks.length === 0 ? {} : { unmarkedBlocks }),
  };
}

export function decodeObsidianNoteBytes(
  bytes: Buffer,
  kind: "invalid-edit" | "unavailable",
  repair: string,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  const decoded = decodeUtf8(bytes);
  if (decoded.kind === "ok") return { ok: true, text: decoded.text };
  return { ok: false, fault: { kind, repair } };
}

export function decodeObsidianHeaderRefusal(
  fileBytes: Buffer,
  checkHeader: (text: string) => string | null,
): SurfaceFault | null {
  const decoded = decodeObsidianNoteBytes(
    fileBytes,
    "invalid-edit",
    "Save the note as valid UTF-8 and prepare the edit again.",
  );
  if (!decoded.ok) return decoded.fault;
  const unparsed = checkHeader(decoded.text);
  return unparsed === null ? null : { kind: "invalid-edit", repair: unparsed };
}

export const stoppedBeforeListRefusal: RecordListEntry = {
  kind: "refused",
  recordId: null,
  fault: {
    kind: "unavailable",
    repair: "Retry listing without an aborted signal.",
  },
};

export const stoppedListRefusal: RecordListEntry = {
  kind: "refused",
  recordId: null,
  fault: {
    kind: "unavailable",
    repair: refusalLine({
      problem: "The listing was cancelled before its last record.",
      repair: "run the command again without cancelling it.",
    }),
  },
};
