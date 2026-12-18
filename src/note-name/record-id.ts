import type { FamilyTable } from "../family-table/rules.ts";
import type {
  NoteSurfaceFactory,
  RecordId,
  SurfaceFault,
} from "../note-surface/rules.ts";
import { readRecords } from "../shared/markdown-files.ts";
import { familyTableOrFault } from "../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";
import { isRecordId, sharedNoteNamePath } from "./rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export type RecordIdCheckOutcome =
  | { readonly kind: "free" }
  | { readonly kind: "held"; readonly path: string }
  | { readonly kind: "shared" }
  | {
      readonly kind: "refused";
      readonly fault:
        | SurfaceFault
        | { readonly kind: "invalid-record-id"; readonly repair: string };
    };

export async function checkRecordId(input: {
  readonly wikiRoot: string;
  readonly recordId: RecordId;
  readonly noteSurface: NoteSurfaceFactory;
  readonly signal?: AbortSignal;
}): Promise<RecordIdCheckOutcome> {
  if (input.signal?.aborted === true) {
    return {
      kind: "refused",
      fault: {
        kind: "unavailable",
        repair: refusalLine({
          problem: "Record ID check was aborted.",
          repair: "retry checking the record ID without an aborted signal.",
        }),
      },
    };
  }
  if (!isRecordId(input.recordId)) {
    return {
      kind: "refused",
      fault: {
        kind: "invalid-record-id",
        repair: refusalLine({
          problem: `Record ID ${JSON.stringify(input.recordId)} is malformed: expected lower-case letters and digits in two or more runs joined by single underscores.`,
          repair: "form the ID with recordIdFromTitle.",
        }),
      },
    };
  }
  const declared = familyTableOrFault(input.wikiRoot);
  if (!declared.ok) {
    return { kind: "refused", fault: declared.fault };
  }
  const surface = input.noteSurface({
    wikiRoot: input.wikiRoot,
    families: declared.table.families.map((entry) => entry.family),
  });
  const listed = await filedRecords(
    surface,
    input.signal === undefined ? undefined : { signal: input.signal },
  );
  if (!listed.ok) {
    return { kind: "refused", fault: listed.fault };
  }
  const resolution = resolveFiledRecord(listed.filed, input.recordId);
  switch (resolution.kind) {
    case "none":
      return { kind: "free" };
    case "one":
      return { kind: "held", path: resolution.record.location.label };
    case "shared":
      return { kind: "shared" };
    case "refused":
      return { kind: "refused", fault: resolution.fault };
    default: {
      const unhandled: never = resolution;
      return unhandled;
    }
  }
}

export function checkSharedNoteName(input: {
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly plannedPath: string;
}): string | null {
  return sharedNoteNamePath(
    readRecords(input.wikiRoot),
    input.table,
    input.plannedPath,
  );
}
