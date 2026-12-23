import { createHash } from "node:crypto";
import { readRootedFile } from "agent-cli-kernel/rooted-file";
import { placementOf } from "../../family-table/rules.ts";
import type { FamilyTable } from "../../family-table/rules.ts";
import { isRecordId } from "../../note-name/rules.ts";
import type {
  NoteSurfaceFactory,
  RecordId,
  SectionHeading,
} from "../../note-surface/rules.ts";
import {
  noteEditFileLimitBytes,
  readBoundedInputUtf8File,
} from "../../shared/bounded-file.ts";
import type { LocalDay } from "../../shared/local-day/rules.ts";
import { wikiRecordsFor } from "../../shared/note-surface.ts";
import type { Note } from "../../shared/rules.ts";
import {
  listWikiFiledRecords,
  resolveFiledRecord,
} from "../../shared/record-resolution.ts";
import { errorCode } from "../../shared/rumdl-config.ts";
import type { SurfaceRootProfile } from "../../shared/surface-profile.ts";
import { WikiReadRefusal } from "../../shared/wiki-read.ts";
import {
  WikiWriteRefusal,
  resolveRootedRelativePath,
} from "../../shared/wiki-write.ts";
import { withRepair } from "../write.ts";
import { replacedByHeaderFieldKey } from "./parse/rules.ts";
import {
  parseNoteEditFileText,
  parseNoteFingerprint,
  planNoteEdit,
} from "./rules.ts";
import type {
  NoteEditChanges,
  NoteEditPlanOutcome,
  NoteFingerprint,
} from "./rules.ts";
import {
  readEditFamilyTable,
  readOptionalArchetypeTableText,
} from "./tables.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

function refused(
  problem: string,
  repair: string,
): { readonly ok: false; readonly message: string } {
  return { ok: false, message: refusalLine({ problem, repair }) };
}

export const noteEditNoteLimitBytes = 4 * 1024 * 1024;

type NoteEditRoute = "note edit plan" | "note edit apply";

export type NoteEditAddress =
  | { readonly kind: "note"; readonly rawNote: string }
  | { readonly kind: "record"; readonly recordId: RecordId };

type ResolvedNoteEditNote = {
  readonly notePath: string;
  readonly noteBytes: Uint8Array;
  readonly currentFingerprint: NoteFingerprint;
  readonly familyTableText: string;
};

type ResolveOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

