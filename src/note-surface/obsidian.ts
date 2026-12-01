import { join } from "node:path";
import {
  obsidianWriteFaultPoints,
  readFileBytesOptional,
  removeLeftoverTempFile,
  replaceSectionInNote,
  writeNoteFileAtomic,
} from "./obsidian-file.ts";
import type {
  ObsidianSurfaceHooks,
  ObsidianWriteStage,
} from "./obsidian-file.ts";
import {
  buildObsidianNoteRead,
  listEntriesForMount,
  loadFiledRecords,
  validateAndRenderEdit,
} from "./obsidian-records.ts";
import type {
  ObsidianHandleBinding,
  ObsidianRevisionInfo,
} from "./obsidian-records.ts";
import { preparedPublication, privacyLevelExceeds } from "./rules.ts";
import type {
  NativeBlockHandle,
  NoteSurface,
  PreflightOutcome,
  PrepareInput,
  PrepareOutcome,
  PreparedPublication,
  PublishOutcome,
  PublishRun,
  ReadOptions,
  ReadOutcome,
  RecordId,
  RecordListEntry,
  SectionHeading,
  SurfaceMount,
  SurfaceProfile,
  SurfaceRevision,
} from "./rules.ts";

export { obsidianWriteFaultPoints };
export type { ObsidianSurfaceHooks, ObsidianWriteStage };

const obsidianSurfaceProfile: SurfaceProfile = Object.freeze({
  surface: "obsidian",
  notes: "files",
  publication: "atomic-file",
  folding: "default",
  highestLevel: "high",
  history: "git",
});

type PreparedPlan = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly filePath: string;
  readonly baseBytes: Buffer;
  readonly nextBytes: Buffer;
  readonly changed: boolean;
};

function asyncIterableFrom<Item>(items: readonly Item[]): AsyncIterable<Item> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<Item> {
      let index = 0;
      return {
        next(): Promise<IteratorResult<Item>> {
          if (index >= items.length) {
            return Promise.resolve({ done: true, value: undefined });
          }
          const value = items[index];
          index += 1;
          if (value === undefined) {
            return Promise.resolve({ done: true, value: undefined });
          }
          return Promise.resolve({ done: false, value });
        },
      };
    },
  };
}

