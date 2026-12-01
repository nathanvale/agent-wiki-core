import { headerPattern, markdownSectionSpans } from "../shared/rules.ts";
import type { MarkdownSectionSpan } from "../shared/rules.ts";

export type RawLine = {
  readonly text: string;
  readonly eol: string;
};

export type ParsedObsidianNoteLayout = {
  readonly rawText: string;
  readonly eol: "\r\n" | "\n";
  readonly rawLines: readonly RawLine[];
  readonly plainLines: readonly string[];
  readonly matchingSections: readonly MarkdownSectionSpan[];
};

export type BlockSpan = {
  readonly startLine: number;
  readonly endLine: number;
};

export type PlannedBlockEntry =
  | {
      readonly kind: "keep";
      readonly existing: BlockSpan;
    }
  | {
      readonly kind: "put";
      readonly renderedLines: readonly string[];
      readonly existing: BlockSpan | null;
    };

function detectLineEnding(rawText: string): "\r\n" | "\n" {
  return rawText.includes("\r\n") ? "\r\n" : "\n";
}

export function splitRawLines(rawText: string): readonly RawLine[] {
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

export function joinRawLines(lines: readonly RawLine[]): string {
  return lines.map((line) => `${line.text}${line.eol}`).join("");
}

function toRawLines(
  lines: readonly string[],
  eol: string,
  lastEol: string = eol,
): readonly RawLine[] {
  return lines.map((text, index) => ({
    text,
    eol: index === lines.length - 1 ? lastEol : eol,
  }));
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
  const startLine = bodyStartLineIndex(plainLines);
  const allSpans = markdownSectionSpans(plainLines, startLine, 2);
  const matchingSections = allSpans.filter(
    (span) => span.name === sectionHeading,
  );
  return { rawText, eol, rawLines, plainLines, matchingSections };
}

function isUnchangedPlan(
  existingBlocks: readonly BlockSpan[],
  planned: readonly PlannedBlockEntry[],
): boolean {
  if (planned.length !== existingBlocks.length) return false;
  for (let index = 0; index < planned.length; index += 1) {
    const entry = planned[index];
    const existing = existingBlocks[index];
    if (entry === undefined || existing === undefined) return false;
    if (entry.kind !== "keep" || entry.existing !== existing) return false;
  }
  return true;
}

function areExistingBlocksInOrder(
  planned: readonly PlannedBlockEntry[],
): boolean {
  let previousStart = -1;
  for (const entry of planned) {
    if (entry.existing === null) continue;
    if (entry.existing.startLine <= previousStart) return false;
    previousStart = entry.existing.startLine;
  }
  return true;
}

function ensureTrailingEol(output: RawLine[], eol: string): void {
  const last = output[output.length - 1];
  if (last !== undefined && last.eol === "") {
    output[output.length - 1] = { text: last.text, eol };
  }
}

function insertUnplacedBlocksAtSectionEnd(
  output: RawLine[],
  hasFollowingSection: boolean,
  blocks: readonly (readonly RawLine[])[],
  eol: string,
): void {
  while (
    output.length > 0 &&
    (output[output.length - 1]?.text.trim() ?? "") === ""
  ) {
    output.pop();
  }
  ensureTrailingEol(output, eol);
  for (const block of blocks) {
    output.push({ text: "", eol }, ...block);
  }
  if (hasFollowingSection) {
    output.push({ text: "", eol });
  }
}

function withLastLineEol(
  lines: readonly RawLine[],
  lastEol: string,
): readonly RawLine[] {
  const last = lines[lines.length - 1];
  if (last === undefined || last.eol === lastEol) return lines;
  return [...lines.slice(0, -1), { text: last.text, eol: lastEol }];
}

function rawLinesForEntry(
  entry: PlannedBlockEntry,
  rawLines: readonly RawLine[],
  eol: string,
  targetSlot: BlockSpan | null = entry.existing,
): readonly RawLine[] {
  const lastEol =
    targetSlot !== null ? (rawLines[targetSlot.endLine - 1]?.eol ?? eol) : eol;
  if (entry.kind === "keep") {
    return withLastLineEol(
      rawLines.slice(entry.existing.startLine, entry.existing.endLine),
      lastEol,
    );
  }
  return toRawLines(entry.renderedLines, eol, lastEol);
}

function skipRemovedBlock(
  output: RawLine[],
  rawLines: readonly RawLine[],
  existing: BlockSpan,
): number {
  let nextIndex = existing.endLine;
  const prevBlank =
    output.length > 0 && (output[output.length - 1]?.text.trim() ?? "") === "";
  const atEnd = nextIndex >= rawLines.length;
  const nextBlank = !atEnd && (rawLines[nextIndex]?.text.trim() ?? "") === "";
  if (prevBlank && atEnd) {
    output.pop();
    return nextIndex;
  }
  if (prevBlank && nextBlank) {
    nextIndex += 1;
  }
  return nextIndex;
}

function appendToBlockMap(
  map: Map<number, (readonly RawLine[])[]>,
  key: number,
  block: readonly RawLine[],
): void {
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, [block]);
  } else {
    existing.push(block);
  }
}

