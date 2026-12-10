import type { NoteRead } from "../note-surface/rules.ts";

export const sectionSealRuleLine =
  "Commands write the Relationship section. Your own writing goes under My notes.";

const maxFindingLineLength = 120;

export function noteLabelOf(note: NoteRead): string {
  const title = note.context.headerFields["title"];
  if (typeof title === "string" && title.trim().length > 0) {
    return title.trim();
  }
  return note.recordId;
}

export function formatSectionFindingLine(input: {
  readonly summary: string;
  readonly noteLabel: string;
  readonly command: string;
}): string {
  const withNote = `${input.summary} on ${input.noteLabel}. Run: ${input.command}`;
  if (withNote.length <= maxFindingLineLength) return withNote;
  const withoutNote = `${input.summary}. Run: ${input.command}`;
  if (withoutNote.length <= maxFindingLineLength) return withoutNote;
  const truncated = `${withoutNote.slice(0, maxFindingLineLength - 3)}...`;
  return `${truncated}\nRun: ${input.command}`;
}
