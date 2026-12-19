import { readRootedFile } from "agent-cli-kernel/rooted-file";
import { grantRecordId } from "../../note-name/record-id-grant/rules.ts";
import type { NoteSurfaceFactory } from "../../note-surface/rules.ts";
import {
  parseHeaderOutcome,
  parseNote,
} from "../../shared/markdown-sections.ts";
import { listWikiFiledRecords } from "../../shared/record-resolution.ts";
import { refusalLine, splitRepair } from "../../shared/refusal-line.ts";
import { errorCode } from "../../shared/rumdl-config.ts";
import { decodeUtf8 } from "../../shared/strict-text.ts";
import { WikiReadRefusal } from "../../shared/wiki-read.ts";
import {
  WikiWriteRefusal,
  resolveRootedRelativePath,
} from "../../shared/wiki-write.ts";
import { noteEditNoteLimitBytes } from "../edit/note.ts";
import { recordIdHeaderFieldKey } from "../edit/parse/rules.ts";
import { grantHeaderOf } from "../edit/record-id-check.ts";
import { planNoteEditWith, type NoteEditRefusalReason } from "../edit/rules.ts";
import {
  readEditFamilyTable,
  readOptionalArchetypeTableText,
} from "../edit/tables.ts";
import { withRepair } from "../write.ts";
import { fingerprintOfPlanEntries, type RecordIdPlanOutcome } from "./rules.ts";

