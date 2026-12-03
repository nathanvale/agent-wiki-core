import {
  blockLinesWithMarkers,
  blockMarkersIn,
  readBlockMarkers,
} from "../block-marker/rules.ts";
import {
  writeLinesAt,
  writeSectionBlocks,
} from "../block-marker/write/rules.ts";
import type {
  BlockMarkerFault,
  BlockMarkerRead,
  BlockMarkerSpan,
  BlockMarkerEdit,
  BlockMarkerOutcome,
} from "../block-marker/rules.ts";
import { headerPattern } from "../shared/rules.ts";
import type { BlockKey, SectionHeading } from "./rules.ts";

const sectionHeadingPattern = /^## (.+?)[ \t]*$/;

export type ObsidianSection = {
  readonly name: string;
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
  readonly blocks: readonly BlockMarkerSpan[];
  readonly faults: readonly BlockMarkerFault[];
  readonly faultedKeys: ReadonlySet<BlockKey>;
  readonly endsInFence: boolean;
};

export type ParsedObsidianNoteLayout = {
  readonly read: BlockMarkerRead;
  readonly sections: readonly ObsidianSection[];
  readonly matchingSections: readonly ObsidianSection[];
};

function bodyStartLineIndex(read: BlockMarkerRead): number {
  const normalized = read.lines
    .map((line) => line.text)
    .join("\n")
    .replace(/^\uFEFF/, "");
  const matched = headerPattern.exec(normalized);
  if (matched === null) return 0;
  const headerLines = matched[0].split("\n");
  return matched[0].endsWith("\n")
    ? headerLines.length - 1
    : headerLines.length;
}

function sectionHeadings(
  read: BlockMarkerRead,
  bodyStartLine: number,
): readonly { readonly name: string; readonly line: number }[] {
  const headings: { name: string; line: number }[] = [];
  for (let index = bodyStartLine; index < read.lines.length; index += 1) {
    if (read.insidePair[index] === true) continue;
    if (read.fenceOpenBefore[index] === true) continue;
    const name = sectionHeadingPattern
      .exec(read.lines[index]?.text ?? "")?.[1]
      ?.trim();
    if (name !== undefined) headings.push({ name, line: index });
  }
  return headings;
}

export function parseObsidianNoteLayout(
  rawText: string,
  sectionHeading: string,
): ParsedObsidianNoteLayout {
  const bodyStartLine = bodyStartLineIndex(readBlockMarkers(rawText, 0));
  const read = readBlockMarkers(rawText, bodyStartLine);
  const headings = sectionHeadings(read, bodyStartLine);
  const sections = headings.map((heading, index) => {
    const bodyEndLine = headings[index + 1]?.line ?? read.lines.length;
    const region = {
      name: heading.name,
      startLine: heading.line + 1,
      endLine: bodyEndLine,
    };
    return {
      name: heading.name,
      headingLine: heading.line,
      bodyStartLine: region.startLine,
      bodyEndLine,
      ...blockMarkersIn(read, region),
      endsInFence: read.fenceOpenBefore[bodyEndLine] === true,
    };
  });
  return {
    read,
    sections,
    matchingSections: sections.filter(
      (section) => section.name === sectionHeading,
    ),
  };
}

function addMissingSection(
  layout: ParsedObsidianNoteLayout,
  sectionHeading: SectionHeading,
  edits: readonly BlockMarkerEdit[],
  nextHeading: SectionHeading | null,
): BlockMarkerOutcome {
  const lines: string[] = [`## ${sectionHeading}`];
  for (const edit of edits) {
    if (edit.kind !== "put") continue;
    lines.push("", ...blockLinesWithMarkers(edit.key, edit.interior));
  }
  const next =
    nextHeading === null
      ? undefined
      : layout.sections.find((section) => section.name === nextHeading);
  return writeLinesAt(
    layout.read,
    next?.headingLine ?? layout.read.lines.length,
    lines,
  );
}

export function applySectionEditsToNote(
  layout: ParsedObsidianNoteLayout,
  sectionHeading: SectionHeading,
  existingBlocks: readonly BlockMarkerSpan[],
  edits: readonly BlockMarkerEdit[],
  nextHeading: SectionHeading | null,
): BlockMarkerOutcome {
  const section = layout.matchingSections[0];
  if (section === undefined) {
    if (edits.length === 0) return { ok: true, text: layout.read.text };
    return addMissingSection(layout, sectionHeading, edits, nextHeading);
  }
  return writeSectionBlocks(
    layout.read,
    {
      name: section.name,
      startLine: section.bodyStartLine,
      endLine: section.bodyEndLine,
    },
    existingBlocks,
    edits,
  );
}
