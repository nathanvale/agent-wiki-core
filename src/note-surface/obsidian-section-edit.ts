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
import {
  bodyStartLineAfterHeader,
  markdownSectionSpans,
} from "../shared/rules.ts";
import type { BlockKey, SectionHeading } from "./rules.ts";

type ObsidianSection = {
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
  return bodyStartLineAfterHeader(normalized);
}

export function parseObsidianNoteLayout(
  rawText: string,
  sectionHeading: string,
): ParsedObsidianNoteLayout {
  const bodyStartLine = bodyStartLineIndex(readBlockMarkers(rawText, 0));
  const read = readBlockMarkers(rawText, bodyStartLine);
  const spans = markdownSectionSpans(
    read.lines.map((line) => line.text),
    bodyStartLine,
    2,
    { ignoreLines: read.insidePair },
  );
  const sections = spans.map((span) => {
    const region = {
      name: span.name,
      startLine: span.bodyStartLine,
      endLine: span.bodyEndLine,
    };
    return {
      name: span.name,
      headingLine: span.headingLine,
      bodyStartLine: span.bodyStartLine,
      bodyEndLine: span.bodyEndLine,
      ...blockMarkersIn(read, region),
      endsInFence: read.fenceOpenBefore[span.bodyEndLine] === true,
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
