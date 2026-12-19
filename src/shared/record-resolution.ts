import type { FamilyTable } from "../family-table/rules.ts";
import type {
  NoteSurface,
  NoteSurfaceFactory,
  ReadOptions,
  RecordId,
  RecordListEntry,
  SurfaceFault,
} from "../note-surface/rules.ts";

type FiledRecordEntry = Extract<RecordListEntry, { readonly kind: "record" }>;

type FiledRecords = {
  readonly records: ReadonlyMap<RecordId, FiledRecordEntry>;
  readonly holders: ReadonlyMap<RecordId, string>;
  readonly shared: ReadonlySet<RecordId>;
  readonly refused: ReadonlyMap<RecordId, SurfaceFault>;
};

type FiledRecordsOutcome =
  | { readonly ok: true; readonly filed: FiledRecords }
  | { readonly ok: false; readonly fault: SurfaceFault };

const recordListHolders = new WeakMap<
  AsyncIterable<RecordListEntry>,
  ReadonlyMap<RecordId, string>
>();

export function setRecordListNotePaths(
  list: AsyncIterable<RecordListEntry>,
  notePathsByRecordId: ReadonlyMap<RecordId, string>,
): void {
  recordListHolders.set(list, notePathsByRecordId);
}

function extraHoldersFromList(
  listed: AsyncIterable<RecordListEntry>,
  records: ReadonlyMap<RecordId, FiledRecordEntry>,
  shared: ReadonlySet<RecordId>,
  refused: ReadonlyMap<RecordId, SurfaceFault>,
): ReadonlyMap<RecordId, string> {
  const holders = new Map<RecordId, string>();
  const attachedHolders = recordListHolders.get(listed);
  if (attachedHolders === undefined) return holders;
  for (const [recordId, notePath] of attachedHolders) {
    if (
      records.has(recordId) ||
      shared.has(recordId) ||
      refused.has(recordId)
    ) {
      continue;
    }
    holders.set(recordId, notePath);
  }
  return holders;
}

export async function filedRecords(
  surface: Pick<NoteSurface, "list">,
  options?: ReadOptions,
): Promise<FiledRecordsOutcome> {
  const records = new Map<RecordId, FiledRecordEntry>();
  const shared = new Set<RecordId>();
  const refused = new Map<RecordId, SurfaceFault>();
  const listed = surface.list(options);
  for await (const entry of listed) {
    if (entry.kind === "refused") {
      if (entry.recordId === null) {
        return { ok: false, fault: entry.fault };
      }
      if (entry.fault.kind === "ambiguous-record") {
        records.delete(entry.recordId);
        shared.add(entry.recordId);
        continue;
      }
      refused.set(entry.recordId, entry.fault);
      continue;
    }
    if (shared.has(entry.recordId)) continue;
    if (records.has(entry.recordId)) {
      records.delete(entry.recordId);
      shared.add(entry.recordId);
      continue;
    }
    records.set(entry.recordId, entry);
  }
  const holders = extraHoldersFromList(listed, records, shared, refused);
  return { ok: true, filed: { records, holders, shared, refused } };
}

type RecordResolution =
  | { readonly kind: "one"; readonly record: FiledRecordEntry }
  | { readonly kind: "none" }
  | { readonly kind: "shared" }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export function listWikiFiledRecords(input: {
  readonly wikiRoot: string;
  readonly table: Pick<FamilyTable, "families">;
  readonly noteSurface: NoteSurfaceFactory;
  readonly signal?: AbortSignal;
}): Promise<FiledRecordsOutcome> {
  const surface = input.noteSurface({
    wikiRoot: input.wikiRoot,
    families: input.table.families.map((entry) => entry.family),
  });
  return filedRecords(
    surface,
    input.signal === undefined ? undefined : { signal: input.signal },
  );
}

export function resolveFiledRecord(
  filed: Pick<FiledRecords, "records" | "shared" | "refused">,
  recordId: RecordId,
): RecordResolution {
  if (filed.shared.has(recordId)) return { kind: "shared" };
  const fault = filed.refused.get(recordId);
  if (fault !== undefined) return { kind: "refused", fault };
  const only = filed.records.get(recordId);
  if (only === undefined) return { kind: "none" };
  return { kind: "one", record: only };
}