type PartitionedPlan = {
  readonly replacementByStart: ReadonlyMap<number, readonly RawLine[]>;
  readonly insertBeforeByStart: ReadonlyMap<
    number,
    readonly (readonly RawLine[])[]
  >;
  readonly insertAfterByStart: ReadonlyMap<
    number,
    readonly (readonly RawLine[])[]
  >;
  readonly unplacedPuts: readonly (readonly RawLine[])[];
};

function partitionInOrderPlan(
  planned: readonly PlannedBlockEntry[],
  rawLines: readonly RawLine[],
  eol: string,
): PartitionedPlan {
  const replacementByStart = new Map<number, readonly RawLine[]>();
  const insertBeforeByStart = new Map<number, (readonly RawLine[])[]>();
  const insertAfterByStart = new Map<number, (readonly RawLine[])[]>();
  const pendingBeforeFirst: (readonly RawLine[])[] = [];
  let lastExistingStart: number | null = null;
  let firstExistingStart: number | null = null;

  for (const entry of planned) {
    if (entry.existing === null) {
      if (entry.kind !== "put") continue;
      const blockLines = toRawLines(entry.renderedLines, eol);
      if (lastExistingStart === null) {
        pendingBeforeFirst.push(blockLines);
      } else {
        appendToBlockMap(insertAfterByStart, lastExistingStart, blockLines);
      }
      continue;
    }
    const start = entry.existing.startLine;
    if (firstExistingStart === null && pendingBeforeFirst.length > 0) {
      insertBeforeByStart.set(start, [...pendingBeforeFirst]);
      pendingBeforeFirst.length = 0;
    }
    firstExistingStart ??= start;
    replacementByStart.set(start, rawLinesForEntry(entry, rawLines, eol));
    lastExistingStart = start;
  }

  return {
    replacementByStart,
    insertBeforeByStart,
    insertAfterByStart,
    unplacedPuts: pendingBeforeFirst,
  };
}

function appendNewSection(
  layout: ParsedObsidianNoteLayout,
  sectionHeading: string,
  planned: readonly PlannedBlockEntry[],
): string {
  const trimmed = layout.rawText.replace(/[\r\n]+$/, "");
  const renderedBlocks = planned
    .map((entry) =>
      entry.kind === "put" ? entry.renderedLines.join(layout.eol) : "",
    )
    .filter((block) => block.length > 0)
    .join(`${layout.eol}${layout.eol}`);
  if (renderedBlocks === "") {
    return `${trimmed}${layout.eol}${layout.eol}## ${sectionHeading}${layout.eol}`;
  }
  return `${trimmed}${layout.eol}${layout.eol}## ${sectionHeading}${layout.eol}${layout.eol}${renderedBlocks}${layout.eol}`;
}

function findTrailingNonBlockEnd(
  rawLines: readonly RawLine[],
  start: number,
  limit: number,
): number {
  let end = limit;
  while (end > start && (rawLines[end - 1]?.text.trim() ?? "") === "") {
    end -= 1;
  }
  return end;
}

function trailingLimitForBlock(
  existingBlocks: readonly BlockSpan[],
  blockIndex: number,
  matchingSections: readonly MarkdownSectionSpan[],
  lineCount: number,
): number {
  const existing = existingBlocks[blockIndex];
  if (existing === undefined) return lineCount;
  const containingSection = matchingSections.find(
    (section) =>
      existing.startLine >= section.bodyStartLine &&
      existing.startLine < section.bodyEndLine,
  );
  const sectionEnd = containingSection?.bodyEndLine ?? lineCount;
  const nextBlock = existingBlocks[blockIndex + 1];
  return nextBlock === undefined
    ? sectionEnd
    : Math.min(nextBlock.startLine, sectionEnd);
}

function emitReplacedBlock(
  output: RawLine[],
  rawLines: readonly RawLine[],
  existing: BlockSpan,
  trailingEnd: number,
  replacement: readonly RawLine[],
  beforeBlocks: readonly (readonly RawLine[])[],
  afterBlocks: readonly (readonly RawLine[])[],
  eol: string,
): number {
  for (const block of beforeBlocks) {
    output.push(...block, { text: "", eol });
  }
  output.push(...replacement);
  if (afterBlocks.length === 0) {
    return existing.endLine;
  }
  if (trailingEnd > existing.endLine) {
    output.push(...rawLines.slice(existing.endLine, trailingEnd));
  }
  ensureTrailingEol(output, eol);
  for (const block of afterBlocks) {
    output.push({ text: "", eol }, ...block);
  }
  const nextLine = rawLines[trailingEnd];
  if (nextLine !== undefined && nextLine.text.trim() !== "") {
    output.push({ text: "", eol });
  }
  return trailingEnd;
}

