import type { FamilyTable } from "../../family-table/rules.ts";
import type { RecordListEntry } from "../../note-surface/rules.ts";
import type { StoredRecordMark } from "./read.ts";

type RecordMarkCount = {
  readonly record: string;
  readonly itemCount: number;
};

type RecordMarkClassification = {
  readonly waiting: readonly RecordMarkCount[];
  readonly orphaned: readonly RecordMarkCount[];
};

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function coveredRecordIdsFrom(
  records: readonly RecordListEntry[],
  allowedFamilies: ReadonlySet<string>,
): ReadonlySet<string> {
  const covered = new Set<string>();
  for (const entry of records) {
    if (entry.kind === "record") {
      if (allowedFamilies.has(entry.family)) {
        covered.add(entry.recordId);
      }
      continue;
    }
    if (entry.recordId !== null) {
      covered.add(entry.recordId);
    }
  }
  return covered;
}

export function waitingAndOrphanedRecordMarks(
  records: readonly RecordListEntry[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
  marks: readonly StoredRecordMark[],
): RecordMarkClassification {
  const declaredFamilies = new Set(table.families.map((entry) => entry.family));
  const allowedFamilies = new Set(
    enabledFamilies.filter((family) => declaredFamilies.has(family)),
  );
  const covered = coveredRecordIdsFrom(records, allowedFamilies);
  const waiting: RecordMarkCount[] = [];
  const orphaned: RecordMarkCount[] = [];
  for (const entry of marks) {
    if (covered.has(entry.record)) continue;
    if (entry.mark === "unfiled") {
      waiting.push({ record: entry.record, itemCount: entry.itemCount });
    } else if (entry.itemCount > 0) {
      orphaned.push({ record: entry.record, itemCount: entry.itemCount });
    }
  }
  return {
    waiting: waiting.toSorted((left, right) =>
      compareCodeUnits(left.record, right.record),
    ),
    orphaned: orphaned.toSorted((left, right) =>
      compareCodeUnits(left.record, right.record),
    ),
  };
}