export function createObsidianNoteSurface(
  mount: SurfaceMount,
  hooks?: ObsidianSurfaceHooks,
): NoteSurface {
  const revisionMap = new WeakMap<SurfaceRevision, ObsidianRevisionInfo>();
  const handleMap = new WeakMap<NativeBlockHandle, ObsidianHandleBinding>();
  const preparedMap = new WeakMap<PreparedPublication, PreparedPlan>();

  function readNoteFromDisk(
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
  ): ReadOutcome {
    if (options?.signal?.aborted === true) {
      return {
        kind: "refused",
        fault: {
          kind: "unavailable",
          repair: "Retry the read without an aborted signal.",
        },
      };
    }
    const loaded = loadFiledRecords(mount);
    if (!loaded.ok) {
      return { kind: "refused", fault: loaded.fault };
    }
    const anyMatches = loaded.anyFamily.get(recordId) ?? [];
    if (anyMatches.length > 1) {
      return {
        kind: "refused",
        fault: {
          kind: "ambiguous-record",
          repair: `Remove the duplicate record_id "${recordId}" so only one filed note carries it.`,
        },
      };
    }
    const enabledMatches = loaded.enabled.get(recordId) ?? [];
    const target = enabledMatches[0];
    if (target === undefined) {
      return {
        kind: "refused",
        fault: {
          kind: "missing-record",
          repair: `File a record with record_id "${recordId}" before reading "${section}".`,
        },
      };
    }
    const filePath = join(mount.wikiRoot, target.path);
    const fileBytes = readFileBytesOptional(filePath);
    if (fileBytes === null) {
      return {
        kind: "refused",
        fault: {
          kind: "unavailable",
          repair: `Ensure "${target.path}" is readable on disk.`,
        },
      };
    }
    return {
      kind: "read",
      note: buildObsidianNoteRead(
        recordId,
        section,
        target.path,
        filePath,
        fileBytes,
        revisionMap,
        handleMap,
      ),
    };
  }

  return {
    get profile(): SurfaceProfile {
      return obsidianSurfaceProfile;
    },

    list(options?: ReadOptions): AsyncIterable<RecordListEntry> {
      if (options?.signal?.aborted === true) {
        return asyncIterableFrom([
          {
            kind: "refused",
            recordId: null,
            fault: {
              kind: "unavailable",
              repair: "Retry listing without an aborted signal.",
            },
          },
        ]);
      }
      return asyncIterableFrom(listEntriesForMount(mount));
    },

    read(
      recordId: RecordId,
      section: SectionHeading,
      options?: ReadOptions,
    ): Promise<ReadOutcome> {
      return Promise.resolve(readNoteFromDisk(recordId, section, options));
    },

    prepare(input: PrepareInput): PrepareOutcome {
      if (
        privacyLevelExceeds(input.privacy, obsidianSurfaceProfile.highestLevel)
      ) {
        return {
          kind: "refused",
          fault: {
            kind: "privacy-refused",
            repair: `Keep ${input.privacy} notes in locked storage; surface "${obsidianSurfaceProfile.surface}" holds at most "${obsidianSurfaceProfile.highestLevel}".`,
          },
        };
      }
      const revisionInfo = revisionMap.get(input.base.revision);
      if (
        revisionInfo === undefined ||
        revisionInfo.recordId !== input.base.recordId ||
        revisionInfo.section !== input.base.section
      ) {
        return {
          kind: "refused",
          fault: {
            kind: "invalid-edit",
            repair: "Prepare edits from a NoteRead produced by this surface.",
          },
        };
      }
      const rendered = validateAndRenderEdit(input, handleMap);
      if (!rendered.ok) {
        return { kind: "refused", fault: rendered.fault };
      }
      const nextText = replaceSectionInNote(
        revisionInfo.fileText,
        input.base.section,
        rendered.renderedSection,
      );
      const nextBytes = Buffer.from(nextText, "utf8");
      const changed = !nextBytes.equals(revisionInfo.fileBytes);
      const prepared = preparedPublication({
        recordId: input.base.recordId,
        section: input.base.section,
        intentKey: input.intentKey,
        changed,
      });
      preparedMap.set(prepared, {
        recordId: input.base.recordId,
        section: input.base.section,
        filePath: revisionInfo.filePath,
        baseBytes: revisionInfo.fileBytes,
        nextBytes,
        changed,
      });
      return { kind: "ok", prepared };
    },

    preflight(
      prepared: PreparedPublication,
      signal?: AbortSignal,
    ): Promise<PreflightOutcome> {
      if (signal?.aborted === true) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "unavailable",
            repair: "Retry preflight without an aborted signal.",
          },
        });
      }
      const plan = preparedMap.get(prepared);
      if (plan === undefined) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "invalid-edit",
            repair: "Prepare the publication on this surface before preflight.",
          },
        });
      }
      const currentBytes = readFileBytesOptional(plan.filePath);
      if (currentBytes === null) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "missing-record",
            repair: `Record "${plan.recordId}" is no longer present on disk.`,
          },
        });
      }
      if (!currentBytes.equals(plan.baseBytes)) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "conflict",
            repair: `Re-read "${plan.section}" on "${plan.recordId}" and prepare the edit again.`,
          },
        });
      }
      return Promise.resolve({ kind: "ok" });
    },

    async publish(
      prepared: PreparedPublication,
      run: PublishRun,
    ): Promise<PublishOutcome> {
      if (run.signal.aborted) {
        return {
          kind: "unconfirmed",
          repair: "Retry publish without an aborted signal.",
        };
      }
      const plan = preparedMap.get(prepared);
      if (plan === undefined) {
        return {
          kind: "unconfirmed",
          repair: "Prepare the publication on this surface before publish.",
        };
      }
      if (!plan.changed) {
        removeLeftoverTempFile(plan.filePath);
        const reread = readNoteFromDisk(plan.recordId, plan.section);
        if (reread.kind === "refused") {
          return { kind: "unconfirmed", repair: reread.fault.repair };
        }
        return { kind: "unchanged", after: reread.note };
      }

      const writeOutcome = await writeNoteFileAtomic(
        plan.filePath,
        plan.baseBytes,
        plan.nextBytes,
        hooks,
      );
      if (writeOutcome.kind === "unconfirmed") {
        return writeOutcome;
      }

      const afterOutcome = readNoteFromDisk(plan.recordId, plan.section);
      if (afterOutcome.kind === "refused") {
        return { kind: "unconfirmed", repair: afterOutcome.fault.repair };
      }
      return { kind: "written", after: afterOutcome.note };
    },
  };
}

export function obsidianNoteSurface(mount: SurfaceMount): NoteSurface {
  return createObsidianNoteSurface(mount);
}
