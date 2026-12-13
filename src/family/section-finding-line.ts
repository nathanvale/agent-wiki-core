import type { NoteRead } from "../note-surface/rules.ts";

export const sectionSealRuleLine =
  "Commands write the Relationship section. Your own writing goes under My notes.";

const maxFindingLineLength = 120;
const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

function codePointLength(text: string): number {
  return [...text].length;
}

function truncateByCodePoints(text: string, limit: number): string {
  let result = "";
  let count = 0;
  for (const { segment } of graphemeSegmenter.segment(text)) {
    const segmentLength = codePointLength(segment);
    if (count + segmentLength > limit) break;
    result += segment;
    count += segmentLength;
  }
  return result;
}

export function noteLabelOf(note: NoteRead): string {
  const title = note.context.headerFields["title"];
  if (typeof title === "string" && title.trim().length > 0) {
    return title.trim();
  }
  return note.recordId;
}

type SectionFindingAction =
  | { readonly command: string }
  | { readonly repair: string };

export function formatSectionFindingLine(
  input: {
    readonly summary: string;
    readonly noteLabel: string;
  } & SectionFindingAction,
): string {
  const action = "command" in input ? `Run: ${input.command}` : input.repair;
  const withNote = `${input.summary} on ${input.noteLabel}. ${action}`;
  if (codePointLength(withNote) <= maxFindingLineLength) return withNote;
  const withoutNote = `${input.summary}. ${action}`;
  if (codePointLength(withoutNote) <= maxFindingLineLength) return withoutNote;
  const truncated = `${truncateByCodePoints(withoutNote, maxFindingLineLength - 3)}...`;
  return `${truncated}\n${action}`;
}
