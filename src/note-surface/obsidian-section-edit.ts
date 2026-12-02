import { headerPattern } from "../shared/rules.ts";
import {
  blockEndMarker,
  blockStartMarker,
  scanNoteBlockMarkers,
} from "./obsidian-markers.ts";
import type {
  BlockMarkerSpan,
  NoteBlockMarkers,
  SectionBlockMarkers,
} from "./obsidian-markers.ts";
import type { BlockKey, SectionHeading } from "./rules.ts";

export type RawLine = {
  readonly text: string;
  readonly eol: string;
};

export type ParsedObsidianNoteLayout = {
  readonly rawText: string;
  readonly eol: "\r\n" | "\n";
  readonly rawLines: readonly RawLine[];
  readonly plainLines: readonly string[];
  readonly marked: NoteBlockMarkers;
  readonly matchingSections: readonly SectionBlockMarkers[];
};

export type PlannedBlockEntry =
  | {
      readonly kind: "keep";
      readonly existing: BlockMarkerSpan;
    }
  | {
      readonly kind: "put";
      readonly key: BlockKey;
      readonly renderedLines: readonly string[];
      readonly existing: BlockMarkerSpan | null;
    };

export type SectionEditOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly repair: string };

function detectLineEnding(rawText: string): "\r\n" | "\n" {
  return rawText.includes("\r\n") ? "\r\n" : "\n";
}

function splitRawLines(rawText: string): readonly RawLine[] {
  const lines: RawLine[] = [];
  const linePattern = /([^\r\n]*)(\r\n|\n|\r|$)/g;
  let offset = 0;
  while (offset < rawText.length) {
    linePattern.lastIndex = offset;
    const match = linePattern.exec(rawText);
    if (match === null || match[0].length === 0) break;
    lines.push({ text: match[1] ?? "", eol: match[2] ?? "" });
    offset += match[0].length;
  }
  return lines;
}

function joinRawLines(lines: readonly RawLine[]): string {
  return lines.map((line) => `${line.text}${line.eol}`).join("");
}

function bodyStartLineIndex(plainLines: readonly string[]): number {
  const normalized = plainLines.join("\n").replace(/^\uFEFF/, "");
  const matched = headerPattern.exec(normalized);
  if (matched === null) return 0;
  const headerLines = matched[0].split("\n");
  return matched[0].endsWith("\n")
    ? headerLines.length - 1
    : headerLines.length;
}

export function parseObsidianNoteLayout(
  rawText: string,
  sectionHeading: string,
): ParsedObsidianNoteLayout {
  const eol = detectLineEnding(rawText);
  const rawLines = splitRawLines(rawText);
  const plainLines = rawLines.map((line) => line.text);
  const marked = scanNoteBlockMarkers(
    plainLines,
    bodyStartLineIndex(plainLines),
  );
  const matchingSections = marked.sections.filter(
    (section) => section.name === sectionHeading,
  );
  return { rawText, eol, rawLines, plainLines, marked, matchingSections };
}

function isBlank(line: RawLine | undefined): boolean {
  return line !== undefined && line.text.trim() === "";
}

function markedLines(
  key: BlockKey,
  renderedLines: readonly string[],
  eol: string,
): readonly RawLine[] {
  return [blockStartMarker(key), ...renderedLines, blockEndMarker(key)].map(
    (text) => ({ text, eol }),
  );
}

function sectionContentEnd(
  rawLines: readonly RawLine[],
  section: SectionBlockMarkers,
): number {
  let end = section.bodyEndLine;
  while (end > section.bodyStartLine && isBlank(rawLines[end - 1])) {
    end -= 1;
  }
  return end;
}

type Insertions = Map<number, (readonly RawLine[])[]>;

function planInsertions(
  layout: ParsedObsidianNoteLayout,
  section: SectionBlockMarkers,
  planned: readonly PlannedBlockEntry[],
):
  | { readonly ok: true; readonly insertions: Insertions }
  | { readonly ok: false; readonly repair: string } {
  const insertions: Insertions = new Map();
  for (let index = 0; index < planned.length; index += 1) {
    const entry = planned[index];
    if (entry?.kind !== "put" || entry.existing !== null) continue;
    const anchor = planned
      .slice(index + 1)
      .find((later) => later.existing !== null)?.existing;
    const position =
      anchor === undefined || anchor === null
        ? sectionContentEnd(layout.rawLines, section)
        : anchor.startLine;
    if (layout.marked.fenceOpenBefore[position] === true) {
      return {
        ok: false,
        repair: `An open code fence in "${section.name}" covers the place for block "${entry.key}"; close the fence, then run the command again.`,
      };
    }
    const atPosition = insertions.get(position) ?? [];
    atPosition.push(markedLines(entry.key, entry.renderedLines, layout.eol));
    insertions.set(position, atPosition);
  }
  return { ok: true, insertions };
}

type Emitter = {
  readonly output: RawLine[];
  needsBlankBefore: boolean;
  readonly eol: string;
};

function ensureTrailingEol(emitter: Emitter): void {
  const last = emitter.output[emitter.output.length - 1];
  if (last !== undefined && last.eol === "") {
    emitter.output[emitter.output.length - 1] = {
      text: last.text,
      eol: emitter.eol,
    };
  }
}

function emitOwnerLine(emitter: Emitter, line: RawLine): void {
  if (emitter.needsBlankBefore && !isBlank(line)) {
    emitter.output.push({ text: "", eol: emitter.eol });
  }
  emitter.needsBlankBefore = false;
  emitter.output.push(line);
}

