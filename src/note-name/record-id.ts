import type {
  NoteSurface,
  ReadOptions,
  RecordId,
  SurfaceFault,
} from "../note-surface/rules.ts";

export type RecordIdCheckOutcome =
  | { readonly kind: "free" }
  | { readonly kind: "held"; readonly path: string }
  | { readonly kind: "shared"; readonly paths: readonly string[] }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export async function checkRecordId(
  _surface: Pick<NoteSurface, "list">,
  _recordId: RecordId,
  _options?: ReadOptions,
): Promise<RecordIdCheckOutcome> {
  await Promise.resolve();
  return {
    kind: "refused",
    fault: {
      kind: "unavailable",
      repair: "Implement checkRecordId before calling it.",
    },
  };
}
