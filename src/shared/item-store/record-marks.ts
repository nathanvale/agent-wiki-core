import type { FamilyTable } from "../../family-table/rules.ts";
import type { RecordListEntry } from "../../note-surface/rules.ts";
import { textOrder } from "./fingerprints.ts";
import type { StoredRecordMark } from "./read.ts";

type RecordMarkCount = {
  readonly record: string;
  readonly itemCount: number;
};

type RecordMarkClassification = {
  readonly waiting: readonly RecordMarkCount[];
  readonly orphaned: readonly RecordMarkCount[];
};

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
      textOrder(left.record, right.record),
    ),
    orphaned: orphaned.toSorted((left, right) =>
      textOrder(left.record, right.record),
    ),
  };
}
