import { resolve } from "node:path";
import { changing, command, commonCauses } from "agent-cli-kernel";
import {
  surfaceProfileFor,
  type SurfaceRootProfile,
} from "../shared/surface-profile.ts";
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
import { noteEditDiagnosticsFor } from "./edit/diagnostics.ts";
import {
  noteEditSurfaceRefusal,
  parseNoteEditAddress,
  readPlannedNoteEdit,
  resolveNoteEditNote,
  type NoteEditAddress,
} from "./edit/note.ts";
import { noteEditJsonSchemaFile } from "./edit/parse/rules.ts";
import { noteEditPlainLines } from "./edit/plain.ts";
import { parseNoteFingerprint, type NoteFingerprint } from "./edit/rules.ts";
import { noteEditApplyStations } from "./edit/stations.ts";
import {
  noteEditTransactionAnswer,
  prepareNoteEditApply,
  runNoteEditTransaction,
  writeEffect,
  type NoteEditApplyOptions,
  type NoteEditPlanOptions,
} from "./edit/transaction.ts";
import { refusalLine } from "../shared/refusal-line.ts";

function editRefusal<R extends string>(
  reason: R,
  problem: string,
  repair: string,
): { readonly ok: false; readonly reason: R; readonly message: string } {
  return { ok: false, reason, message: refusalLine({ problem, repair }) };
}

const noteOption = stringOption(
  "--note",
  "Wiki-relative path of the filed note to edit.",
  false,
  512,
);

const recordOption = stringOption(
  "--record",
  "Record ID of the filed note to edit.",
  false,
  256,
);

const editFileOption = stringOption(
  "--edit-file",
  `Path to a UTF-8 JSON file with headerWrites and/or sectionLineEdits (see note edit example and ${noteEditJsonSchemaFile}).`,
  true,
);

const baseFingerprintOption = stringOption(
  "--base-fingerprint",
  "Expected SHA-256 hex fingerprint of the note before applying the edit.",
  true,
  64,
);

const afterFingerprintOption = stringOption(
  "--after-fingerprint",
  "Expected SHA-256 hex fingerprint of the note after applying the edit.",
  true,
  64,
);

const targetConstraints = [
  { kind: "exclusive", members: ["--note", "--record"] },
] as const;

type PrecheckOutcome =
  | {
      readonly ok: true;
      readonly address: NoteEditAddress;
      readonly profile: SurfaceRootProfile;
    }
  | {
      readonly ok: false;
      readonly reason: "aborted" | "precondition" | "non-file-surface";
      readonly message: string;
    };

function resolveCommandTargetAndProfile(input: {
  readonly signal: AbortSignal;
  readonly rawWiki: string;
  readonly rawNote: string | undefined;
  readonly rawRecord: string | undefined;
  readonly noteSurface: NoteEditPlanOptions["noteSurface"];
  readonly route: "note edit plan" | "note edit apply";
}): PrecheckOutcome {
  if (input.signal.aborted) {
    return editRefusal(
      "aborted",
      `${input.route} was aborted.`,
      "retry without an aborted signal.",
    );
  }
  const address = parseNoteEditAddress({
    rawNote: input.rawNote,
    rawRecord: input.rawRecord,
    route: input.route,
  });
  if (!address.ok) {
    return { ok: false, reason: "precondition", message: address.message };
  }
  const profile = surfaceProfileFor(input.noteSurface, resolve(input.rawWiki));
  const surfaceRefusal = noteEditSurfaceRefusal(profile, input.route);
  if (surfaceRefusal !== null) {
    return { ok: false, reason: "non-file-surface", message: surfaceRefusal };
  }
  return { ok: true, address: address.value, profile };
}

type ApplyInputCheck =
  | {
      readonly ok: true;
      readonly address: NoteEditAddress;
      readonly profile: SurfaceRootProfile;
      readonly expectedBase: NoteFingerprint;
      readonly expectedAfter: NoteFingerprint;
    }
  | {
      readonly ok: false;
      readonly reason: "aborted" | "precondition" | "non-file-surface";
      readonly message: string;
    };

