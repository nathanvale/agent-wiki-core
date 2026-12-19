import { refusalLine } from "../shared/refusal-line.ts";
import type { Note } from "../shared/rules.ts";
import { textOrder } from "../shared/text/rules.ts";
import type { RecordId, SurfaceFault } from "./rules.ts";

export function groupedByRecordId(notes: readonly Note[]): Map<string, Note[]> {
  const byId = new Map<string, Note[]>();
  for (const note of notes) {
    if (note.recordId === null) continue;
    byId.set(note.recordId, [...(byId.get(note.recordId) ?? []), note]);
  }
  return byId;
}

export function groupedUnclearRecordIds(
  notes: readonly Note[],
): Map<string, Note[]> {
  const byId = new Map<string, Note[]>();
  for (const note of notes) {
    if (note.recordIdReading.kind !== "unclear") continue;
    for (const recordId of [
      ...note.recordIdReading.candidates,
      ...note.recordIdReading.malformedValues,
    ]) {
      byId.set(recordId, [...(byId.get(recordId) ?? []), note]);
    }
  }
  return byId;
}

export function unclearRecordIdFault(
  recordId: RecordId,
  notes: readonly Note[],
): SurfaceFault {
  const paths = [...new Set(notes.map((note) => note.path))]
    .toSorted(textOrder)
    .join(", ");
  return {
    kind: "unsupported-content",
    repair: refusalLine({
      problem: `Note ${paths} has an unclear record_id referencing "${recordId}".`,
      repair: `fix the record_id header field in ${paths} so it holds one valid record ID and run the command again.`,
    }),
  };
}