export function noteEditSurfaceRefusal(
  profile: SurfaceRootProfile,
  route: NoteEditRoute,
): string | null {
  switch (profile.notes) {
    case "files":
      return null;
    case "remote":
      return refusalLine({
        problem: `${route} edits local note files and cannot run on the "${profile.surface}" surface, whose notes are not files.`,
        repair: `Run ${route} on a wiki whose note surface stores notes as files, or edit the record directly on "${profile.surface}".`,
      });
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}

export function parseNoteEditAddress(input: {
  readonly rawNote: string | undefined;
  readonly rawRecord: string | undefined;
  readonly route: NoteEditRoute;
}): ResolveOutcome<NoteEditAddress> {
  const { rawNote, rawRecord, route } = input;
  if (rawNote !== undefined && rawRecord !== undefined) {
    return refused(
      `${route} cannot take both --note and --record.`,
      `pass either --note <path> or --record <record_id>, then run ${route} again.`,
    );
  }
  if (rawNote === undefined && rawRecord === undefined) {
    return refused(
      `${route} requires either --note or --record.`,
      `pass --note <path> or --record <record_id>, then run ${route} again.`,
    );
  }
  if (rawNote !== undefined) {
    if (rawNote.trim() === "") {
      return refused(
        "Note path cannot be blank.",
        `pass --note a filed note path inside the wiki root and run ${route} again.`,
      );
    }
    if (rawNote.includes("\\")) {
      return refused(
        `Note path "${rawNote}" contains a backslash.`,
        `pass --note using forward slashes inside the wiki root and run ${route} again.`,
      );
    }
    return { ok: true, value: { kind: "note", rawNote } };
  }
  const trimmedRecord = rawRecord === undefined ? "" : rawRecord.trim();
  if (!isRecordId(trimmedRecord)) {
    return refused(
      `Record ID ${JSON.stringify(rawRecord ?? "")} is malformed: expected lower-case letters and digits in two or more runs joined by single underscores.`,
      `pass --record a valid record_id or pass --note with the note path, then run ${route} again.`,
    );
  }
  return { ok: true, value: { kind: "record", recordId: trimmedRecord } };
}

function fingerprintOfNoteBytes(bytes: Uint8Array): NoteFingerprint {
  const hex = createHash("sha256").update(bytes).digest("hex");
  const parsed = parseNoteFingerprint(hex);
  if (parsed === null) {
    throw new Error(
      refusalLine({
        problem: "SHA-256 hex digest did not match NoteFingerprint.",
        repair:
          "verify the runtime crypto implementation and run the command again.",
      }),
    );
  }
  return parsed;
}

function checkFiledPlacement(input: {
  readonly notePath: string;
  readonly table: FamilyTable;
  readonly route: NoteEditRoute;
}): string | null {
  const { notePath, table, route } = input;
  if (!notePath.endsWith(".md")) {
    return refusalLine({
      problem: `Target "${notePath}" is not a Markdown (.md) note file.`,
      repair: `pass a filed .md note inside a family folder and run ${route} again.`,
    });
  }
  const placement = placementOf({ path: notePath, family: null }, table);
  switch (placement.kind) {
    case "family-folder":
      return null;
    case "unfiled":
      return refusalLine({
        problem: `Note "${notePath}" is inside the unfiled folder "${placement.folder}".`,
        repair: `file the note with note file first, or pass a filed note inside a family folder, then run ${route} again.`,
      });
    case "family-free":
      return refusalLine({
        problem: `Note "${notePath}" is inside family-free folder "${placement.folder}".`,
        repair: `pass a filed note inside a family folder and run ${route} again.`,
      });
    case "wiki-folder":
    case "unknown-folder":
      return refusalLine({
        problem: `Note "${notePath}" is not inside a declared family folder.`,
        repair: `pass a filed note inside a family folder and run ${route} again.`,
      });
    default: {
      const unhandled: never = placement;
      return unhandled;
    }
  }
}

async function resolveTargetRawPath(input: {
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly address: NoteEditAddress;
  readonly noteSurface: NoteSurfaceFactory;
  readonly signal: AbortSignal;
  readonly route: NoteEditRoute;
}): Promise<ResolveOutcome<string>> {
  if (input.address.kind === "note") {
    return { ok: true, value: input.address.rawNote };
  }
  if (input.signal.aborted) {
    return refused(
      `${input.route} was aborted while resolving --record.`,
      "retry without an aborted signal.",
    );
  }
  const listed = await listWikiFiledRecords({
    wikiRoot: input.wikiRoot,
    table: input.table,
    noteSurface: input.noteSurface,
    signal: input.signal,
  });
  if (!listed.ok) {
    return {
      ok: false,
      message: withRepair(
        listed.fault.repair,
        `check the wiki and run ${input.route} again.`,
      ),
    };
  }
  const resolution = resolveFiledRecord(listed.filed, input.address.recordId);
  switch (resolution.kind) {
    case "one":
      return { ok: true, value: resolution.record.location.label };
    case "none":
      return refused(
        `Record ID "${input.address.recordId}" was not found in the wiki.`,
        `pass --record an existing filed record_id or pass --note with the note path, then run ${input.route} again.`,
      );
    case "shared":
      return refused(
        `Record ID "${input.address.recordId}" is held by multiple notes.`,
        `resolve the duplicate record_id in the wiki and run ${input.route} again.`,
      );
    case "refused":
      return {
        ok: false,
        message: withRepair(
          resolution.fault.repair,
          `check the wiki and run ${input.route} again.`,
        ),
      };
    default: {
      const unhandled: never = resolution;
      return unhandled;
    }
  }
}

function readFreshNoteBytes(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly route: NoteEditRoute;
}): ResolveOutcome<Uint8Array> {
  let read: ReturnType<typeof readRootedFile>;
  try {
    read = readRootedFile(
      input.wikiRoot,
      input.notePath,
      noteEditNoteLimitBytes,
    );
  } catch (error) {
    const code = errorCode(error);
    const detail = code === undefined ? "unreadable" : code;
    return refused(
      `Note "${input.notePath}" cannot be read (${detail}).`,
      `check file permissions on ${input.notePath} and run ${input.route} again.`,
    );
  }
  if (read.kind === "missing") {
    return refused(
      `Note "${input.notePath}" does not exist.`,
      `pass an existing filed note and run ${input.route} again.`,
    );
  }
  if (read.kind === "refused") {
    return {
      ok: false,
      message: withRepair(
        read.message,
        `replace any symbolic link or invalid path under the wiki root and run ${input.route} again.`,
      ),
    };
  }
  return { ok: true, value: read.bytes };
}

