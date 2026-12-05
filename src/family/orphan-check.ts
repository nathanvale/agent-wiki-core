import type { FamilyTable } from "../family-table/rules.ts";
import type { RecordListEntry } from "../note-surface/rules.ts";
import { readRecordMarks } from "../shared/item-store/read.ts";
import type { StoredRecordMark } from "../shared/item-store/read.ts";
import { waitingAndOrphanedRecordMarks } from "../shared/item-store/record-marks.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import type { Finding } from "./rules.ts";
import { resolveFamilyItemStore } from "./surface-check.ts";
import type { SurfaceCheckOptions } from "./surface-check.ts";

type OrphanCheckOutcome =
  | { readonly kind: "ok"; readonly findings: readonly Finding[] }
  | { readonly kind: "refused"; readonly message: string };

export function orphanedItemFindings(
  records: readonly RecordListEntry[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
  marks: readonly StoredRecordMark[],
): readonly Finding[] {
  const { orphaned } = waitingAndOrphanedRecordMarks(
    records,
    table,
    enabledFamilies,
    marks,
  );
  return orphaned.map((entry) => {
    const itemNoun = entry.itemCount === 1 ? "item" : "items";
    return {
      path: "wiki/",
      check: "item-store",
      kind: "orphaned-items",
      detail: `Record "${entry.record}" has ${String(entry.itemCount)} orphaned ${itemNoun} and no filed note of an enabled family. Repair: file a note with that record ID again.`,
    };
  });
}

export async function orphanCheckFindings(
  cli: string,
  wikiRoot: string,
  table: FamilyTable,
  options: SurfaceCheckOptions,
): Promise<OrphanCheckOutcome> {
  if (options.ingestion === undefined || options.noteSurface === undefined) {
    return { kind: "ok", findings: [] };
  }
  const resolved = resolveFamilyItemStore(cli, wikiRoot, options);
  switch (resolved.kind) {
    case "none":
      return { kind: "ok", findings: [] };
    case "refused":
      return { kind: "refused", message: resolved.message };
    case "store":
      break;
    default: {
      const unhandled: never = resolved;
      return unhandled;
    }
  }
  const marksOutcome = readRecordMarks(resolved.selection);
  switch (marksOutcome.kind) {
    case "no-store":
      return { kind: "ok", findings: [] };
    case "refused":
      return { kind: "refused", message: marksOutcome.message };
    case "marks":
      break;
    default: {
      const unhandled: never = marksOutcome;
      return unhandled;
    }
  }
  const surface = options.noteSurface({
    wikiRoot,
    families: options.ingestion.families,
  });
  const listed: RecordListEntry[] = [];
  for await (const entry of surface.list()) {
    if (entry.kind === "refused" && entry.recordId === null) {
      return { kind: "refused", message: surfaceRefusalMessage(entry.fault) };
    }
    listed.push(entry);
  }
  return {
    kind: "ok",
    findings: orphanedItemFindings(
      listed,
      table,
      options.ingestion.families,
      marksOutcome.marks,
    ),
  };
}
