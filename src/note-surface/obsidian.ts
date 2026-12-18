import { parseNote } from "../shared/markdown-sections.ts";
import {
  asyncIterableFrom,
  planSurfaceHeaderWrites,
  preflightPreparedPlan,
  readErrorSurfaceFault,
  savedNameFor,
} from "../shared/note-surface.ts";
import type { SurfaceHeaderPlan } from "../shared/note-surface.ts";
import type { readRecords } from "../shared/markdown-files.ts";
import type { WikiWriteSeam } from "../shared/wiki-write.ts";
import {
  removeSavedFile,
  readFileBytesOptional,
  savedFileLanded,
  writeNoteFileAtomic,
} from "./obsidian-file.ts";
import {
  headerParseRefusal,
  writeHeaderFieldText,
} from "../note-contract/header-text/rules.ts";
import { mountTimeZoneFault } from "./obsidian-callout.ts";
import { applySectionEditsToNote } from "./obsidian-section-edit.ts";
import {
  stoppedBeforeListRefusal,
  buildObsidianNoteRead,
  decodeObsidianHeaderRefusal,
  decodeObsidianNoteBytes,
  stoppedListRefusal,
  listFiledRecordEntries,
  loadFiledRecords,
  resolveFiledRecordTarget,
} from "./obsidian-records.ts";
import { validateAndPlanEdit } from "./obsidian-edit-plan.ts";
import type {
  FiledWikiRecords,
  ObsidianHandleBinding,
  ObsidianRevisionInfo,
} from "./obsidian-records.ts";
import { preparedPublication, privacyLevelExceeds } from "./rules.ts";
import type {
  NativeBlockHandle,
  NoteRead,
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

export type ObsidianSurfaceSeam = {
  readonly fileSeam?: WikiWriteSeam;
  readonly readRecords?: typeof readRecords;
};

export const obsidianSurfaceProfile: SurfaceProfile = Object.freeze({
  surface: "obsidian",
  notes: "files",
  publication: "atomic-file",
  folding: "default",
  highestLevel: "high",
  history: "git",
  limits: Object.freeze([
    "A save in the instant between the second compare and the rename is lost: there is no await between them, and file locking is out of scope.",
    "A temporary file deleted by hand after a crash reads as landed.",
  ]),
});

type PreparedPlan = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly relativePath: string;
  readonly filePath: string;
  readonly baseBytes: Buffer;
  readonly nextBytes: Buffer;
  readonly changed: boolean;
};

type ActiveListScope = {
  records: FiledWikiRecords;
};

