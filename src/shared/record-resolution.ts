import { placementOf } from "../family-table/rules.ts";
import type { FamilyTable } from "../family-table/rules.ts";
import type { Note } from "./rules.ts";

export type FiledRecords = {
  readonly enabled: ReadonlyMap<string, readonly Note[]>;
  readonly anyFamily: ReadonlyMap<string, readonly Note[]>;
};

function sitsDirectlyIn(notePath: string, folder: string): boolean {
  return (
    notePath.startsWith(folder) && !notePath.slice(folder.length).includes("/")
  );
}

function grouped(notes: readonly Note[]): Map<string, Note[]> {
  const byId = new Map<string, Note[]>();
  for (const note of notes) {
    if (note.recordId === null) continue;
    byId.set(note.recordId, [...(byId.get(note.recordId) ?? []), note]);
  }
  return byId;
}

export function filedRecords(
  records: readonly Note[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
): FiledRecords {
  const filed = records.flatMap((note) => {
    const placement = placementOf(note, table);
    if (
      (placement.kind !== "family-folder" &&
        placement.kind !== "family-free") ||
      placement.effectiveFamily === null ||
      !sitsDirectlyIn(note.path, placement.folder)
    )
      return [];
    return [{ note, family: placement.effectiveFamily.family }];
  });
  return {
    enabled: grouped(
      filed
        .filter((entry) => enabledFamilies.includes(entry.family))
        .map((entry) => entry.note),
    ),
    anyFamily: grouped(filed.map((entry) => entry.note)),
  };
}

export type RecordResolution =
  | { readonly kind: "one"; readonly note: Note }
  | { readonly kind: "none" }
  | { readonly kind: "shared"; readonly count: number };

export function resolveFiledRecord(
  filed: FiledRecords,
  recordId: string,
): RecordResolution {
  const anyMatches = filed.anyFamily.get(recordId) ?? [];
  if (anyMatches.length > 1)
    return { kind: "shared", count: anyMatches.length };
  const matches = filed.enabled.get(recordId) ?? [];
  const [only] = matches;
  if (only === undefined) return { kind: "none" };
  return { kind: "one", note: only };
}
