import type { FamilyTable } from "../family-table/rules.ts";
import type { RecordListEntry } from "../note-surface/rules.ts";
import type { StoredRecordMark } from "../shared/item-store/read.ts";
import type { Finding } from "./rules.ts";

export function orphanedItemFindings(
  _records: readonly RecordListEntry[],
  _table: FamilyTable,
  _enabledFamilies: readonly string[],
  _marks: readonly StoredRecordMark[],
): readonly Finding[] {
  return [];
}
