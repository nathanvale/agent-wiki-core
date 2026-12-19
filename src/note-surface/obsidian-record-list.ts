import { asyncIterableFrom } from "../shared/note-surface.ts";
import { setRecordListNotePaths } from "../shared/record-resolution.ts";
import { refusalLine } from "../shared/refusal-line.ts";
import type { Note } from "../shared/rules.ts";
import { textOrder } from "../shared/text/rules.ts";
import type {
  ReadOptions,
  RecordId,
  RecordListEntry,
  SurfaceFault,
} from "./rules.ts";

export function groupedByRecordId(notes: readonly Note[]): Map<string, Note[]> {
  const byId = new Map<string, Note[]>();
  for (const note of notes) {
    if (note.recordId === null) continue;
    byId.set(note.recordId, [...(byId.get(note.recordId) ?? []), note]);
  }
  return byId;
}

export function groupedUnclearRecordIds(
  notes: readonly Note[],
): Map<string, Note[]> {
  const byId = new Map<string, Note[]>();
  for (const note of notes) {
    if (note.recordIdReading.kind !== "unclear") continue;
    for (const recordId of [
      ...note.recordIdReading.candidates,
      ...note.recordIdReading.malformedValues,
    ]) {
      byId.set(recordId, [...(byId.get(recordId) ?? []), note]);
    }
  }
  return byId;
}

export function unclearRecordIdFault(
  recordId: RecordId,
  notes: readonly Note[],
): SurfaceFault {
  const paths = [...new Set(notes.map((note) => note.path))]
    .toSorted(textOrder)
    .join(", ");
  return {
    kind: "unsupported-content",
    repair: refusalLine({
      problem: `Note ${paths} has an unclear record_id referencing "${recordId}".`,
      repair: `fix the record_id header field in ${paths} so it holds one valid record ID and run the command again.`,
    }),
  };
}

type HolderListingState =
  | {
      readonly ok: true;
      readonly holders: ReadonlyMap<string, readonly Note[]>;
      readonly unclear: ReadonlyMap<string, readonly Note[]>;
    }
  | { readonly ok: false };

function singleHoldersByRecordId(
  loaded: HolderListingState,
): ReadonlyMap<RecordId, string> {
  const byId = new Map<RecordId, string>();
  if (!loaded.ok) return byId;
  for (const [recordId, notes] of loaded.holders) {
    if (loaded.unclear.has(recordId) || notes.length !== 1) continue;
    const only = notes[0];
    if (only !== undefined) {
      byId.set(recordId, only.path);
    }
  }
  return byId;
}

export function createObsidianRecordList<
  TLoaded extends HolderListingState,
>(input: {
  readonly load: () => TLoaded;
  readonly entriesOf: (loaded: TLoaded) => readonly RecordListEntry[];
  readonly stoppedBefore: RecordListEntry;
  readonly stoppedDuring: RecordListEntry;
  readonly onStart: (scope: { records: TLoaded }) => void;
  readonly onRelease: (scope: { records: TLoaded }) => void;
  readonly options?: ReadOptions;
}): AsyncIterable<RecordListEntry> {
  if (input.options?.signal?.aborted === true) {
    return asyncIterableFrom([input.stoppedBefore]);
  }
  const iterable: AsyncIterable<RecordListEntry> = {
    [Symbol.asyncIterator](): AsyncIterator<RecordListEntry> {
      let scope: { records: TLoaded } | null = null;
      let entries: readonly RecordListEntry[] | null = null;
      let index = 0;
      let cancelReported = false;

      const release = (): void => {
        if (scope !== null) {
          input.onRelease(scope);
        }
        scope = null;
      };

      return {
        next(): Promise<IteratorResult<RecordListEntry>> {
          if (entries === null) {
            const loaded = input.load();
            scope = { records: loaded };
            input.onStart(scope);
            entries = input.entriesOf(loaded);
            setRecordListNotePaths(iterable, singleHoldersByRecordId(loaded));
          }
          const value = entries[index];
          if (value === undefined || cancelReported) {
            release();
            return Promise.resolve({ done: true, value: undefined });
          }
          if (input.options?.signal?.aborted === true) {
            release();
            cancelReported = true;
            return Promise.resolve({
              done: false,
              value: input.stoppedDuring,
            });
          }
          index += 1;
          return Promise.resolve({ done: false, value });
        },
        return(): Promise<IteratorResult<RecordListEntry>> {
          release();
          return Promise.resolve({ done: true, value: undefined });
        },
        throw(error?: unknown): Promise<IteratorResult<RecordListEntry>> {
          release();
          return Promise.reject(
            error instanceof Error ? error : new Error(String(error)),
          );
        },
      };
    },
  };
  return iterable;
}
