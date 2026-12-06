import type {
  NoteSurface,
  ReadOptions,
  RecordId,
  SurfaceFault,
} from "../note-surface/rules.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";

export type RecordIdCheckOutcome =
  | { readonly kind: "free" }
  | { readonly kind: "held"; readonly path: string }
  | { readonly kind: "shared"; readonly paths: readonly string[] }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export async function checkRecordId(
  surface: Pick<NoteSurface, "list">,
  recordId: RecordId,
  options?: ReadOptions,
): Promise<RecordIdCheckOutcome> {
  const listed = await filedRecords(surface, options);
  if (!listed.ok) {
    return { kind: "refused", fault: listed.fault };
  }
  const resolution = resolveFiledRecord(listed.filed, recordId);
  switch (resolution.kind) {
    case "none":
      return { kind: "free" };
    case "one":
      return { kind: "held", path: resolution.record.location.label };
    case "shared":
      return {
        kind: "shared",
        paths: resolution.records
          .map((entry) => entry.location.label)
          .toSorted(compareCodeUnits),
      };
    case "refused":
      return { kind: "refused", fault: resolution.fault };
    default: {
      const unhandled: never = resolution;
      return unhandled;
    }
  }
}
