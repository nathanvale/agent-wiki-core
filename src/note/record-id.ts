import { resolve } from "node:path";
import { changing, command, commonCauses } from "agent-cli-kernel";
import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import {
  unattendedModeOf,
  unattendedOption,
} from "../shared/unattended/rules.ts";
import { ownerRequiredAnswer } from "../shared/unattended/stations.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  refused,
  report,
  stringOption,
  succeeded,
  wikiOption,
  wikiStations,
  withWikiRootAsync,
  type WikiHelpGroup,
} from "../shared/wiki-command.ts";
import { withRepair } from "./write.ts";
import { writeEffect, type NoteEditApplyOptions } from "./edit/transaction.ts";
import { executeRecordIdApply } from "./record-id/apply.ts";
import { planRecordIds } from "./record-id/plan.ts";
import {
  formatRecordIdRefusals,
  parsePlanFingerprint,
  recordIdPlainLines,
} from "./record-id/rules.ts";
import { noteRecordIdApplyStations } from "./record-id/stations.ts";

type NoteRecordIdPlanOptions = {
  readonly noteSurface: NoteSurfaceFactory;
};

type NoteRecordIdApplyOptions = NoteEditApplyOptions;

const noteOption = stringOption(
  "--note",
  "Wiki-relative path of the family-folder note to plan or assign a record ID for.",
  false,
  512,
);

const planFingerprintOption = stringOption(
  "--plan-fingerprint",
  "Expected SHA-256 hex fingerprint from note record-id plan.",
  true,
  64,
);

