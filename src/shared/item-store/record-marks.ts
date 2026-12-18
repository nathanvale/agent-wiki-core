import type { Database } from "bun:sqlite";
import type { FamilyTable } from "../../family-table/rules.ts";
import type { RecordListEntry } from "../../note-surface/rules.ts";
import type { StoreRefusalReason } from "./rules.ts";
import { textOrder } from "../text/rules.ts";
import type { ItemSubjectResolution } from "./item-subject.ts";
import type { RecordMark, StoredRecordMark } from "./read.ts";
import { refusalLine } from "../refusal-line.ts";

const invalidRecordMarkMessage = refusalLine({
  problem:
    "The item store cannot be used: the store holds an invalid record mark.",
  repair:
    "restore a clean store file or run a store upgrade from a valid store. A broken store is never read as an empty one.",
});

function parseRecordMark(value: string): RecordMark | null {
  if (value === "filed" || value === "unfiled") return value;
  return null;
}

function currentItemCountsByRecord(database: Database): Map<string, number> {
  return new Map(
    database
      .query<{ record: string; item_count: number }, []>(
        "SELECT record, COUNT(*) AS item_count FROM revisions WHERE record IS NOT NULL AND arrival IN (SELECT MAX(arrival) FROM revisions GROUP BY source, id) GROUP BY record",
      )
      .all()
      .map((row) => [row.record, row.item_count]),
  );
}

export function readStoredRecordMarks(itemStore: Database):
  | { readonly kind: "marks"; readonly marks: readonly StoredRecordMark[] }
  | {
      readonly kind: "refused";
      readonly reason: StoreRefusalReason;
      readonly message: string;
    } {
  const counts = currentItemCountsByRecord(itemStore);
  const rows = itemStore
    .query<{ record: string; mark: string }, []>(
      "SELECT record, mark FROM record_marks ORDER BY record",
    )
    .all();
  const marks: StoredRecordMark[] = [];
  for (const row of rows) {
    const mark = parseRecordMark(row.mark);
    if (mark === null) {
      return {
        kind: "refused",
        reason: "corrupt",
        message: invalidRecordMarkMessage,
      };
    }
    marks.push({
      record: row.record,
      mark,
      itemCount: counts.get(row.record) ?? 0,
    });
  }
  return { kind: "marks", marks };
}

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

function allowedFamiliesFrom(
  table: FamilyTable,
  enabledFamilies: readonly string[],
): ReadonlySet<string> {
  const declaredFamilies = new Set(table.families.map((entry) => entry.family));
  return new Set(
    enabledFamilies.filter((family) => declaredFamilies.has(family)),
  );
}

export function waitingAndOrphanedRecordMarks(
  records: readonly RecordListEntry[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
  marks: readonly StoredRecordMark[],
): RecordMarkClassification {
  const covered = coveredRecordIdsFrom(
    records,
    allowedFamiliesFrom(table, enabledFamilies),
  );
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

export function missingPeopleListRecords(
  records: readonly RecordListEntry[],
  table: FamilyTable,
  enabledFamilies: readonly string[],
  resolvedItems: readonly { readonly resolution: ItemSubjectResolution }[],
): readonly RecordMarkCount[] {
  const covered = coveredRecordIdsFrom(
    records,
    allowedFamiliesFrom(table, enabledFamilies),
  );
  const counts = new Map<string, number>();
  for (const entry of resolvedItems) {
    if (entry.resolution.kind !== "linked") continue;
    if (covered.has(entry.resolution.record)) continue;
    counts.set(
      entry.resolution.record,
      (counts.get(entry.resolution.record) ?? 0) + 1,
    );
  }
  return [...counts.entries()]
    .map(([record, itemCount]) => ({ record, itemCount }))
    .toSorted((left, right) => textOrder(left.record, right.record));
}
