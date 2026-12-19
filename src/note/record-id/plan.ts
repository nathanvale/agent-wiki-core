import { readRootedFile } from "agent-cli-kernel/rooted-file";
import { grantRecordId } from "../../note-name/record-id-grant/rules.ts";
import type { NoteSurfaceFactory, RecordId } from "../../note-surface/rules.ts";
import {
  parseHeaderOutcome,
  parseNote,
} from "../../shared/markdown-sections.ts";
import { listWikiFiledRecords } from "../../shared/record-resolution.ts";
import { refusalLine, splitRepair } from "../../shared/refusal-line.ts";
import { errorCode } from "../../shared/rumdl-config.ts";
import { decodeUtf8 } from "../../shared/strict-text.ts";
import {
  WikiReadRefusal,
  listFamilyFolderNotePaths,
} from "../../shared/wiki-read.ts";
import {
  WikiWriteRefusal,
  resolveRootedRelativePath,
} from "../../shared/wiki-write.ts";
import { noteEditNoteLimitBytes } from "../edit/note.ts";
import { recordIdHeaderFieldKey } from "../edit/parse/rules.ts";
import { grantHeaderOf } from "../edit/record-id-check.ts";
import { planNoteEditWith } from "../edit/rules.ts";
import {
  readEditFamilyTable,
  readOptionalArchetypeTableText,
} from "../edit/tables.ts";
import { withRepair } from "../write.ts";
import {
  fingerprintOfPlanEntries,
  planEditRefusalProblem,
  planEditRefusalRepair,
  type PreparedRecordIdEntry,
  type RecordIdPlanEntry,
  type RecordIdPlanOutcome,
  type RecordIdPlanRefusal,
} from "./rules.ts";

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

type TargetEvaluationOutcome =
  | { readonly kind: "prepared"; readonly prepared: PreparedRecordIdEntry }
  | { readonly kind: "complete" }
  | { readonly kind: "refused"; readonly refusal: RecordIdPlanRefusal };

function planGrantedNoteEdit(input: {
  readonly notePath: string;
  readonly noteBytes: Uint8Array;
  readonly familyTableText: string;
  readonly archetypeTableText: string | undefined;
  readonly grant: Extract<
    ReturnType<typeof grantRecordId>,
    { readonly kind: "granted" }
  >["grant"];
}): TargetEvaluationOutcome {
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
      refusal: {
        note: input.notePath,
        code: "record-id-not-assignable",
        cause: refusalLine({
          problem,
          repair: planEditRefusalRepair(planned.reason, originalRepair),
        }),
      },
    };
  }
  if (planned.kind === "unchanged") {
    return { kind: "complete" };
  }
  const entry: RecordIdPlanEntry = {
    note: input.notePath,
    family: input.grant.family,
    recordId: input.grant.recordId,
    baseFingerprint: planned.baseFingerprint,
    afterFingerprint: planned.afterFingerprint,
  };
  return {
    kind: "prepared",
    prepared: {
      entry,
      grant: input.grant,
      baseBytes: input.noteBytes,
      afterBytes: planned.afterBytes,
    },
  };
}