export function createObsidianNoteSurface(
  mount: SurfaceMount,
  seam: ObsidianSurfaceSeam = {},
): NoteSurface {
  const revisionMap = new WeakMap<SurfaceRevision, ObsidianRevisionInfo>();
  const handleMap = new WeakMap<NativeBlockHandle, ObsidianHandleBinding>();
  const preparedMap = new WeakMap<PreparedPublication, PreparedPlan>();
  let activeListScope: ActiveListScope | null = null;
  const timeZoneFault = mountTimeZoneFault(mount.timeZone);

  function loadFreshRecords(): FiledWikiRecords {
    const loaded = loadFiledRecords(mount, seam.readRecords);
    if (activeListScope !== null) {
      activeListScope.records = loaded;
    }
    return loaded;
  }

  function checkPreparedPlanTarget(
    plan: PreparedPlan,
  ):
    | { readonly ok: true }
    | { readonly ok: false; readonly fault: SurfaceFault } {
    const resolved = resolveFiledRecordTarget(
      mount,
      loadFreshRecords(),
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

  function planHeaderFor(
    input: PrepareInput,
    fileBytes: Buffer,
  ): SurfaceHeaderPlan {
    if (input.headerFields.length > 0) {
      const fault = decodeObsidianHeaderRefusal(fileBytes, headerParseRefusal);
      if (fault !== null) return { ok: false, fault };
    }
    return planSurfaceHeaderWrites(mount.wikiRoot, input);
  }

  function readVerifiedNoteFile(
    recordId: RecordId,
    section: SectionHeading,
    relativePath: string,
    filePath: string,
  ):
    | { readonly kind: "read"; readonly note: NoteRead }
    | { readonly kind: "stale" }
    | { readonly kind: "refused"; readonly fault: SurfaceFault } {
    const fileBytes = readFileBytesOptional(mount.wikiRoot, relativePath);
    if (fileBytes.kind === "missing") return { kind: "stale" };
    if (fileBytes.kind === "error") {
      const fault =
        fileBytes.refusal !== undefined
          ? readErrorSurfaceFault(
              fileBytes.refusal,
              `Could not read "${relativePath}".`,
            )
          : {
              kind: "unavailable" as const,
              repair: `Ensure "${relativePath}" is readable on disk (${fileBytes.detail}).`,
            };
      return { kind: "refused", fault };
    }
    const decoded = decodeObsidianNoteBytes(
      fileBytes.bytes,
      "unavailable",
      `Save "${relativePath}" as valid UTF-8 text and rerun.`,
    );
    if (!decoded.ok) return { kind: "refused", fault: decoded.fault };
    const parsedNote = parseNote(relativePath, decoded.text);
    if (parsedNote.recordId !== recordId) return { kind: "stale" };
    return {
      kind: "read",
      note: buildObsidianNoteRead({
        recordId,
        section,
        relativePath,
        filePath,
        fileBytes: fileBytes.bytes,
        fileText: decoded.text,
        parsedNote,
        revisionMap,
        handleMap,
      }),
    };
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
    const usedListing = !refreshed && activeListScope !== null;
    const loaded =
      usedListing && activeListScope !== null
        ? activeListScope.records
        : loadFreshRecords();
    const resolved = resolveFiledRecordTarget(mount, loaded, recordId, section);
    if (!resolved.ok) {
      return usedListing
        ? readNoteFromDisk(recordId, section, options, true)
        : { kind: "refused", fault: resolved.fault };
    }
    const verified = readVerifiedNoteFile(
      recordId,
      section,
      resolved.relativePath,
      resolved.filePath,
    );
    if (verified.kind !== "stale") {
      return verified;
    }
    if (!refreshed) {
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

  return {
    get profile(): SurfaceProfile {
      return obsidianSurfaceProfile;
    },

    list(options?: ReadOptions): AsyncIterable<RecordListEntry> {
      if (options?.signal?.aborted === true) {
        return asyncIterableFrom([stoppedBeforeListRefusal]);
      }
      return {
        [Symbol.asyncIterator](): AsyncIterator<RecordListEntry> {
          let scope: ActiveListScope | null = null;
          let entries: readonly RecordListEntry[] | null = null;
          let index = 0;
          let cancelReported = false;

          const release = (): void => {
            if (scope !== null && activeListScope === scope) {
              activeListScope = null;
            }
            scope = null;
          };

          return {
            next(): Promise<IteratorResult<RecordListEntry>> {
              if (entries === null) {
                const loaded = loadFiledRecords(mount, seam.readRecords);
                scope = { records: loaded };
                activeListScope = scope;
                entries = listFiledRecordEntries(loaded);
              }
              const value = entries[index];
              if (value === undefined || cancelReported) {
                release();
                return Promise.resolve({ done: true, value: undefined });
              }
              if (options?.signal?.aborted === true) {
                release();
                cancelReported = true;
                return Promise.resolve({
                  done: false,
                  value: stoppedListRefusal,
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
    },

    read(
      recordId: RecordId,
      section: SectionHeading,
      options?: ReadOptions,
    ): Promise<ReadOutcome> {
      return Promise.resolve(readNoteFromDisk(recordId, section, options));
    },

    prepare(input: PrepareInput): PrepareOutcome {
      if (timeZoneFault !== null)
        return { kind: "refused", fault: timeZoneFault };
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
      const headerPlan = planHeaderFor(input, revisionInfo.fileBytes);
      if (!headerPlan.ok) return { kind: "refused", fault: headerPlan.fault };
      const planned = validateAndPlanEdit(
        input,
        revisionInfo,
        handleMap,
        mount.timeZone,
      );
      if (!planned.ok) {
        return { kind: "refused", fault: planned.fault };
      }
      const nextText = applySectionEditsToNote(
        revisionInfo.layout,
        input.base.section,
        revisionInfo.existingBlocks,
        planned.edit.planned,
        input.missingSection?.heading === input.base.section
          ? input.missingSection.nextHeading
          : null,
      );
      if (!nextText.ok) {
        return {
          kind: "refused",
          fault: { kind: "invalid-edit", repair: nextText.repair },
        };
      }
      const headerText = writeHeaderFieldText(
        nextText.text,
        input.headerFields,
        headerPlan.headerFields,
      );
      if (!headerText.ok) {
        return {
          kind: "refused",
          fault: { kind: "invalid-edit", repair: headerText.repair },
        };
      }
      const nextBytes = Buffer.from(headerText.text, "utf8");
      const changed = !nextBytes.equals(revisionInfo.fileBytes);
      const prepared = preparedPublication({
        recordId: input.base.recordId,
        section: input.base.section,
        intentKey: input.intentKey,
        changed,
        targetSealedTexts: planned.edit.targetSealedTexts,
      });
      preparedMap.set(prepared, {
        recordId: input.base.recordId,
        section: input.base.section,
        relativePath: revisionInfo.relativePath,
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
        const currentBytes = readFileBytesOptional(
          mount.wikiRoot,
          plan.relativePath,
        );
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
      if (!targetCheck.ok)
        return { kind: "unconfirmed", repair: targetCheck.fault.repair };
      if (!plan.changed) {
        const reread = readNoteFromDisk(plan.recordId, plan.section);
        if (reread.kind === "refused")
          return { kind: "unconfirmed", repair: reread.fault.repair };
        return { kind: "unchanged", after: reread.note };
      }

      const writeOutcome = await writeNoteFileAtomic(
        mount.wikiRoot,
        plan.relativePath,
        plan.baseBytes,
        plan.nextBytes,
        { operationId: run.operationId, checkpoint: run.checkpoint },
        seam.fileSeam,
      );
      if (writeOutcome.kind === "unconfirmed") return writeOutcome;

      const afterOutcome = readNoteFromDisk(plan.recordId, plan.section);
      if (afterOutcome.kind === "refused")
        return { kind: "unconfirmed", repair: afterOutcome.fault.repair };
      return { kind: "written", after: afterOutcome.note };
    },

    landed(savedName: string): Promise<boolean> {
      return Promise.resolve(savedFileLanded(mount.wikiRoot, savedName));
    },

    removeSavedFile(savedName: string): Promise<void> {
      removeSavedFile(mount.wikiRoot, savedName);
      return Promise.resolve();
    },

    savedNameFor(
      prepared: PreparedPublication,
      operationId: string,
    ): string | null {
      const plan = preparedMap.get(prepared);
      return plan === undefined
        ? null
        : savedNameFor(plan.relativePath, operationId);
    },
  };
}

export function obsidianNoteSurface(mount: SurfaceMount): NoteSurface {
  return createObsidianNoteSurface(mount);
}