function resolveTargetPath(
  wikiRoot: string,
  rawNote: string,
  route: "note record-id plan" | "note record-id apply",
):
  | { readonly ok: true; readonly notePath: string }
  | { readonly ok: false; readonly message: string } {
  if (rawNote.trim() === "") {
    return {
      ok: false,
      message: refusalLine({
        problem: "Note path cannot be blank.",
        repair: `pass --note a family-folder note path inside the wiki root and run ${route} again.`,
      }),
    };
  }
  if (rawNote.includes("\\")) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Note path "${rawNote}" contains a backslash.`,
        repair: `pass --note using forward slashes inside the wiki root and run ${route} again.`,
      }),
    };
  }
  try {
    return { ok: true, notePath: resolveRootedRelativePath(wikiRoot, rawNote) };
  } catch (error) {
    if (error instanceof WikiWriteRefusal || error instanceof WikiReadRefusal) {
      return {
        ok: false,
        message: withRepair(
          error.message,
          `pass a family-folder note path inside the wiki root and run ${route} again.`,
        ),
      };
    }
    throw error;
  }
}

function readTargetNoteBytes(
  wikiRoot: string,
  notePath: string,
):
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly cause: string } {
  let read: ReturnType<typeof readRootedFile>;
  try {
    read = readRootedFile(wikiRoot, notePath, noteEditNoteLimitBytes);
  } catch (error) {
    const code = errorCode(error);
    const detail = code === undefined ? "unreadable" : code;
    return {
      ok: false,
      cause: refusalLine({
        problem: `Note "${notePath}" cannot be read (${detail}).`,
        repair: `check file permissions on ${notePath} and run note record-id plan again.`,
      }),
    };
  }
  if (read.kind === "missing") {
    return {
      ok: false,
      cause: refusalLine({
        problem: `Note "${notePath}" does not exist.`,
        repair:
          "pass an existing family-folder note path and run note record-id plan again.",
      }),
    };
  }
  if (read.kind === "refused") {
    return {
      ok: false,
      cause: withRepair(
        read.message,
        `keep ${notePath} under ${String(noteEditNoteLimitBytes)} bytes without symbolic links and run note record-id plan again.`,
      ),
    };
  }
  return { ok: true, bytes: read.bytes };
}

function planEditRefusalProblem(
  notePath: string,
  reason: NoteEditRefusalReason,
  detail: string,
): string {
  switch (reason) {
    case "header-contract-refused":
      return `Note "${notePath}" failed an unrelated header contract check (record_id was not the cause): ${detail}`;
    case "header-parse-invalid":
    case "header-write-repeated":
    case "header-identity-immutable":
    case "header-format-refused":
    case "family-table-invalid":
    case "archetype-table-invalid":
    case "note-utf8-invalid":
    case "section-missing":
    case "section-undeclared":
    case "section-duplicate":
    case "section-command-owned":
    case "section-marked-block":
    case "section-open-fence":
    case "line-invalid":
    case "line-not-found":
    case "line-ambiguous":
      return `Note "${notePath}" could not be planned for record_id: ${detail}`;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

function planEditRefusalRepair(
  reason: NoteEditRefusalReason,
  originalRepair: string | null,
): string {
  switch (reason) {
    case "header-contract-refused":
    case "header-parse-invalid":
    case "header-write-repeated":
    case "header-identity-immutable":
    case "header-format-refused":
      return "fix the header field named above and run note record-id plan again.";
    case "family-table-invalid":
    case "archetype-table-invalid":
    case "note-utf8-invalid":
    case "section-missing":
    case "section-undeclared":
    case "section-duplicate":
    case "section-command-owned":
    case "section-marked-block":
    case "section-open-fence":
    case "line-invalid":
    case "line-not-found":
    case "line-ambiguous":
      return (
        originalRepair ??
        "fix the problem named above and run note record-id plan again."
      );
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

function planGrantedNoteEdit(input: {
  readonly notePath: string;
  readonly noteBytes: Uint8Array;
  readonly familyTableText: string;
  readonly archetypeTableText: string | undefined;
  readonly grant: Extract<
    ReturnType<typeof grantRecordId>,
    { readonly kind: "granted" }
  >["grant"];
}): RecordIdPlanOutcome {
  const planned = planNoteEditWith(
    {
      notePath: input.notePath,
      noteBytes: input.noteBytes,
      familyTableText: input.familyTableText,
      ...(input.archetypeTableText === undefined
        ? {}
        : { archetypeTableText: input.archetypeTableText }),
      commandOwnedSections: [],
      changes: {
        kind: "header-only",
        headerWrites: [
          {
            name: recordIdHeaderFieldKey,
            value: input.grant.recordId,
          },
        ],
      },
    },
    input.grant,
  );
  if (planned.kind === "refused") {
    const split = splitRepair(planned.message);
    const detail = split === null ? planned.message.trim() : split.problem;
    const originalRepair =
      split === null || split.repair === "" ? null : split.repair;
    const problem = planEditRefusalProblem(
      input.notePath,
      planned.reason,
      detail,
    );
    return {
      kind: "refused",
      refusals: [
        {
          note: input.notePath,
          code: "record-id-not-assignable",
          cause: refusalLine({
            problem,
            repair: planEditRefusalRepair(planned.reason, originalRepair),
          }),
        },
      ],
    };
  }
  if (planned.kind === "unchanged") {
    return { kind: "complete", notePath: input.notePath };
  }
  const entry = {
    note: input.notePath,
    family: input.grant.family,
    recordId: input.grant.recordId,
    baseFingerprint: planned.baseFingerprint,
    afterFingerprint: planned.afterFingerprint,
  };
  const entries = [entry] as const;
  return {
    kind: "planned",
    planFingerprint: fingerprintOfPlanEntries(entries),
    entries,
    preparedEntries: [
      {
        entry,
        grant: input.grant,
        baseBytes: input.noteBytes,
        afterBytes: planned.afterBytes,
      },
    ],
  };
}

function planSingleNote(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly familyTable: Parameters<typeof grantRecordId>[0]["table"];
  readonly familyTableText: string;
  readonly archetypeTableText: string | undefined;
  readonly filed: Parameters<typeof grantRecordId>[0]["filed"];
}): RecordIdPlanOutcome {
  const readBytes = readTargetNoteBytes(input.wikiRoot, input.notePath);
  if (!readBytes.ok) {
    return {
      kind: "refused",
      refusals: [
        {
          note: input.notePath,
          code: "record-id-not-assignable",
          cause: readBytes.cause,
        },
      ],
    };
  }
  const decoded = decodeUtf8(readBytes.bytes);
  if (decoded.kind !== "ok") {
    return {
      kind: "refused",
      refusals: [
        {
          note: input.notePath,
          code: "record-id-not-assignable",
          cause: refusalLine({
            problem: `Note "${input.notePath}" contains invalid UTF-8 byte sequences.`,
            repair:
              "save the note as valid UTF-8 and run note record-id plan again.",
          }),
        },
      ],
    };
  }
  const headerOutcome = parseHeaderOutcome(decoded.text);
  const note = parseNote(input.notePath, decoded.text);
  const grantOutcome = grantRecordId({
    note,
    header: grantHeaderOf(headerOutcome),
    table: input.familyTable,
    filed: input.filed,
    reserved: new Set(),
  });
  switch (grantOutcome.kind) {
    case "complete":
      return { kind: "complete", notePath: input.notePath };
    case "refused":
      return {
        kind: "refused",
        refusals: [
          {
            note: input.notePath,
            code: grantOutcome.refusal.code,
            cause: grantOutcome.refusal.message,
          },
        ],
      };
    case "granted":
      return planGrantedNoteEdit({
        notePath: input.notePath,
        noteBytes: readBytes.bytes,
        familyTableText: input.familyTableText,
        archetypeTableText: input.archetypeTableText,
        grant: grantOutcome.grant,
      });
    default: {
      const unhandled: never = grantOutcome;
      return unhandled;
    }
  }
}

export async function planRecordIds(input: {
  readonly wikiRoot: string;
  readonly noteSurface: NoteSurfaceFactory;
  readonly signal: AbortSignal;
  readonly note?: string;
  readonly route?: "note record-id plan" | "note record-id apply";
}): Promise<RecordIdPlanOutcome> {
  const route = input.route ?? "note record-id plan";
  if (input.signal.aborted) {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `${route} was aborted.`,
        repair: "retry without an aborted signal.",
      }),
    };
  }
  if (input.note === undefined) {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `${route} currently requires --note <path>.`,
        repair: `pass --note <path> naming one family-folder note and run ${route} again.`,
      }),
    };
  }
  const loadedTable = readEditFamilyTable({ wikiRoot: input.wikiRoot, route });
  if (!loadedTable.ok) {
    return { kind: "precondition", message: loadedTable.message };
  }
  const archetypeText = readOptionalArchetypeTableText({
    wikiRoot: input.wikiRoot,
    route,
  });
  if (!archetypeText.ok) {
    return { kind: "precondition", message: archetypeText.message };
  }
  const resolved = resolveTargetPath(input.wikiRoot, input.note, route);
  if (!resolved.ok) {
    return { kind: "precondition", message: resolved.message };
  }
  const listed = await listWikiFiledRecords({
    wikiRoot: input.wikiRoot,
    table: loadedTable.value.table,
    noteSurface: input.noteSurface,
    signal: input.signal,
  });
  if (!listed.ok) {
    return { kind: "surface-fault", fault: listed.fault };
  }
  return planSingleNote({
    wikiRoot: input.wikiRoot,
    notePath: resolved.notePath,
    familyTable: loadedTable.value.table,
    familyTableText: loadedTable.value.text,
    archetypeTableText: archetypeText.value,
    filed: listed.filed,
  });
}