function parseApplyPrecheck(input: {
  readonly signal: AbortSignal;
  readonly rawWiki: string;
  readonly rawNote: string | undefined;
  readonly rawRecord: string | undefined;
  readonly rawBase: string;
  readonly rawAfter: string;
  readonly noteSurface: NoteEditPlanOptions["noteSurface"];
}): ApplyInputCheck {
  if (input.signal.aborted)
    return editRefusal(
      "aborted",
      "Note edit apply was aborted.",
      "retry without an aborted signal.",
    );
  const expectedBase = parseNoteFingerprint(input.rawBase);
  const expectedAfter = parseNoteFingerprint(input.rawAfter);
  if (expectedBase === null || expectedAfter === null)
    return editRefusal(
      "precondition",
      "Invalid fingerprint option: expected a 64-character lowercase hex SHA-256 fingerprint.",
      "run note edit plan --wiki <root> --edit-file <path> and pass its baseFingerprint and afterFingerprint.",
    );
  const checked = resolveCommandTargetAndProfile({
    signal: input.signal,
    rawWiki: input.rawWiki,
    rawNote: input.rawNote,
    rawRecord: input.rawRecord,
    noteSurface: input.noteSurface,
    route: "note edit apply",
  });
  if (!checked.ok) return checked;
  return {
    ok: true,
    address: checked.address,
    profile: checked.profile,
    expectedBase,
    expectedAfter,
  };
}

type PrecheckedRootOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly reason:
        | "aborted"
        | "precondition"
        | "non-file-surface"
        | "wiki-root";
      readonly refusal: ReturnType<typeof refused>;
    };

async function withPrecheckedWikiRoot<
  Check extends { readonly ok: true; readonly profile: SurfaceRootProfile },
  Value,
>(input: {
  readonly rawWiki: string;
  readonly precheck:
    | Check
    | {
        readonly ok: false;
        readonly reason: "aborted" | "precondition" | "non-file-surface";
        readonly message: string;
      };
  readonly read: (wikiRoot: string, checked: Check) => Promise<Value>;
}): Promise<PrecheckedRootOutcome<Value>> {
  if (!input.precheck.ok) {
    return {
      ok: false,
      reason: input.precheck.reason,
      refusal: refused(input.precheck.message),
    };
  }
  const checked = input.precheck;
  const rootOutcome = await withWikiRootAsync(
    input.rawWiki,
    (wikiRoot) => input.read(wikiRoot, checked),
    checked.profile,
  );
  if (!rootOutcome.ok) {
    return { ok: false, reason: "wiki-root", refusal: rootOutcome.refusal };
  }
  return { ok: true, value: rootOutcome.value };
}

export function noteEditPlanFor<const Cli extends string>(
  cli: Cli,
  options: NoteEditPlanOptions,
) {
  const identity: `${Cli}.note.edit.plan` = `${cli}.note.edit.plan`;
  const preconditionCode =
    "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses;
  const successCode = "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses;

  return command({
    identity,
    route: ["note", "edit", "plan"],
    summary:
      "Plan owner-confirmed header or section line edits to a filed note without writing.",
    group: "Notes" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [wikiOption, noteOption, recordOption, editFileOption],
      constraints: [...targetConstraints],
    },
    capabilities: { diagnostics: true },
    stations: wikiStations(identity),
    plain: noteEditPlainLines,
    run: async (parsed, context) => {
      const diag = noteEditDiagnosticsFor(
        context.diagnostics,
        "note edit plan",
      );
      try {
        const rootOutcome = await withPrecheckedWikiRoot({
          rawWiki: parsed["--wiki"],
          precheck: resolveCommandTargetAndProfile({
            signal: context.signal,
            rawWiki: parsed["--wiki"],
            rawNote: parsed["--note"],
            rawRecord: parsed["--record"],
            noteSurface: options.noteSurface,
            route: "note edit plan",
          }),
          read: async (wikiRoot, checked) => {
            const target = await resolveNoteEditNote({
              wikiRoot,
              address: checked.address,
              noteSurface: options.noteSurface,
              signal: context.signal,
              route: "note edit plan",
            });
            if (!target.ok) return target;
            const planned = readPlannedNoteEdit({
              wikiRoot,
              target: target.value,
              rawEditFile: parsed["--edit-file"],
              commandOwnedSections: options.commandOwnedSections ?? [],
              route: "note edit plan",
            });
            if (!planned.ok) return planned;
            return {
              ok: true as const,
              notePath: target.value.notePath,
              plan: planned.value,
            };
          },
        });
        if (!rootOutcome.ok) {
          diag.refused(preconditionCode, rootOutcome.reason);
          return context.result(
            preconditionUnmet(identity),
            rootOutcome.refusal,
          );
        }
        if (!rootOutcome.value.ok) {
          diag.refused(preconditionCode, "precondition");
          return context.result(
            preconditionUnmet(identity),
            refused(rootOutcome.value.message),
          );
        }
        const { notePath, plan } = rootOutcome.value;
        const headerChanges = plan.kind === "ready" ? plan.headerChanges : [];
        const sectionChanges = plan.kind === "ready" ? plan.sectionChanges : [];
        const status = plan.kind === "ready" ? "ready" : "unchanged";
        diag.completed({
          causeCode: successCode,
          status,
          headerChangeCount: headerChanges.length,
          sectionChangeCount: sectionChanges.length,
        });
        return context.result(
          succeeded(identity),
          report(
            status === "unchanged"
              ? `No changes planned for ${notePath}.`
              : `Planned note edit for ${notePath}.`,
            {
              notePath,
              status,
              baseFingerprint: plan.baseFingerprint,
              afterFingerprint: plan.afterFingerprint,
              headerChanges,
              sectionChanges,
            },
          ),
        );
      } catch (error) {
        diag.failed(error);
        throw error;
      }
    },
  });
}

