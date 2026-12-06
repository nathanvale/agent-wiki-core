import type {
  NoteSurface,
  ReadOptions,
  RecordId,
  RecordListEntry,
  SurfaceFault,
} from "../note-surface/rules.ts";

type FiledRecordEntry = Extract<RecordListEntry, { readonly kind: "record" }>;

type FiledRecords = {
  readonly records: ReadonlyMap<RecordId, FiledRecordEntry>;
  readonly shared: ReadonlySet<RecordId>;
  readonly sharedRecords: ReadonlyMap<RecordId, readonly FiledRecordEntry[]>;
  readonly refused: ReadonlyMap<RecordId, SurfaceFault>;
};

type FiledRecordsOutcome =
  | { readonly ok: true; readonly filed: FiledRecords }
  | { readonly ok: false; readonly fault: SurfaceFault };

type MutableFiledRecords = {
  readonly records: Map<RecordId, FiledRecordEntry>;
  readonly shared: Set<RecordId>;
  readonly sharedRecords: Map<RecordId, FiledRecordEntry[]>;
  readonly refused: Map<RecordId, SurfaceFault>;
};

function addSharedEntries(
  sharedRecords: Map<RecordId, FiledRecordEntry[]>,
  recordId: RecordId,
  entries: readonly FiledRecordEntry[],
): void {
  const existing = sharedRecords.get(recordId);
  if (existing !== undefined) {
    existing.push(...entries);
  } else {
    sharedRecords.set(recordId, [...entries]);
  }
}

function recordRefusedEntry(
  state: MutableFiledRecords,
  entry: Extract<RecordListEntry, { readonly kind: "refused" }>,
): SurfaceFault | null {
  if (entry.recordId === null) {
    return entry.fault;
  }
  if (entry.fault.kind === "ambiguous-record") {
    const previous = state.records.get(entry.recordId);
    if (previous !== undefined) {
      state.records.delete(entry.recordId);
      addSharedEntries(state.sharedRecords, entry.recordId, [previous]);
    }
    state.shared.add(entry.recordId);
    return null;
  }
  state.refused.set(entry.recordId, entry.fault);
  return null;
}

function recordFiledEntry(
  state: MutableFiledRecords,
  entry: FiledRecordEntry,
): void {
  if (state.shared.has(entry.recordId)) {
    addSharedEntries(state.sharedRecords, entry.recordId, [entry]);
    return;
  }
  const previous = state.records.get(entry.recordId);
  if (previous !== undefined) {
    state.records.delete(entry.recordId);
    state.shared.add(entry.recordId);
    addSharedEntries(state.sharedRecords, entry.recordId, [previous, entry]);
    return;
  }
  state.records.set(entry.recordId, entry);
}

export async function filedRecords(
  surface: Pick<NoteSurface, "list">,
  options?: ReadOptions,
): Promise<FiledRecordsOutcome> {
  const state: MutableFiledRecords = {
    records: new Map<RecordId, FiledRecordEntry>(),
    shared: new Set<RecordId>(),
    sharedRecords: new Map<RecordId, FiledRecordEntry[]>(),
    refused: new Map<RecordId, SurfaceFault>(),
  };
  for await (const entry of surface.list(options)) {
    if (entry.kind === "refused") {
      const surfaceFault = recordRefusedEntry(state, entry);
      if (surfaceFault !== null) {
        return { ok: false, fault: surfaceFault };
      }
      continue;
    }
    recordFiledEntry(state, entry);
  }
  return { ok: true, filed: state };
}

type RecordResolution =
  | { readonly kind: "one"; readonly record: FiledRecordEntry }
  | { readonly kind: "none" }
  | { readonly kind: "shared"; readonly records: readonly FiledRecordEntry[] }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export function resolveFiledRecord(
  filed: FiledRecords,
  recordId: RecordId,
): RecordResolution {
  if (filed.shared.has(recordId)) {
    return {
      kind: "shared",
      records: filed.sharedRecords.get(recordId) ?? [],
    };
  }
  const fault = filed.refused.get(recordId);
  if (fault !== undefined) return { kind: "refused", fault };
  const only = filed.records.get(recordId);
  if (only === undefined) return { kind: "none" };
  return { kind: "one", record: only };
}
