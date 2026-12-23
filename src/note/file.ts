import { changing, commonCauses } from "agent-cli-kernel";
import type { StateCapability } from "agent-cli-kernel";
import { readFamilyTable } from "../shared/family-table.ts";
import { parseHeaderOutcome, parseNote } from "../shared/markdown-sections.ts";
import { savedNameFor } from "../shared/note-surface.ts";
import { textOrder } from "../shared/text/rules.ts";
import {
  noInput,
  preconditionUnmet,
  wikiOption,
} from "../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import { WikiReadRefusal } from "../shared/wiki-read.ts";
import {
  WikiWriteRefusal,
  hasRootedBytes,
  hasRootedEntry,
  listRootedFolderFiles,
  readRootedPlainFile,
  removeRootedPlainFile,
  resolveRootedRelativePath,
  writeRootedBytes,
} from "../shared/wiki-write.ts";
import {
  earlierDayNoteFileFolder,
  earlierNoteFileDay,
  matchEarlierDayNoteFilePlan,
  matchExistingNoteFilePlan,
} from "./file/match/rules.ts";
import {
  noteFilePlainLines,
  noteFileReplyBody,
  withFiledNoteFindings,
} from "./file/findings.ts";
import type {
  NoteFileRecordCheckOptions,
  PreparedNoteFilePlan,
} from "./file/findings.ts";
import { checkUnfiledPlacement, planNoteFile } from "./file/rules.ts";
import type { NoteFilePlan, NoteFileRequest } from "./file/rules.ts";
import {
  noteFileStations,
  recordOption,
  sourceOption,
} from "./file/stations.ts";
import {
  checkNoteWritePlan,
  existingPathRefusal,
  familyOption,
  noteWriteRefusalBody,
  runNoteWriteCommand,
  runNoteWriteStep,
  unknownPathRefusal,
  variantOption,
  withRepair,
} from "./write.ts";
import type {
  NoteWriteOptions,
  NoteWritePrepareOutcome,
  NoteWriteRefusalKind,
} from "./write.ts";
import { refusalLine } from "../shared/refusal-line.ts";

type NoteFileOptions = NoteWriteOptions & {
  readonly familyCheck?: NoteFileRecordCheckOptions;
};

const writeEffect = "note.file";
const routeName = "note file" as const;

const blockedCauseCodes: Readonly<
  Record<
    NoteWriteRefusalKind,
    | "DOMAIN_NOTE_FILE_HELD"
    | "DOMAIN_NOTE_FILE_UNRESOLVED"
    | "DOMAIN_NOTE_FILE_UNAVAILABLE"
  >
> = {
  held: "DOMAIN_NOTE_FILE_HELD",
  unresolved: "DOMAIN_NOTE_FILE_UNRESOLVED",
  unavailable: "DOMAIN_NOTE_FILE_UNAVAILABLE",
};

type UnfiledReadOutcome =
  | {
      readonly ok: true;
      readonly sourcePath: string;
      readonly text: string;
    }
  | { readonly ok: false; readonly message: string };

