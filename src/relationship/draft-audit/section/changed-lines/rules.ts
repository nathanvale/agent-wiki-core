import type { BlockKey, PlainBlock } from "../../../../note-surface/rules.ts";
import type { SectionBodyLine } from "../../../section/body/rules.ts";
import type { ParsedDraftBlock } from "../../parse/rules.ts";

export type DraftChangedLine =
  | {
      readonly kind: "added";
      readonly line: number;
      readonly text: string;
    }
  | {
      readonly kind: "removed";
      readonly text: string;
    };

type LineMatch = {
  readonly noteIndex: number;
  readonly draftIndex: number;
};

function nonBlankNoteBodyLines(plain: PlainBlock): readonly string[] {
  return plain
    .split("\n")
    .slice(1)
    .filter((line) => line.trim() !== "");
}

function nonBlankDraftBodyLines(
  bodyLines: readonly SectionBodyLine[],
): readonly SectionBodyLine[] {
  return bodyLines.filter((entry) => entry.text.trim() !== "");
}

function cellValue(
  table: readonly (readonly number[])[],
  i: number,
  j: number,
) {
  return table[i]?.[j] ?? 0;
}

function buildLcsTable(
  noteLines: readonly string[],
  draftLines: readonly SectionBodyLine[],
): readonly (readonly number[])[] {
  const rows = noteLines.length;
  const cols = draftLines.length;
  const table: number[][] = Array.from({ length: rows + 1 }, () =>
    Array.from({ length: cols + 1 }, () => 0),
  );
  for (let i = rows - 1; i >= 0; i -= 1) {
    const row = table[i];
    if (row === undefined) continue;
    for (let j = cols - 1; j >= 0; j -= 1) {
      row[j] =
        noteLines[i] === draftLines[j]?.text
          ? cellValue(table, i + 1, j + 1) + 1
          : Math.max(cellValue(table, i + 1, j), cellValue(table, i, j + 1));
    }
  }
  return table;
}

function traceLcsMatches(
  noteLines: readonly string[],
  draftLines: readonly SectionBodyLine[],
  table: readonly (readonly number[])[],
): readonly LineMatch[] {
  const matches: LineMatch[] = [];
  let i = 0;
  let j = 0;
  while (i < noteLines.length && j < draftLines.length) {
    if (noteLines[i] === draftLines[j]?.text) {
      matches.push({ noteIndex: i, draftIndex: j });
      i += 1;
      j += 1;
    } else if (cellValue(table, i + 1, j) >= cellValue(table, i, j + 1)) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return matches;
}

const maxLcsCells = 250_000;

function commonPrefixLength(
  noteLines: readonly string[],
  draftLines: readonly SectionBodyLine[],
): number {
  let prefix = 0;
  while (
    prefix < noteLines.length &&
    prefix < draftLines.length &&
    noteLines[prefix] === draftLines[prefix]?.text
  ) {
    prefix += 1;
  }
  return prefix;
}

function commonSuffixLength(
  noteLines: readonly string[],
  draftLines: readonly SectionBodyLine[],
  prefix: number,
): number {
  let suffix = 0;
  while (
    suffix < noteLines.length - prefix &&
    suffix < draftLines.length - prefix &&
    noteLines[noteLines.length - 1 - suffix] ===
      draftLines[draftLines.length - 1 - suffix]?.text
  ) {
    suffix += 1;
  }
  return suffix;
}

function replaceAllLines(
  noteLines: readonly string[],
  draftLines: readonly SectionBodyLine[],
): readonly DraftChangedLine[] {
  return [
    ...noteLines.map((text): DraftChangedLine => ({ kind: "removed", text })),
    ...draftLines.map(
      (entry): DraftChangedLine => ({
        kind: "added",
        line: entry.line,
        text: entry.text,
      }),
    ),
  ];
}

function diffBlockLines(
  noteLines: readonly string[],
  draftLines: readonly SectionBodyLine[],
): readonly DraftChangedLine[] {
  const prefix = commonPrefixLength(noteLines, draftLines);
  const suffix = commonSuffixLength(noteLines, draftLines, prefix);
  const middleNote = noteLines.slice(prefix, noteLines.length - suffix);
  const middleDraft = draftLines.slice(prefix, draftLines.length - suffix);
  if (
    middleNote.length === 0 ||
    middleDraft.length === 0 ||
    middleNote.length * middleDraft.length > maxLcsCells
  ) {
    return replaceAllLines(middleNote, middleDraft);
  }
  const table = buildLcsTable(middleNote, middleDraft);
  const sentinels = [
    ...traceLcsMatches(middleNote, middleDraft, table),
    { noteIndex: middleNote.length, draftIndex: middleDraft.length },
  ];
  const changes: DraftChangedLine[] = [];
  let noteCursor = 0;
  let draftCursor = 0;
  for (const match of sentinels) {
    for (const text of middleNote.slice(noteCursor, match.noteIndex)) {
      changes.push({ kind: "removed", text });
    }
    for (const entry of middleDraft.slice(draftCursor, match.draftIndex)) {
      changes.push({ kind: "added", line: entry.line, text: entry.text });
    }
    noteCursor = match.noteIndex + 1;
    draftCursor = match.draftIndex + 1;
  }
  return changes;
}

export function changedLinesForOtherBlocks(
  noteOtherBlocks: ReadonlyMap<BlockKey, PlainBlock>,
  draftOtherBlocks: readonly ParsedDraftBlock[],
): readonly DraftChangedLine[] {
  const changes: DraftChangedLine[] = [];
  const seenNoteKeys = new Set<BlockKey>();
  for (const draftBlock of draftOtherBlocks) {
    const notePlain = noteOtherBlocks.get(draftBlock.key) ?? null;
    if (notePlain !== null) {
      seenNoteKeys.add(draftBlock.key);
      if (notePlain === draftBlock.plain) continue;
      changes.push(
        ...diffBlockLines(
          nonBlankNoteBodyLines(notePlain),
          nonBlankDraftBodyLines(draftBlock.bodyLines),
        ),
      );
      continue;
    }
    for (const entry of nonBlankDraftBodyLines(draftBlock.bodyLines)) {
      changes.push({ kind: "added", line: entry.line, text: entry.text });
    }
  }
  for (const [key, notePlain] of noteOtherBlocks) {
    if (seenNoteKeys.has(key)) continue;
    for (const text of nonBlankNoteBodyLines(notePlain)) {
      changes.push({ kind: "removed", text });
    }
  }
  return changes;
}
