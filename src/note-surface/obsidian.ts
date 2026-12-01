import {
  asyncIterableFrom,
  preflightPreparedPlan,
} from "../shared/note-surface.ts";
import {
  obsidianWriteFaultPoints,
  readFileBytesOptional,
  removeLeftoverTempFile,
  writeNoteFileAtomic,
} from "./obsidian-file.ts";
import type {
  ObsidianSurfaceHooks,
  ObsidianWriteStage,
} from "./obsidian-file.ts";
import { applySectionEditsToNote } from "./obsidian-section-edit.ts";
import {
  buildObsidianNoteRead,
  listFiledRecordEntries,
  loadFiledRecords,
  resolveFiledRecordTarget,
  validateAndPlanEdit,
} from "./obsidian-records.ts";
import type {
  FiledWikiRecords,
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
  SurfaceFault,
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

export function createObsidianNoteSurface(
  mount: SurfaceMount,
  hooks?: ObsidianSurfaceHooks,
): NoteSurface {
  const revisionMap = new WeakMap<SurfaceRevision, ObsidianRevisionInfo>();
  const handleMap = new WeakMap<NativeBlockHandle, ObsidianHandleBinding>();
  const preparedMap = new WeakMap<PreparedPublication, PreparedPlan>();
  let cachedRecords: Extract<FiledWikiRecords, { readonly ok: true }> | null =
    null;

  function refreshLoadedRecords(): FiledWikiRecords {
    const loaded = loadFiledRecords(mount, hooks?.onWikiWalk);
    cachedRecords = loaded.ok ? loaded : null;
    return loaded;
  }

  function currentLoadedRecords(): FiledWikiRecords {
    return cachedRecords ?? refreshLoadedRecords();
  }

  function checkPreparedPlanTarget(
    plan: PreparedPlan,
  ):
    | { readonly ok: true }
    | { readonly ok: false; readonly fault: SurfaceFault } {
    const resolved = resolveFiledRecordTarget(
      mount,
      refreshLoadedRecords(),
      plan.recordId,
      plan.section,
    );
    if (!resolved.ok) {
      return resolved;
    }
    if (resolved.filePath !== plan.filePath) {
      return {
        ok: false,
        fault: {
          kind: "conflict",
          repair: `Record "${plan.recordId}" moved on disk; re-read "${plan.section}" and prepare the edit again.`,
        },
      };
    }
    return { ok: true };
  }

  function readNoteFromDisk(
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
    refreshed = false,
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
    const usedCache = !refreshed && cachedRecords !== null;
    const loaded = refreshed ? refreshLoadedRecords() : currentLoadedRecords();
    const resolved = resolveFiledRecordTarget(mount, loaded, recordId, section);
    if (!resolved.ok) {
      if (usedCache && resolved.fault.kind === "missing-record") {
        return readNoteFromDisk(recordId, section, options, true);
      }
      return { kind: "refused", fault: resolved.fault };
    }
    const fileBytes = readFileBytesOptional(resolved.filePath);
    if (fileBytes.kind === "missing") {
      if (usedCache) {
        return readNoteFromDisk(recordId, section, options, true);
      }
      return {
        kind: "refused",
        fault: {
          kind: "missing-record",
          repair: `File a record with record_id "${recordId}" before reading "${section}".`,
        },
      };
    }
    if (fileBytes.kind === "error") {
      return {
        kind: "refused",
        fault: {
          kind: "unavailable",
          repair: `Ensure "${resolved.relativePath}" is readable on disk (${fileBytes.detail}).`,
        },
      };
    }
    return {
      kind: "read",
      note: buildObsidianNoteRead(
        recordId,
        section,
        resolved.relativePath,
        resolved.filePath,
        fileBytes.bytes,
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
      return asyncIterableFrom(listFiledRecordEntries(refreshLoadedRecords()));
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
      if (input.headerFields.length > 0) {
        return {
          kind: "refused",
          fault: {
            kind: "unsupported-content",
            repair:
              "Omit headerFields: the Obsidian surface does not write header fields yet.",
          },
        };
      }
      const planned = validateAndPlanEdit(
        input,
        revisionInfo.existingBlocks,
        handleMap,
      );
      if (!planned.ok) {
        return { kind: "refused", fault: planned.fault };
      }
      const nextText = applySectionEditsToNote(
        revisionInfo.layout,
        input.base.section,
        revisionInfo.existingBlocks,
        planned.planned,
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
      return preflightPreparedPlan(prepared, preparedMap, signal, (plan) => {
        const targetCheck = checkPreparedPlanTarget(plan);
        if (!targetCheck.ok) {
          return {
            kind: "refused",
            fault: targetCheck.fault,
          };
        }
        const currentBytes = readFileBytesOptional(plan.filePath);
        if (currentBytes.kind === "missing") {
          return {
            kind: "missing",
            repair: `Record "${plan.recordId}" is no longer present on disk.`,
          };
        }
        if (currentBytes.kind === "error") {
          return {
            kind: "unavailable",
            repair: `Could not read "${plan.recordId}" on disk (${currentBytes.detail}); check file permissions and retry.`,
          };
        }
        return currentBytes.bytes.equals(plan.baseBytes)
          ? { kind: "ok" }
          : { kind: "conflict" };
      });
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
      const targetCheck = checkPreparedPlanTarget(plan);
      if (!targetCheck.ok) {
        return { kind: "unconfirmed", repair: targetCheck.fault.repair };
      }
      if (!plan.changed) {
        const cleaned = removeLeftoverTempFile(plan.filePath);
        if (cleaned.kind === "unconfirmed") {
          return cleaned;
        }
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