function evaluateTargetNote(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly familyTable: Parameters<typeof grantRecordId>[0]["table"];
  readonly familyTableText: string;
  readonly archetypeTableText: string | undefined;
  readonly filed: Parameters<typeof grantRecordId>[0]["filed"];
  readonly reserved: Map<RecordId, string>;
}): TargetEvaluationOutcome {
  const readBytes = readTargetNoteBytes(input.wikiRoot, input.notePath);
  if (!readBytes.ok) {
    return {
      kind: "refused",
      refusal: {
        note: input.notePath,
        code: "record-id-not-assignable",
        cause: readBytes.cause,
      },
    };
  }
  const decoded = decodeUtf8(readBytes.bytes);
  if (decoded.kind !== "ok") {
    return {
      kind: "refused",
      refusal: {
        note: input.notePath,
        code: "record-id-not-assignable",
        cause: refusalLine({
          problem: `Note "${input.notePath}" contains invalid UTF-8 byte sequences.`,
          repair:
            "save the note as valid UTF-8 and run note record-id plan again.",
        }),
      },
    };
  }
  const headerOutcome = parseHeaderOutcome(decoded.text);
  const note = parseNote(input.notePath, decoded.text);
  const grantOutcome = grantRecordId({
    note,
    header: grantHeaderOf(headerOutcome),
    table: input.familyTable,
    filed: input.filed,
    reserved: input.reserved,
  });
  switch (grantOutcome.kind) {
    case "complete":
      return { kind: "complete" };
    case "refused":
      return {
        kind: "refused",
        refusal: {
          note: input.notePath,
          code: grantOutcome.refusal.code,
          cause: grantOutcome.refusal.message,
        },
      };
    case "granted":
      input.reserved.set(grantOutcome.grant.recordId, input.notePath);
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

function listFamilyFolderNotes(
  wikiRoot: string,
  table: Parameters<typeof grantRecordId>[0]["table"],
  route: "note record-id plan" | "note record-id apply",
):
  | { readonly ok: true; readonly notePaths: readonly string[] }
  | { readonly ok: false; readonly message: string } {
  const familyFolders = [
    ...table.families.map((entry) => entry.folder),
    ...Object.keys(table.reservedFamilies),
  ];
  try {
    return {
      ok: true,
      notePaths: listFamilyFolderNotePaths(wikiRoot, familyFolders),
    };
  } catch (error) {
    if (error instanceof WikiReadRefusal) {
      return {
        ok: false,
        message: withRepair(
          error.message,
          `fix the unreadable entry inside the family folders and run ${route} again.`,
        ),
      };
    }
    throw error;
  }
}

function planSingleNote(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly familyTable: Parameters<typeof grantRecordId>[0]["table"];
  readonly familyTableText: string;
  readonly archetypeTableText: string | undefined;
  readonly filed: Parameters<typeof grantRecordId>[0]["filed"];
}): RecordIdPlanOutcome {
  const scope = { kind: "single-note" as const, notePath: input.notePath };
  const evaluated = evaluateTargetNote({
    ...input,
    reserved: new Map(),
  });
  switch (evaluated.kind) {
    case "complete":
      return { kind: "complete", scope };
    case "refused":
      return { kind: "refused", refusals: [evaluated.refusal] };
    case "prepared": {
      const entries = [evaluated.prepared.entry] as const;
      return {
        kind: "planned",
        scope,
        planFingerprint: fingerprintOfPlanEntries(entries),
        entries,
        preparedEntries: [evaluated.prepared],
      };
    }
    default: {
      const unhandled: never = evaluated;
      return unhandled;
    }
  }
}

function planWholeWiki(input: {
  readonly wikiRoot: string;
  readonly familyTable: Parameters<typeof grantRecordId>[0]["table"];
  readonly familyTableText: string;
  readonly archetypeTableText: string | undefined;
  readonly filed: Parameters<typeof grantRecordId>[0]["filed"];
  readonly route: "note record-id plan" | "note record-id apply";
}): RecordIdPlanOutcome {
  const listedPaths = listFamilyFolderNotes(
    input.wikiRoot,
    input.familyTable,
    input.route,
  );
  if (!listedPaths.ok) {
    return { kind: "precondition", message: listedPaths.message };
  }
  const reserved = new Map<RecordId, string>();
  const preparedEntries: PreparedRecordIdEntry[] = [];
  const refusals: RecordIdPlanRefusal[] = [];

  for (const notePath of listedPaths.notePaths) {
    const evaluated = evaluateTargetNote({
      wikiRoot: input.wikiRoot,
      notePath,
      familyTable: input.familyTable,
      familyTableText: input.familyTableText,
      archetypeTableText: input.archetypeTableText,
      filed: input.filed,
      reserved,
    });
    switch (evaluated.kind) {
      case "complete":
        break;
      case "refused":
        refusals.push(evaluated.refusal);
        break;
      case "prepared":
        preparedEntries.push(evaluated.prepared);
        break;
      default: {
        const unhandled: never = evaluated;
        return unhandled;
      }
    }
  }

  const [firstRefusal, ...restRefusals] = refusals;
  if (firstRefusal !== undefined) {
    return { kind: "refused", refusals: [firstRefusal, ...restRefusals] };
  }
  const [firstPrepared, ...restPrepared] = preparedEntries;
  const scope = {
    kind: "whole-wiki" as const,
    notePaths: listedPaths.notePaths,
  };
  if (firstPrepared === undefined) {
    return { kind: "complete", scope };
  }
  const allPrepared: readonly [
    PreparedRecordIdEntry,
    ...PreparedRecordIdEntry[],
  ] = [firstPrepared, ...restPrepared];
  const entries: readonly [RecordIdPlanEntry, ...RecordIdPlanEntry[]] = [
    firstPrepared.entry,
    ...restPrepared.map((item) => item.entry),
  ];
  return {
    kind: "planned",
    scope,
    planFingerprint: fingerprintOfPlanEntries(entries),
    entries,
    preparedEntries: allPrepared,
  };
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
  const resolvedNote =
    input.note === undefined
      ? null
      : resolveTargetPath(input.wikiRoot, input.note, route);
  if (resolvedNote !== null && !resolvedNote.ok) {
    return { kind: "precondition", message: resolvedNote.message };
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
  if (resolvedNote === null) {
    return planWholeWiki({
      wikiRoot: input.wikiRoot,
      familyTable: loadedTable.value.table,
      familyTableText: loadedTable.value.text,
      archetypeTableText: archetypeText.value,
      filed: listed.filed,
      route,
    });
  }
  return planSingleNote({
    wikiRoot: input.wikiRoot,
    notePath: resolvedNote.notePath,
    familyTable: loadedTable.value.table,
    familyTableText: loadedTable.value.text,
    archetypeTableText: archetypeText.value,
    filed: listed.filed,
  });
}