function advanceBlockInOrder(
  output: RawLine[],
  rawLines: readonly RawLine[],
  existing: BlockSpan,
  trailingLimit: number,
  plan: PartitionedPlan,
  eol: string,
): number {
  const replacement = plan.replacementByStart.get(existing.startLine);
  if (replacement === undefined) {
    return skipRemovedBlock(output, rawLines, existing);
  }
  const trailingEnd = findTrailingNonBlockEnd(
    rawLines,
    existing.endLine,
    trailingLimit,
  );
  return emitReplacedBlock(
    output,
    rawLines,
    existing,
    trailingEnd,
    replacement,
    plan.insertBeforeByStart.get(existing.startLine) ?? [],
    plan.insertAfterByStart.get(existing.startLine) ?? [],
    eol,
  );
}

function partitionReorderedPlan(
  existingBlocks: readonly BlockSpan[],
  planned: readonly PlannedBlockEntry[],
  rawLines: readonly RawLine[],
  eol: string,
): PartitionedPlan {
  const replacementByStart = new Map<number, readonly RawLine[]>();
  const insertAfterByStart = new Map<number, (readonly RawLine[])[]>();
  const slotCount = Math.min(existingBlocks.length, planned.length);

  for (let index = 0; index < slotCount; index += 1) {
    const slot = existingBlocks[index];
    const entry = planned[index];
    if (slot === undefined || entry === undefined) continue;
    replacementByStart.set(
      slot.startLine,
      rawLinesForEntry(entry, rawLines, eol, slot),
    );
  }

  const lastSlot = existingBlocks[existingBlocks.length - 1];
  if (lastSlot !== undefined && planned.length > existingBlocks.length) {
    const trailing = planned
      .slice(existingBlocks.length)
      .map((entry) => rawLinesForEntry(entry, rawLines, eol, null));
    insertAfterByStart.set(lastSlot.startLine, trailing);
  }

  return {
    replacementByStart,
    insertBeforeByStart: new Map(),
    insertAfterByStart,
    unplacedPuts:
      existingBlocks.length === 0
        ? planned.map((entry) => rawLinesForEntry(entry, rawLines, eol, null))
        : [],
  };
}

function applyPartitionedPlan(
  layout: ParsedObsidianNoteLayout,
  existingBlocks: readonly BlockSpan[],
  plan: PartitionedPlan,
): string {
  const { rawLines, eol, matchingSections } = layout;
  const firstSection = matchingSections[0];
  if (firstSection === undefined) return layout.rawText;

  const existingByStart = new Map<
    number,
    { readonly block: BlockSpan; readonly trailingLimit: number }
  >(
    existingBlocks.map((block, blockIndex) => [
      block.startLine,
      {
        block,
        trailingLimit: trailingLimitForBlock(
          existingBlocks,
          blockIndex,
          matchingSections,
          rawLines.length,
        ),
      },
    ]),
  );
  const output: RawLine[] = [];
  let index = 0;
  let insertedUnplaced = plan.unplacedPuts.length === 0;

  while (index < rawLines.length) {
    if (!insertedUnplaced && index === firstSection.bodyEndLine) {
      insertUnplacedBlocksAtSectionEnd(output, true, plan.unplacedPuts, eol);
      insertedUnplaced = true;
    }
    const existing = existingByStart.get(index);
    if (existing !== undefined) {
      index = advanceBlockInOrder(
        output,
        rawLines,
        existing.block,
        existing.trailingLimit,
        plan,
        eol,
      );
      continue;
    }
    const line = rawLines[index];
    if (line !== undefined) output.push(line);
    index += 1;
  }

  if (!insertedUnplaced) {
    insertUnplacedBlocksAtSectionEnd(output, false, plan.unplacedPuts, eol);
  }
  return joinRawLines(output);
}

export function applySectionEditsToNote(
  layout: ParsedObsidianNoteLayout,
  sectionHeading: string,
  existingBlocks: readonly BlockSpan[],
  planned: readonly PlannedBlockEntry[],
): string {
  if (isUnchangedPlan(existingBlocks, planned)) {
    return layout.rawText;
  }
  if (layout.matchingSections.length === 0) {
    return appendNewSection(layout, sectionHeading, planned);
  }
  const plan = areExistingBlocksInOrder(planned)
    ? partitionInOrderPlan(planned, layout.rawLines, layout.eol)
    : partitionReorderedPlan(
        existingBlocks,
        planned,
        layout.rawLines,
        layout.eol,
      );
  return applyPartitionedPlan(layout, existingBlocks, plan);
}