function emitInsertedBlocks(
  emitter: Emitter,
  blocks: readonly (readonly RawLine[])[],
): void {
  ensureTrailingEol(emitter);
  for (const block of blocks) {
    const last = emitter.output[emitter.output.length - 1];
    if (last !== undefined && !isBlank(last)) {
      emitter.output.push({ text: "", eol: emitter.eol });
    }
    emitter.output.push(...block);
    emitter.needsBlankBefore = true;
  }
}

function skipRemovedBlock(
  emitter: Emitter,
  rawLines: readonly RawLine[],
  block: BlockMarkerSpan,
): number {
  const next = block.endLine + 1;
  const previousBlank = isBlank(emitter.output[emitter.output.length - 1]);
  if (previousBlank && next >= rawLines.length) {
    emitter.output.pop();
    return next;
  }
  return previousBlank && isBlank(rawLines[next]) ? next + 1 : next;
}

function emitPlannedBlock(
  emitter: Emitter,
  rawLines: readonly RawLine[],
  entry: PlannedBlockEntry,
  block: BlockMarkerSpan,
): void {
  const startLine = rawLines[block.startLine];
  const endLine = rawLines[block.endLine];
  if (startLine === undefined || endLine === undefined) return;
  if (entry.kind === "keep") {
    for (const line of rawLines.slice(block.startLine, block.endLine + 1)) {
      emitOwnerLine(emitter, line);
    }
    return;
  }
  emitOwnerLine(emitter, startLine);
  for (const text of entry.renderedLines) {
    emitter.output.push({ text, eol: emitter.eol });
  }
  emitter.output.push(endLine);
}

function rewriteSection(
  layout: ParsedObsidianNoteLayout,
  existingBlocks: readonly BlockMarkerSpan[],
  planned: readonly PlannedBlockEntry[],
  insertions: Insertions,
): string {
  const { rawLines } = layout;
  const plannedByStart = new Map<number, PlannedBlockEntry>();
  for (const entry of planned) {
    if (entry.existing !== null) {
      plannedByStart.set(entry.existing.startLine, entry);
    }
  }
  const existingByStart = new Map(
    existingBlocks.map((block) => [block.startLine, block]),
  );
  const emitter: Emitter = {
    output: [],
    needsBlankBefore: false,
    eol: layout.eol,
  };
  let index = 0;
  while (index <= rawLines.length) {
    const inserted = insertions.get(index);
    if (inserted !== undefined) emitInsertedBlocks(emitter, inserted);
    if (index === rawLines.length) break;
    const block = existingByStart.get(index);
    if (block !== undefined) {
      const entry = plannedByStart.get(index);
      if (entry === undefined) {
        index = skipRemovedBlock(emitter, rawLines, block);
        continue;
      }
      emitPlannedBlock(emitter, rawLines, entry, block);
      index = block.endLine + 1;
      continue;
    }
    const line = rawLines[index];
    if (line !== undefined) emitOwnerLine(emitter, line);
    index += 1;
  }
  return joinRawLines(emitter.output);
}

function newSectionLines(
  sectionHeading: SectionHeading,
  planned: readonly PlannedBlockEntry[],
  eol: string,
): readonly RawLine[] {
  const lines: RawLine[] = [{ text: `## ${sectionHeading}`, eol }];
  for (const entry of planned) {
    if (entry.kind !== "put") continue;
    lines.push(
      { text: "", eol },
      ...markedLines(entry.key, entry.renderedLines, eol),
    );
  }
  return lines;
}

function addMissingSection(
  layout: ParsedObsidianNoteLayout,
  sectionHeading: SectionHeading,
  planned: readonly PlannedBlockEntry[],
  nextHeading: SectionHeading | null,
): SectionEditOutcome {
  const sectionLines = newSectionLines(sectionHeading, planned, layout.eol);
  const next =
    nextHeading === null
      ? undefined
      : layout.marked.sections.find((section) => section.name === nextHeading);
  const position = next?.headingLine ?? layout.rawLines.length;
  if (layout.marked.fenceOpenBefore[position] === true) {
    return {
      ok: false,
      repair: `An open code fence covers the place for section "${sectionHeading}"; close the fence, then run the command again.`,
    };
  }
  const before = [...layout.rawLines.slice(0, position)];
  while (before.length > 0 && isBlank(before[before.length - 1])) before.pop();
  const emitter: Emitter = {
    output: before,
    needsBlankBefore: false,
    eol: layout.eol,
  };
  emitInsertedBlocks(emitter, [sectionLines]);
  for (const line of layout.rawLines.slice(position)) {
    emitOwnerLine(emitter, line);
  }
  if (next === undefined) ensureTrailingEol(emitter);
  return { ok: true, text: joinRawLines(emitter.output) };
}

export function applySectionEditsToNote(
  layout: ParsedObsidianNoteLayout,
  sectionHeading: SectionHeading,
  existingBlocks: readonly BlockMarkerSpan[],
  planned: readonly PlannedBlockEntry[],
  nextHeading: SectionHeading | null,
): SectionEditOutcome {
  const section = layout.matchingSections[0];
  if (section === undefined) {
    if (planned.length === 0) return { ok: true, text: layout.rawText };
    return addMissingSection(layout, sectionHeading, planned, nextHeading);
  }
  const placed = planInsertions(layout, section, planned);
  if (!placed.ok) return placed;
  return {
    ok: true,
    text: rewriteSection(layout, existingBlocks, planned, placed.insertions),
  };
}