export function noteEditApplyFor<const Cli extends string>(
  cli: Cli,
  options: NoteEditApplyOptions,
) {
  const identity: `${Cli}.note.edit.apply` = `${cli}.note.edit.apply`;
  const preconditionCode =
    "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses;
  const completedCode = "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses;

  return changing({
    identity,
    route: ["note", "edit", "apply"],
    summary:
      "Apply a planned owner-confirmed header or section line edit to a filed note.",
    group: "Notes" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [
        wikiOption,
        noteOption,
        recordOption,
        editFileOption,
        baseFingerprintOption,
        afterFingerprintOption,
        unattendedOption,
      ],
      constraints: [...targetConstraints],
    },
    capabilities: { diagnostics: true },
    effectClass: "repository-local",
    effects: [writeEffect],
    ifNoResult: options.state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_NOTE_EDIT_HELD",
    unresolvedCaseCause: "DOMAIN_NOTE_EDIT_UNRESOLVED",
    stations: noteEditApplyStations(cli, identity),
    plain: noteEditPlainLines,
    run: async (parsed, context) => {
      const diag = noteEditDiagnosticsFor(
        context.diagnostics,
        "note edit apply",
      );
      try {
        const ownerRefusal = ownerRequiredAnswer({
          identity,
          route: "note edit apply",
          mode: unattendedModeOf({
            option: parsed["--unattended"],
            environment: options.environment,
          }),
        });
        if (ownerRefusal !== null) {
          diag.refused("DOMAIN_OWNER_REQUIRED", "owner-required");
          return context.result(...ownerRefusal);
        }
        const rootOutcome = await withPrecheckedWikiRoot({
          rawWiki: parsed["--wiki"],
          precheck: parseApplyPrecheck({
            signal: context.signal,
            rawWiki: parsed["--wiki"],
            rawNote: parsed["--note"],
            rawRecord: parsed["--record"],
            rawBase: parsed["--base-fingerprint"],
            rawAfter: parsed["--after-fingerprint"],
            noteSurface: options.noteSurface,
          }),
          read: (wikiRoot, checked) =>
            prepareNoteEditApply({
              wikiRoot,
              address: checked.address,
              rawEditFile: parsed["--edit-file"],
              expectedBase: checked.expectedBase,
              expectedAfter: checked.expectedAfter,
              options,
              signal: context.signal,
            }),
        });
        if (!rootOutcome.ok) {
          diag.refused(preconditionCode, rootOutcome.reason);
          return context.result(
            preconditionUnmet(identity),
            rootOutcome.refusal,
          );
        }
        if (rootOutcome.value.kind === "precondition") {
          diag.refused(preconditionCode, "precondition");
          return context.result(
            preconditionUnmet(identity),
            refused(rootOutcome.value.message),
          );
        }
        if (context.signal.aborted) {
          diag.refused(preconditionCode, "aborted");
          const { message } = editRefusal(
            "aborted",
            "Note edit apply was aborted before starting the transaction.",
            "retry without an aborted signal.",
          );
          return context.result(preconditionUnmet(identity), refused(message));
        }
        const prepared = rootOutcome.value;
        const ran = await runNoteEditTransaction({
          identity,
          stateContext: context.state,
          prepared,
          options,
        });
        const reply = noteEditTransactionAnswer({ diag, prepared, ran });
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
      } catch (error) {
        diag.failed(error);
        throw error;
      }
    },
  });
}