export async function resolveNoteEditNote(input: {
  readonly wikiRoot: string;
  readonly address: NoteEditAddress;
  readonly noteSurface: NoteSurfaceFactory;
  readonly signal: AbortSignal;
  readonly route: NoteEditRoute;
}): Promise<ResolveOutcome<ResolvedNoteEditNote>> {
  const loaded = readEditFamilyTable({
    wikiRoot: input.wikiRoot,
    route: input.route,
  });
  if (!loaded.ok) return loaded;
  const rawTarget = await resolveTargetRawPath({
    wikiRoot: input.wikiRoot,
    table: loaded.value.table,
    address: input.address,
    noteSurface: input.noteSurface,
    signal: input.signal,
    route: input.route,
  });
  if (!rawTarget.ok) return rawTarget;
  let notePath: string;
  try {
    notePath = resolveRootedRelativePath(input.wikiRoot, rawTarget.value);
  } catch (error) {
    if (error instanceof WikiWriteRefusal || error instanceof WikiReadRefusal) {
      return {
        ok: false,
        message: withRepair(
          error.message,
          `pass a filed note path inside the wiki root and run ${input.route} again.`,
        ),
      };
    }
    throw error;
  }
  const placementRefusal = checkFiledPlacement({
    notePath,
    table: loaded.value.table,
    route: input.route,
  });
  if (placementRefusal !== null) {
    return { ok: false, message: placementRefusal };
  }
  const readBytes = readFreshNoteBytes({
    wikiRoot: input.wikiRoot,
    notePath,
    route: input.route,
  });
  if (!readBytes.ok) return readBytes;
  return {
    ok: true,
    value: {
      notePath,
      noteBytes: readBytes.value,
      currentFingerprint: fingerprintOfNoteBytes(readBytes.value),
      familyTableText: loaded.value.text,
    },
  };
}

export function readNoteEditFileChanges(
  rawEditFile: string,
): ResolveOutcome<NoteEditChanges> {
  const editFile = readBoundedInputUtf8File({
    rawPath: rawEditFile,
    flagName: "--edit-file",
    label: "note edit",
    limitBytes: noteEditFileLimitBytes,
    rejectBom: true,
  });
  if (!editFile.ok) return editFile;
  const parsedChanges = parseNoteEditFileText(editFile.text);
  if (!parsedChanges.ok) return parsedChanges;
  return { ok: true, value: parsedChanges.changes };
}

function changesWriteReplacedBy(changes: NoteEditChanges): boolean {
  if (changes.kind === "section-only") return false;
  return changes.headerWrites.some(
    (write) => write.name === replacedByHeaderFieldKey,
  );
}

export function planResolvedNoteEdit(input: {
  readonly wikiRoot: string;
  readonly target: ResolvedNoteEditNote;
  readonly changes: NoteEditChanges;
  readonly commandOwnedSections: readonly SectionHeading[];
  readonly day: LocalDay;
  readonly route: NoteEditRoute;
}): ResolveOutcome<Exclude<NoteEditPlanOutcome, { readonly kind: "refused" }>> {
  const archetypeText = readOptionalArchetypeTableText({
    wikiRoot: input.wikiRoot,
    route: input.route,
  });
  if (!archetypeText.ok) return archetypeText;
  let filedRecords: readonly Note[] | undefined;
  if (changesWriteReplacedBy(input.changes)) {
    try {
      filedRecords = wikiRecordsFor(input.wikiRoot);
    } catch (error) {
      if (error instanceof WikiReadRefusal) {
        return {
          ok: false,
          message: withRepair(
            error.message,
            `fix the unreadable note or symbolic link under the wiki root and run ${input.route} again.`,
          ),
        };
      }
      throw error;
    }
  }
  const planned = planNoteEdit({
    notePath: input.target.notePath,
    noteBytes: input.target.noteBytes,
    familyTableText: input.target.familyTableText,
    ...(archetypeText.value === undefined
      ? {}
      : { archetypeTableText: archetypeText.value }),
    commandOwnedSections: input.commandOwnedSections,
    changes: input.changes,
    day: input.day,
    ...(filedRecords === undefined ? {} : { filedRecords }),
  });
  if (planned.kind === "refused") {
    return { ok: false, message: planned.message };
  }
  return { ok: true, value: planned };
}

export function readPlannedNoteEdit(input: {
  readonly wikiRoot: string;
  readonly target: ResolvedNoteEditNote;
  readonly rawEditFile: string;
  readonly commandOwnedSections: readonly SectionHeading[];
  readonly day: LocalDay;
  readonly route: NoteEditRoute;
}): ResolveOutcome<Exclude<NoteEditPlanOutcome, { readonly kind: "refused" }>> {
  const changes = readNoteEditFileChanges(input.rawEditFile);
  if (!changes.ok) return changes;
  return planResolvedNoteEdit({
    wikiRoot: input.wikiRoot,
    target: input.target,
    changes: changes.value,
    commandOwnedSections: input.commandOwnedSections,
    day: input.day,
    route: input.route,
  });
}
