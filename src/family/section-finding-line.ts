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
  if (withNote.length <= maxFindingLineLength) return withNote;
  const withoutNote = `${input.summary}. ${action}`;
  if (withoutNote.length <= maxFindingLineLength) return withoutNote;
  const truncated = `${withoutNote.slice(0, maxFindingLineLength - 3)}...`;
  return `${truncated}\n${action}`;
}
