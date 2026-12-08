import { checkRecordId as checkRecordIdWithSurface } from "../note-name/record-id.ts";
import type { RecordIdCheckOutcome } from "../note-name/record-id.ts";
import { obsidianNoteSurface } from "../note-surface/obsidian.ts";
import type { NoteSurfaceFactory, RecordId } from "../note-surface/rules.ts";

export function checkRecordId(input: {
  readonly wikiRoot: string;
  readonly recordId: RecordId;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly signal?: AbortSignal;
}): Promise<RecordIdCheckOutcome> {
  return checkRecordIdWithSurface({
    ...input,
    noteSurface: input.noteSurface ?? obsidianNoteSurface,
  });
}

export type { RecordIdCheckOutcome };
export {
  checkNoteNameBytes,
  expectedNotePath,
  firstHeading,
  noteNameByteLimit,
  noteNameFromTitle,
  noteTitle,
  recordIdFromTitle,
} from "../note-name/rules.ts";
export type {
  NoteNameBytesOutcome,
  RecordIdOutcome,
  RecordIdRefusalKind,
} from "../note-name/rules.ts";
