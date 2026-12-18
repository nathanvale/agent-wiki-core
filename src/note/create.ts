import { changing, commonCauses } from "agent-cli-kernel";
import type { StateCapability } from "agent-cli-kernel";
import { readFamilyTable } from "../shared/family-table.ts";
import { savedNameFor } from "../shared/note-surface.ts";
import {
  noInput,
  preconditionUnmet,
  stringOption,
  wikiOption,
} from "../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import {
  hasRootedBytes,
  hasRootedEntry,
  writeRootedBytes,
} from "../shared/wiki-write.ts";
import { noteCreatePlainLines, planNoteCreate } from "./create/rules.ts";
import type { NoteCreatePlan } from "./create/rules.ts";
import { noteCreateStations } from "./create/stations.ts";
import {
  checkNoteWritePlan,
  existingPathRefusal,
  familyOption,
  noteWriteRefusalBody,
  noteWriteReplyData,
  runNoteWriteCommand,
  runNoteWriteStep,
  unknownPathRefusal,
  variantOption,
} from "./write.ts";
import type {
  NoteWriteOptions,
  NoteWritePrepareOutcome,
  NoteWriteRefusalKind,
} from "./write.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const writeEffect = "note.create";
const routeName = "note create" as const;

const blockedCauseCodes: Readonly<
  Record<
    NoteWriteRefusalKind,
    | "DOMAIN_NOTE_CREATE_HELD"
    | "DOMAIN_NOTE_CREATE_UNRESOLVED"
    | "DOMAIN_NOTE_CREATE_UNAVAILABLE"
  >
> = {
  held: "DOMAIN_NOTE_CREATE_HELD",
  unresolved: "DOMAIN_NOTE_CREATE_UNRESOLVED",
  unavailable: "DOMAIN_NOTE_CREATE_UNAVAILABLE",
};

const titleOption = stringOption(
  "--title",
  "Record title used to fill the template, form the file name and derive record_id.",
  true,
  512,
);

async function prepareNoteCreate(
  wikiRoot: string,
  parsed: {
    readonly "--family": string;
    readonly "--variant"?: string;
    readonly "--title": string;
  },
  options: NoteWriteOptions,
): Promise<NoteWritePrepareOutcome<NoteCreatePlan>> {
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `${loaded.path}: ${loaded.detail}`,
        repair: `create or correct ${loaded.path} and run note create again.`,
      }),
    };
  }
  const clockOutcome = options.calendar.read();
  if (!clockOutcome.ok) {
    return { kind: "precondition", message: clockOutcome.message };
  }
  return checkNoteWritePlan({
    wikiRoot,
    table: loaded.table,
    planned: planNoteCreate(loaded.table, {
      family: parsed["--family"],
      ...(parsed["--variant"] === undefined
        ? {}
        : { variant: parsed["--variant"] }),
      title: parsed["--title"],
      date: clockOutcome.day,
    }),
    options,
    route: routeName,
    titleRepair: "pass a different --title",
    sharedNameRepair: (existingPath) =>
      `pass a different --title or rename ${existingPath}`,
  });
}

function runCreateTransaction(
  identity: string,
  stateContext: StateCapability<typeof writeEffect>,
  wikiRoot: string,
  plan: NoteCreatePlan,
  options: NoteWriteOptions,
) {
  const bytes = Buffer.from(plan.content, "utf8");
  return runNoteWriteStep({
    identity,
    effect: writeEffect,
    stateContext,
    wikiRoot,
    resourcePaths: [plan.path],
    options,
    work: async (holder, record, operationId) => {
      const entryState = hasRootedEntry(wikiRoot, plan.path);
      if (entryState !== false) {
        holder.preconditionMessage =
          entryState === true
            ? existingPathRefusal(
                plan.path,
                routeName,
                "pass a different --title",
              )
            : unknownPathRefusal(plan.path, routeName);
        return;
      }
      const tempRelativePath = savedNameFor(plan.path, operationId);
      await record(
        () => {
          writeRootedBytes(wikiRoot, plan.path, bytes, {
            tempRelativePath,
            createParents: true,
            ...(options.fileSeam === undefined
              ? {}
              : { fileSeam: options.fileSeam }),
          });
          holder.written = true;
          return Promise.resolve();
        },
        () =>
          Promise.resolve(
            holder.written && hasRootedBytes(wikiRoot, plan.path, bytes),
          ),
      );
    },
  });
}

export function noteCreateFor<const Cli extends string>(
  cli: Cli,
  options: NoteWriteOptions,
) {
  const identity: `${Cli}.note.create` = `${cli}.note.create`;

  return changing({
    identity,
    route: ["note", "create"],
    summary:
      "Create a new record from its family template at its expected path.",
    group: "Notes" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [wikiOption, familyOption, variantOption, titleOption],
    },
    capabilities: { diagnostics: true },
    effectClass: "repository-local",
    effects: [writeEffect],
    ifNoResult: options.state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_NOTE_CREATE_HELD",
    unresolvedCaseCause: "DOMAIN_NOTE_CREATE_UNRESOLVED",
    stations: noteCreateStations(cli, identity),
    plain: noteCreatePlainLines,
    run: (parsed, context) =>
      runNoteWriteCommand({
        wiki: parsed["--wiki"],
        route: routeName,
        label: "Note create",
        options,
        diagnostics: context.diagnostics,
        blockedCauseCode: (kind) => blockedCauseCodes[kind],
        unconfirmedCauseCode: "DOMAIN_NOTE_CREATE_UNCONFIRMED",
        prepare: (wikiRoot) => prepareNoteCreate(wikiRoot, parsed, options),
        execute: (wikiRoot, plan) =>
          runCreateTransaction(
            identity,
            context.state,
            wikiRoot,
            plan,
            options,
          ),
        onPrecondition: (refusal) =>
          context.result(preconditionUnmet(identity), refusal),
        onBlocked: (refusalKind, message) =>
          context.result(
            {
              commandIdentity: identity,
              causeCode: blockedCauseCodes[refusalKind],
            },
            noteWriteRefusalBody(message),
          ),
        onUnconfirmed: (plan, proof) =>
          context.result(
            {
              commandIdentity: identity,
              causeCode: "DOMAIN_NOTE_CREATE_UNCONFIRMED",
            },
            {
              message: refusalLine({
                problem: `Note create started for ${plan.path} and did not confirm.`,
                repair: `run state report to see the note path and operation id, then check ${plan.path} on disk by hand. That note stays blocked until a qualified close exists or the same note create supersedes it.`,
              }),
              data: null,
              transaction: proof,
            },
          ),
        onCompleted: (plan, proof) =>
          context.result(
            {
              commandIdentity: identity,
              causeCode:
                "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
            },
            {
              message: `Created ${plan.path} for family "${plan.family}".`,
              data: noteWriteReplyData("created", plan),
              transaction: proof,
            },
          ),
      }),
  });
}