function nonFileSurfaceRefusal(
  noteSurface: NoteSurfaceFactory,
  rawWiki: string,
  route: "note record-id plan" | "note record-id apply",
) {
  const profile = surfaceProfileFor(noteSurface, resolve(rawWiki));
  switch (profile.notes) {
    case "files":
      return { ok: true as const, profile };
    case "remote":
      return {
        ok: false as const,
        message: refusalLine({
          problem: `${route} edits local note files and cannot run on the "${profile.surface}" surface, whose notes are not files.`,
          repair: `run ${route} on a wiki whose note surface stores notes as files.`,
        }),
      };
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}

export function noteRecordIdPlanFor<const Cli extends string>(
  cli: Cli,
  options: NoteRecordIdPlanOptions,
) {
  const identity: `${Cli}.note.record-id.plan` = `${cli}.note.record-id.plan`;

  return command({
    identity,
    route: ["note", "record-id", "plan"],
    summary:
      "Plan initial record ID writes for family-folder notes without writing.",
    group: "Notes" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [wikiOption, noteOption],
    },
    capabilities: { diagnostics: true },
    stations: wikiStations(identity),
    plain: recordIdPlainLines,
    run: async (parsed, context) => {
      const surfaceCheck = nonFileSurfaceRefusal(
        options.noteSurface,
        parsed["--wiki"],
        "note record-id plan",
      );
      if (!surfaceCheck.ok) {
        return context.result(
          preconditionUnmet(identity),
          refused(surfaceCheck.message),
        );
      }
      const rootOutcome = await withWikiRootAsync(
        parsed["--wiki"],
        (wikiRoot) =>
          planRecordIds({
            wikiRoot,
            noteSurface: options.noteSurface,
            signal: context.signal,
            ...(parsed["--note"] === undefined
              ? {}
              : { note: parsed["--note"] }),
            route: "note record-id plan",
          }),
        surfaceCheck.profile,
      );
      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const outcome = rootOutcome.value;
      switch (outcome.kind) {
        case "planned":
          return context.result(
            succeeded(identity),
            report(
              `Planned ${String(outcome.entries.length)} record ID write${outcome.entries.length === 1 ? "" : "s"}.`,
              {
                status: "planned",
                planFingerprint: outcome.planFingerprint,
                entries: outcome.entries,
              },
            ),
          );
        case "complete":
          return context.result(
            succeeded(identity),
            report("No record ID writes needed.", {
              status: "complete",
              entries: [],
            }),
          );
        case "refused":
          return context.result(
            preconditionUnmet(identity),
            refused(formatRecordIdRefusals(outcome.refusals)),
          );
        case "surface-fault":
          return context.result(
            preconditionUnmet(identity),
            refused(
              withRepair(
                outcome.fault.repair,
                "check the wiki notes and run note record-id plan again.",
              ),
            ),
          );
        case "precondition":
          return context.result(
            preconditionUnmet(identity),
            refused(outcome.message),
          );
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
    },
  });
}

export function noteRecordIdApplyFor<const Cli extends string>(
  cli: Cli,
  options: NoteRecordIdApplyOptions,
) {
  const identity: `${Cli}.note.record-id.apply` = `${cli}.note.record-id.apply`;
  const completedCode = "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses;

  return changing({
    identity,
    route: ["note", "record-id", "apply"],
    summary: "Apply a planned initial record ID write to a family-folder note.",
    group: "Notes" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [
        wikiOption,
        noteOption,
        planFingerprintOption,
        unattendedOption,
      ],
    },
    capabilities: { diagnostics: true },
    effectClass: "repository-local",
    effects: [writeEffect],
    ifNoResult: options.state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_NOTE_EDIT_HELD",
    unresolvedCaseCause: "DOMAIN_NOTE_EDIT_UNRESOLVED",
    stations: noteRecordIdApplyStations(cli, identity),
    plain: recordIdPlainLines,
    run: async (parsed, context) => {
      const ownerRefusal = ownerRequiredAnswer({
        identity,
        route: "note record-id apply",
        mode: unattendedModeOf({
          option: parsed["--unattended"],
          environment: options.environment,
        }),
      });
      if (ownerRefusal !== null) {
        return context.result(...ownerRefusal);
      }
      const expectedFingerprint = parsePlanFingerprint(
        parsed["--plan-fingerprint"],
      );
      if (expectedFingerprint === null) {
        return context.result(
          preconditionUnmet(identity),
          refused(
            refusalLine({
              problem:
                "Invalid --plan-fingerprint: expected a 64-character lowercase hex SHA-256 fingerprint.",
              repair:
                "run note record-id plan --wiki <root> and pass its planFingerprint to note record-id apply --wiki <root> --plan-fingerprint <sha256>.",
            }),
          ),
        );
      }
      const surfaceCheck = nonFileSurfaceRefusal(
        options.noteSurface,
        parsed["--wiki"],
        "note record-id apply",
      );
      if (!surfaceCheck.ok) {
        return context.result(
          preconditionUnmet(identity),
          refused(surfaceCheck.message),
        );
      }
      const rootOutcome = await withWikiRootAsync(
        parsed["--wiki"],
        async (wikiRoot) => {
          const replanned = await planRecordIds({
            wikiRoot,
            noteSurface: options.noteSurface,
            signal: context.signal,
            ...(parsed["--note"] === undefined
              ? {}
              : { note: parsed["--note"] }),
            route: "note record-id apply",
          });
          return { wikiRoot, replanned };
        },
        surfaceCheck.profile,
      );
      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const reply = await executeRecordIdApply({
        identity,
        wikiRoot: rootOutcome.value.wikiRoot,
        rawNote: parsed["--note"],
        expectedFingerprint,
        replanned: rootOutcome.value.replanned,
        stateContext: context.state,
        options,
        signal: context.signal,
      });
      switch (reply.kind) {
        case "precondition":
          return context.result(
            preconditionUnmet(identity),
            refused(reply.message),
          );
        case "blocked":
          return context.result(
            { commandIdentity: identity, causeCode: reply.causeCode },
            { message: reply.message, data: null, effects: noEffects },
          );
        case "unconfirmed":
          return context.result(
            {
              commandIdentity: identity,
              causeCode: "DOMAIN_NOTE_EDIT_UNCONFIRMED",
            },
            {
              message: reply.message,
              data: null,
              transaction: reply.transaction,
            },
          );
        case "completed":
          return context.result(
            { commandIdentity: identity, causeCode: completedCode },
            {
              message: reply.message,
              data: reply.data,
              transaction: reply.transaction,
            },
          );
        default: {
          const unhandled: never = reply;
          return unhandled;
        }
      }
    },
  });
}
