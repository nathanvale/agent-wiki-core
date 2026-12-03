import { blockLinesWithMarkers } from "../rules.ts";
import type {
  BlockMarkerEdit,
  BlockMarkerOutcome,
  BlockMarkerRead,
  BlockMarkerSection,
  BlockMarkerSpan,
  TextLine,
} from "../rules.ts";

function isBlank(line: TextLine | undefined): boolean {
  return line !== undefined && line.text.trim() === "";
}

type Emitter = {
  readonly output: TextLine[];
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

function emitOwnerLine(emitter: Emitter, line: TextLine): void {
  if (emitter.needsBlankBefore && !isBlank(line)) {
    emitter.output.push({ text: "", eol: emitter.eol });
  }
  emitter.needsBlankBefore = false;
  emitter.output.push(line);
}

function emitInsertedLines(
  emitter: Emitter,
  runs: readonly (readonly string[])[],
): void {
  ensureTrailingEol(emitter);
  for (const run of runs) {
    const last = emitter.output[emitter.output.length - 1];
    if (last !== undefined && !isBlank(last)) {
      emitter.output.push({ text: "", eol: emitter.eol });
    }
    emitter.output.push(...run.map((text) => ({ text, eol: emitter.eol })));
    emitter.needsBlankBefore = true;
  }
}

function joinTextLines(lines: readonly TextLine[]): string {
  return lines.map((line) => `${line.text}${line.eol}`).join("");
}

export function writeLinesAt(
  read: BlockMarkerRead,
  position: number,
  lines: readonly string[],
): BlockMarkerOutcome {
  if (read.fenceOpenBefore[position] === true) {
    return {
      ok: false,
      repair:
        "An open code fence covers the place for the new lines; close the fence, then run the command again.",
    };
  }
  const emitter: Emitter = {
    output: [...read.lines.slice(0, position)],
    needsBlankBefore: false,
    eol: read.eol,
  };
  emitInsertedLines(emitter, [lines]);
  for (const line of read.lines.slice(position)) emitOwnerLine(emitter, line);
  return { ok: true, text: joinTextLines(emitter.output) };
}

function sectionContentEnd(
  read: BlockMarkerRead,
  section: BlockMarkerSection,
): number {
  let end = section.endLine;
  while (end > section.startLine && isBlank(read.lines[end - 1])) end -= 1;
  return end;
}

function planInsertions(
  read: BlockMarkerRead,
  section: BlockMarkerSection,
  edits: readonly BlockMarkerEdit[],
):
  | { readonly ok: true; readonly insertions: Map<number, string[][]> }
  | { readonly ok: false; readonly repair: string } {
  const insertions = new Map<number, string[][]>();
  for (let index = 0; index < edits.length; index += 1) {
    const edit = edits[index];
    if (edit?.kind !== "put" || edit.block !== null) continue;
    const anchor = edits
      .slice(index + 1)
      .find((later) => later.block !== null)?.block;
    const position =
      anchor === undefined || anchor === null
        ? sectionContentEnd(read, section)
        : anchor.startLine;
    if (read.fenceOpenBefore[position] === true) {
      return {
        ok: false,
        repair: `An open code fence in "${section.name}" covers the place for block "${edit.key}"; close the fence, then run the command again.`,
      };
    }
    const atPosition = insertions.get(position) ?? [];
    atPosition.push([...blockLinesWithMarkers(edit.key, edit.interior)]);
    insertions.set(position, atPosition);
  }
  return { ok: true, insertions };
}

function skipRemovedBlock(
  emitter: Emitter,
  read: BlockMarkerRead,
  block: BlockMarkerSpan,
): number {
  const next = block.endLine + 1;
  const previousBlank = isBlank(emitter.output[emitter.output.length - 1]);
  if (previousBlank && next >= read.lines.length) {
    emitter.output.pop();
    return next;
  }
  return previousBlank && isBlank(read.lines[next]) ? next + 1 : next;
}

function emitEditedBlock(
  emitter: Emitter,
  read: BlockMarkerRead,
  edit: BlockMarkerEdit,
  block: BlockMarkerSpan,
): void {
  const startLine = read.lines[block.startLine];
  const endLine = read.lines[block.endLine];
  if (startLine === undefined || endLine === undefined) return;
  if (edit.kind === "keep") {
    for (const line of read.lines.slice(block.startLine, block.endLine + 1)) {
      emitOwnerLine(emitter, line);
    }
    return;
  }
  emitOwnerLine(emitter, startLine);
  for (const text of edit.interior) {
    emitter.output.push({ text, eol: emitter.eol });
  }
  emitter.output.push(endLine);
}

type SectionWrite = {
  readonly read: BlockMarkerRead;
  readonly emitter: Emitter;
  readonly insertions: ReadonlyMap<number, readonly (readonly string[])[]>;
  readonly existingByStart: ReadonlyMap<number, BlockMarkerSpan>;
  readonly editByStart: ReadonlyMap<number, BlockMarkerEdit>;
};

function writeStep(state: SectionWrite, index: number): number {
  const block = state.existingByStart.get(index);
  if (block === undefined) {
    const line = state.read.lines[index];
    if (line !== undefined) emitOwnerLine(state.emitter, line);
    return index + 1;
  }
  const edit = state.editByStart.get(index);
  if (edit === undefined) {
    const next = skipRemovedBlock(state.emitter, state.read, block);
    const afterBlock = block.endLine + 1;
    return next > afterBlock && state.insertions.has(afterBlock)
      ? afterBlock
      : next;
  }
  emitEditedBlock(state.emitter, state.read, edit, block);
  return block.endLine + 1;
}

export function writeSectionBlocks(
  read: BlockMarkerRead,
  section: BlockMarkerSection,
  existing: readonly BlockMarkerSpan[],
  edits: readonly BlockMarkerEdit[],
): BlockMarkerOutcome {
  const placed = planInsertions(read, section, edits);
  if (!placed.ok) return placed;
  const editByStart = new Map<number, BlockMarkerEdit>();
  for (const edit of edits) {
    if (edit.block !== null) editByStart.set(edit.block.startLine, edit);
  }
  const state: SectionWrite = {
    read,
    emitter: { output: [], needsBlankBefore: false, eol: read.eol },
    insertions: placed.insertions,
    existingByStart: new Map(existing.map((block) => [block.startLine, block])),
    editByStart,
  };
  let index = 0;
  while (index <= read.lines.length) {
    const inserted = state.insertions.get(index);
    if (inserted !== undefined) emitInsertedLines(state.emitter, inserted);
    if (index === read.lines.length) break;
    index = writeStep(state, index);
  }
  return { ok: true, text: joinTextLines(state.emitter.output) };
}