function readUnfiledNoteText(
  wikiRoot: string,
  rawRecord: string,
  table: Parameters<typeof checkUnfiledPlacement>[1],
): UnfiledReadOutcome {
  if (rawRecord.trim() === "") {
    return {
      ok: false,
      message: refusalLine({
        problem: "Unfiled note path cannot be blank.",
        repair:
          "pass --record a note path inside the unfiled folder and run note file again.",
      }),
    };
  }
  if (rawRecord.includes("\\")) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Unfiled note path "${rawRecord}" contains a backslash.`,
        repair:
          "pass --record using forward slashes inside the wiki root and run note file again.",
      }),
    };
  }
  const sourcePath = resolveRootedRelativePath(wikiRoot, rawRecord);
  const placementRefusal = checkUnfiledPlacement(sourcePath, table);
  if (placementRefusal !== null) {
    return { ok: false, message: placementRefusal };
  }
  const text = readRootedPlainFile(wikiRoot, sourcePath);
  if (text === null) {
    const folder = table.unfiledFolder ?? "the unfiled folder";
    return {
      ok: false,
      message: refusalLine({
        problem: `Unfiled note "${sourcePath}" does not exist.`,
        repair: `pass --record an existing note inside ${folder} and run note file again.`,
      }),
    };
  }
  return { ok: true, sourcePath, text };
}

function matchEarlierDayTargetPlan(
  wikiRoot: string,
  table: Parameters<typeof checkUnfiledPlacement>[1],
  request: NoteFileRequest,
  plan: NoteFilePlan,
): NoteFilePlan {
  const folderSpec = earlierDayNoteFileFolder(table, request, plan);
  if (folderSpec === null || folderSpec.folder === "") return plan;
  const ordered = listRootedFolderFiles(wikiRoot, folderSpec.folder)
    .filter(
      (fileName) =>
        earlierNoteFileDay(fileName, folderSpec.noteName, request.date) !==
        null,
    )
    .toSorted((left, right) => textOrder(right, left));
  for (const fileName of ordered) {
    const candidateDay = earlierNoteFileDay(
      fileName,
      folderSpec.noteName,
      request.date,
    );
    if (candidateDay === null) continue;
    const candidatePath = `${folderSpec.folder}${fileName}`;
    const existingText = readRootedPlainFile(wikiRoot, candidatePath);
    if (existingText === null) continue;
    const matched = matchEarlierDayNoteFilePlan({
      table,
      request,
      candidatePath,
      candidateDay,
      existingText,
    });
    if (matched !== null) return matched;
  }
  return plan;
}

function matchSamePathEarlierPlan(
  wikiRoot: string,
  table: Parameters<typeof checkUnfiledPlacement>[1],
  request: NoteFileRequest,
  plan: NoteFilePlan,
): NoteFilePlan {
  const existingText = readRootedPlainFile(wikiRoot, plan.path);
  if (existingText === null) return plan;
  const existingHeader = parseHeaderOutcome(existingText);
  if (existingHeader.kind !== "ok") return plan;
  const existingNote = parseNote(plan.path, existingText);
  return matchExistingNoteFilePlan({
    table,
    request,
    plan,
    existingText,
    existingCreated: existingNote.created,
    existingHeaderFields: existingNote.headerFields,
  });
}

function sameRootedPathRefusal(
  wikiRoot: string,
  plan: NoteFilePlan,
): string | null {
  const resolvedSource = resolveRootedRelativePath(wikiRoot, plan.sourcePath);
  const resolvedTarget = resolveRootedRelativePath(wikiRoot, plan.path);
  if (resolvedTarget !== resolvedSource) return null;
  return refusalLine({
    problem: `Planned target "${resolvedTarget}" is the same file as unfiled note "${resolvedSource}".`,
    repair: `set family "${plan.family}" folder in family-table.json to a folder outside the unfiled folder or change the note title, then run note file again.`,
  });
}

function matchExistingTargetPlan(
  wikiRoot: string,
  table: Parameters<typeof checkUnfiledPlacement>[1],
  request: NoteFileRequest,
  plan: NoteFilePlan,
):
  | { readonly ok: true; readonly plan: NoteFilePlan }
  | { readonly ok: false; readonly message: string } {
  try {
    const initialSamePath = sameRootedPathRefusal(wikiRoot, plan);
    if (initialSamePath !== null) {
      return { ok: false, message: initialSamePath };
    }
    const targetExists = hasRootedEntry(wikiRoot, plan.path);
    if (
      targetExists === true &&
      hasRootedBytes(wikiRoot, plan.path, Buffer.from(plan.content, "utf8"))
    ) {
      return { ok: true, plan };
    }
    if (targetExists === true) {
      const matched = matchSamePathEarlierPlan(wikiRoot, table, request, plan);
      if (matched !== plan) {
        return { ok: true, plan: matched };
      }
    }
    const matchedPlan = matchEarlierDayTargetPlan(
      wikiRoot,
      table,
      request,
      plan,
    );
    const matchedSamePath = sameRootedPathRefusal(wikiRoot, matchedPlan);
    if (matchedSamePath !== null) {
      return { ok: false, message: matchedSamePath };
    }
    return { ok: true, plan: matchedPlan };
  } catch (error) {
    if (error instanceof WikiWriteRefusal || error instanceof WikiReadRefusal) {
      return {
        ok: false,
        message: withRepair(
          error.message,
          "replace any symbolic link or invalid path under the wiki root and run note file again.",
        ),
      };
    }
    throw error;
  }
}

async function prepareNoteFile(
  wikiRoot: string,
  parsed: {
    readonly "--record": string;
    readonly "--family": string;
    readonly "--variant"?: string;
    readonly "--source"?: string;
  },
  options: NoteFileOptions,
): Promise<NoteWritePrepareOutcome<PreparedNoteFilePlan>> {
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `${loaded.path}: ${loaded.detail}`,
        repair: `create or correct ${loaded.path} and run note file again.`,
      }),
    };
  }
  const clockOutcome = options.calendar.read();
  if (!clockOutcome.ok) {
    return { kind: "precondition", message: clockOutcome.message };
  }
  let unfiled: UnfiledReadOutcome;
  try {
    unfiled = readUnfiledNoteText(wikiRoot, parsed["--record"], loaded.table);
  } catch (error) {
    if (error instanceof WikiWriteRefusal || error instanceof WikiReadRefusal) {
      return {
        kind: "precondition",
        message: withRepair(
          error.message,
          "replace any symbolic link or invalid path under the wiki root and run note file again.",
        ),
      };
    }
    throw error;
  }
  if (!unfiled.ok) {
    return { kind: "precondition", message: unfiled.message };
  }
  const headerOutcome = parseHeaderOutcome(unfiled.text);
  if (headerOutcome.kind === "invalid") {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `Unfiled note "${unfiled.sourcePath}" has invalid header fields: ${headerOutcome.detail}.`,
        repair: `fix the header fields between --- lines in ${unfiled.sourcePath} and run note file again.`,
      }),
    };
  }
  const parsedNote = parseNote(unfiled.sourcePath, unfiled.text);
  const request: NoteFileRequest = {
    note: {
      sourcePath: unfiled.sourcePath,
      text: parsedNote.text,
      body: headerOutcome.body,
      title: parsedNote.title,
      summary: parsedNote.summary,
      created: parsedNote.created,
      recordIdReading: parsedNote.recordIdReading,
      variant: parsedNote.variant,
      headerFields: parsedNote.headerFields,
    },
    family: parsed["--family"],
    ...(parsed["--variant"] === undefined
      ? {}
      : { variant: parsed["--variant"] }),
    ...(parsed["--source"] === undefined ? {} : { source: parsed["--source"] }),
    date: clockOutcome.day,
  };
  const initialPlan = planNoteFile(loaded.table, request);
  const planned = initialPlan.ok
    ? matchExistingTargetPlan(wikiRoot, loaded.table, request, initialPlan.plan)
    : initialPlan;
  return withFiledNoteFindings(
    await checkNoteWritePlan({
      wikiRoot,
      table: loaded.table,
      planned,
      options,
      route: routeName,
      titleRepair: "change the note title",
      sharedNameRepair: (existingPath) =>
        `rename ${existingPath} or change the note title`,
    }),
    loaded.table,
    options.familyCheck,
  );
}

function runFileTransaction(
  identity: string,
  stateContext: StateCapability<typeof writeEffect>,
  wikiRoot: string,
  plan: NoteFilePlan,
  options: NoteWriteOptions,
) {
  const bytes = Buffer.from(plan.content, "utf8");
  return runNoteWriteStep({
    identity,
    effect: writeEffect,
    stateContext,
    wikiRoot,
    resourcePaths: [plan.path, plan.sourcePath],
    options,
    work: async (holder, record, operationId) => {
      const sourceState = hasRootedEntry(wikiRoot, plan.sourcePath);
      if (sourceState !== true) {
        holder.preconditionMessage =
          sourceState === false
            ? refusalLine({
                problem: `Unfiled note "${plan.sourcePath}" does not exist.`,
                repair:
                  "pass --record an existing note inside the unfiled folder and run note file again.",
              })
            : unknownPathRefusal(plan.sourcePath, routeName);
        return;
      }
      const targetState = hasRootedEntry(wikiRoot, plan.path);
      if (targetState === null) {
        holder.preconditionMessage = unknownPathRefusal(plan.path, routeName);
        return;
      }
      const targetAlreadyMatches =
        targetState === true && hasRootedBytes(wikiRoot, plan.path, bytes);
      if (targetState === true && !targetAlreadyMatches) {
        holder.preconditionMessage = existingPathRefusal(
          plan.path,
          routeName,
          "change the note title",
        );
        return;
      }
      const tempRelativePath = savedNameFor(plan.path, operationId);
      await record(
        () => {
          if (!targetAlreadyMatches) {
            writeRootedBytes(wikiRoot, plan.path, bytes, {
              tempRelativePath,
              createParents: true,
              ...(options.fileSeam === undefined
                ? {}
                : { fileSeam: options.fileSeam }),
            });
          }
          removeRootedPlainFile(wikiRoot, plan.sourcePath, options.fileSeam);
          holder.written = true;
          return Promise.resolve();
        },
        () =>
          Promise.resolve(
            holder.written &&
              hasRootedBytes(wikiRoot, plan.path, bytes) &&
              hasRootedEntry(wikiRoot, plan.sourcePath) === false,
          ),
      );
    },
  });
}

export function noteFileFor<const Cli extends string>(
  cli: Cli,
  options: NoteFileOptions,
) {
  const identity: `${Cli}.note.file` = `${cli}.note.file`;

  return changing({
    identity,
    route: ["note", "file"],
    summary:
      "Fill required header fields on an unfiled note and move it to its family folder.",
    group: "Notes" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [
        wikiOption,
        recordOption,
        familyOption,
        variantOption,
        sourceOption,
      ],
    },
    capabilities: { diagnostics: true },
    effectClass: "repository-local",
    effects: [writeEffect],
    ifNoResult: options.state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_NOTE_FILE_HELD",
    unresolvedCaseCause: "DOMAIN_NOTE_FILE_UNRESOLVED",
    stations: noteFileStations(cli, identity),
    plain: noteFilePlainLines,
    run: (parsed, context) =>
      runNoteWriteCommand({
        wiki: parsed["--wiki"],
        route: routeName,
        label: "Note file",
        options,
        diagnostics: context.diagnostics,
        blockedCauseCode: (kind) => blockedCauseCodes[kind],
        unconfirmedCauseCode: "DOMAIN_NOTE_FILE_UNCONFIRMED",
        prepare: (wikiRoot) => prepareNoteFile(wikiRoot, parsed, options),
        execute: (wikiRoot, plan) =>
          runFileTransaction(identity, context.state, wikiRoot, plan, options),
        onCompleted: (plan, proof) =>
          context.result(
            {
              commandIdentity: identity,
              causeCode:
                "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
            },
            noteFileReplyBody(plan, proof),
          ),
        onUnconfirmed: (plan, proof) =>
          context.result(
            {
              commandIdentity: identity,
              causeCode: "DOMAIN_NOTE_FILE_UNCONFIRMED",
            },
            {
              message: refusalLine({
                problem: `Note file started for ${plan.path} and did not confirm.`,
                repair: `run state report to see the note path and operation id, then check ${plan.path} and ${plan.sourcePath} on disk by hand. If ${plan.sourcePath} is still present, run the same note file command again to finish and supersede it; if ${plan.sourcePath} is already gone and ${plan.path} is filed, that note stays blocked until a qualified close exists.`,
              }),
              data: null,
              transaction: proof,
            },
          ),
        onBlocked: (refusalKind, message) =>
          context.result(
            {
              commandIdentity: identity,
              causeCode: blockedCauseCodes[refusalKind],
            },
            noteWriteRefusalBody(message),
          ),
        onPrecondition: (refusal) =>
          context.result(preconditionUnmet(identity), refusal),
      }),
  });
}
