import { join } from "node:path";
import { commonCauses } from "agent-cli-kernel";
import type { StateCapability } from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import type {
  NoteSurfaceFactory,
  SectionHeading,
} from "../../note-surface/rules.ts";
import { savedNameFor } from "../../shared/note-surface.ts";
import { jsonData } from "../../shared/wiki-command.ts";
import { WikiReadRefusal } from "../../shared/wiki-read.ts";
import { checkExpectedRootedFile } from "../../shared/wiki-write-expected.ts";
import {
  WikiWriteRefusal,
  checkRootedWritePath,
  hasRootedBytes,
  writeRootedBytes,
} from "../../shared/wiki-write.ts";
import type { WikiWriteSeam } from "../../shared/wiki-write.ts";
import { withRepair } from "../write.ts";
import type { noteEditDiagnosticsFor } from "./diagnostics.ts";
import type {
  NoteEditHeaderChange,
  NoteEditSectionChange,
  NoteFingerprint,
} from "./rules.ts";
import {
  planResolvedNoteEdit,
  readNoteEditFileChanges,
  resolveNoteEditNote,
} from "./note.ts";
import type { NoteEditAddress } from "./note.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export const writeEffect = "note.edit";

type NoteEditStateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction"
>;

export type NoteEditPlanOptions = {
  readonly noteSurface: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
};

export type NoteEditApplyOptions = NoteEditPlanOptions & {
  readonly state: NoteEditStateHandle;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly fileSeam?: WikiWriteSeam;
};

type NoteEditApplyPrepared =
  | { readonly kind: "precondition"; readonly message: string }
  | {
      readonly kind: "already-landed";
      readonly wikiRoot: string;
      readonly notePath: string;
      readonly baseFingerprint: NoteFingerprint;
      readonly afterFingerprint: NoteFingerprint;
      readonly afterBytes: Uint8Array;
    }
  | {
      readonly kind: "ready";
      readonly wikiRoot: string;
      readonly notePath: string;
      readonly baseFingerprint: NoteFingerprint;
      readonly afterFingerprint: NoteFingerprint;
      readonly baseBytes: Uint8Array;
      readonly afterBytes: Uint8Array;
      readonly headerChanges: readonly NoteEditHeaderChange[];
      readonly sectionChanges: readonly NoteEditSectionChange[];
    };

type NoteEditReadyPlan = Exclude<
  NoteEditApplyPrepared,
  { readonly kind: "precondition" }
>;

type NoteEditStepState =
  | { readonly kind: "idle" }
  | { readonly kind: "preflight-refused"; readonly message: string }
  | { readonly kind: "already-landed" }
  | { readonly kind: "written" };

type NoteEditRefusalKind = "held" | "unresolved" | "unavailable";

const refusalCauseCodes: Readonly<
  Record<
    NoteEditRefusalKind,
    | "DOMAIN_NOTE_EDIT_HELD"
    | "DOMAIN_NOTE_EDIT_UNRESOLVED"
    | "DOMAIN_NOTE_EDIT_UNAVAILABLE"
  >
> = {
  held: "DOMAIN_NOTE_EDIT_HELD",
  unresolved: "DOMAIN_NOTE_EDIT_UNRESOLVED",
  unavailable: "DOMAIN_NOTE_EDIT_UNAVAILABLE",
};

function noteEditRefusalKind(kind: string): NoteEditRefusalKind {
  if (kind === "held-lock" || kind === "busy") return "held";
  if (kind === "unresolved-case") return "unresolved";
  return "unavailable";
}

function noteEditRefusalText(input: {
  readonly kind: NoteEditRefusalKind;
  readonly reason: string;
  readonly notePath: string;
}): string {
  switch (input.kind) {
    case "held":
      return refusalLine({
        problem: `Note edit apply refused (${input.reason}) for ${input.notePath}.`,
        repair:
          "wait for the running write to finish, or run state report to inspect it.",
      });
    case "unresolved":
      return refusalLine({
        problem: `Note edit apply refused (${input.reason}) for ${input.notePath}.`,
        repair:
          "run state report to see the note path and operation id, then run note edit apply again with the same --edit-file and fingerprints or restore the note from git.",
      });
    case "unavailable":
      return refusalLine({
        problem: `Note edit apply refused (${input.reason}) for ${input.notePath}.`,
        repair:
          "inspect the state folder and note surface, then run note edit apply again.",
      });
    default: {
      const unhandled: never = input.kind;
      return unhandled;
    }
  }
}

function preflightWritePath(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
}): string | null {
  try {
    checkRootedWritePath(
      input.wikiRoot,
      input.notePath,
      savedNameFor(input.notePath, "preflight"),
    );
    return null;
  } catch (error) {
    if (error instanceof WikiWriteRefusal || error instanceof WikiReadRefusal) {
      return withRepair(
        error.message,
        "replace any symbolic link or invalid path under the wiki root and run note edit apply again.",
      );
    }
    throw error;
  }
}

export async function prepareNoteEditApply(input: {
  readonly wikiRoot: string;
  readonly address: NoteEditAddress;
  readonly rawEditFile: string;
  readonly expectedBase: NoteFingerprint;
  readonly expectedAfter: NoteFingerprint;
  readonly options: NoteEditApplyOptions;
  readonly signal: AbortSignal;
}): Promise<NoteEditApplyPrepared> {
  const target = await resolveNoteEditNote({
    wikiRoot: input.wikiRoot,
    address: input.address,
    noteSurface: input.options.noteSurface,
    signal: input.signal,
    route: "note edit apply",
  });
  if (!target.ok) {
    return { kind: "precondition", message: target.message };
  }
  const parsedChanges = readNoteEditFileChanges(input.rawEditFile);
  if (!parsedChanges.ok) {
    return { kind: "precondition", message: parsedChanges.message };
  }
  const { notePath, noteBytes, currentFingerprint } = target.value;
  if (currentFingerprint === input.expectedAfter) {
    return {
      kind: "already-landed",
      wikiRoot: input.wikiRoot,
      notePath,
      baseFingerprint: input.expectedBase,
      afterFingerprint: input.expectedAfter,
      afterBytes: noteBytes,
    };
  }
  if (currentFingerprint !== input.expectedBase) {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `Note "${notePath}" changed on disk (current fingerprint ${currentFingerprint} matches neither --base-fingerprint ${input.expectedBase} nor --after-fingerprint ${input.expectedAfter}).`,
        repair: `inspect ${notePath}, run note edit plan again, and retry note edit apply with the new fingerprints.`,
      }),
    };
  }
  const planned = planResolvedNoteEdit({
    wikiRoot: input.wikiRoot,
    target: target.value,
    changes: parsedChanges.value,
    commandOwnedSections: input.options.commandOwnedSections ?? [],
    route: "note edit apply",
  });
  if (!planned.ok) {
    return { kind: "precondition", message: planned.message };
  }
  if (planned.value.afterFingerprint !== input.expectedAfter) {
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `Planned after-fingerprint (${planned.value.afterFingerprint}) does not match --after-fingerprint (${input.expectedAfter}).`,
        repair:
          "run note edit plan again and pass its --base-fingerprint and --after-fingerprint to note edit apply.",
      }),
    };
  }
  if (planned.value.kind === "unchanged") {
    return {
      kind: "already-landed",
      wikiRoot: input.wikiRoot,
      notePath,
      baseFingerprint: planned.value.baseFingerprint,
      afterFingerprint: planned.value.afterFingerprint,
      afterBytes: noteBytes,
    };
  }
  const writePathRefusal = preflightWritePath({
    wikiRoot: input.wikiRoot,
    notePath,
  });
  if (writePathRefusal !== null) {
    return { kind: "precondition", message: writePathRefusal };
  }
  return {
    kind: "ready",
    wikiRoot: input.wikiRoot,
    notePath,
    baseFingerprint: planned.value.baseFingerprint,
    afterFingerprint: planned.value.afterFingerprint,
    baseBytes: noteBytes,
    afterBytes: planned.value.afterBytes,
    headerChanges: planned.value.headerChanges,
    sectionChanges: planned.value.sectionChanges,
  };
}

type NoteEditTransactionOutcome = {
  readonly txOutcome: Awaited<
    ReturnType<NoteEditApplyOptions["state"]["transaction"]>
  >;
  readonly step: NoteEditStepState;
};

export async function runNoteEditTransaction(input: {
  readonly identity: string;
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly prepared: NoteEditReadyPlan;
  readonly options: NoteEditApplyOptions;
}): Promise<NoteEditTransactionOutcome> {
  const { prepared, options } = input;
  let step: NoteEditStepState = { kind: "idle" };
  const txOutcome = await options.state.transaction(
    input.stateContext,
    {
      command: input.identity,
      scope: {
        resources: [
          {
            resource: "note",
            path: join(prepared.wikiRoot, prepared.notePath),
          },
        ],
      },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      if (prepared.kind === "already-landed") {
        const checked = checkExpectedRootedFile(
          prepared.wikiRoot,
          prepared.notePath,
          { kind: "bytes", bytes: prepared.afterBytes },
        );
        if (checked.kind !== "matches") {
          step = {
            kind: "preflight-refused",
            message:
              checked.kind === "target-changed"
                ? refusalLine({
                    problem: `Note "${prepared.notePath}" changed on disk before confirming the edit.`,
                    repair: `inspect ${prepared.notePath}, run note edit plan again, and retry note edit apply.`,
                  })
                : withRepair(
                    checked.message,
                    `inspect ${prepared.notePath} and run note edit apply again.`,
                  ),
          };
          return;
        }
        await transaction.record(
          writeEffect,
          () => {
            step = { kind: "already-landed" };
            return Promise.resolve();
          },
          () =>
            Promise.resolve(
              hasRootedBytes(
                prepared.wikiRoot,
                prepared.notePath,
                prepared.afterBytes,
              ),
            ),
        );
        return;
      }
      const checked = checkExpectedRootedFile(
        prepared.wikiRoot,
        prepared.notePath,
        { kind: "bytes", bytes: prepared.baseBytes },
      );
      if (checked.kind !== "matches") {
        step = {
          kind: "preflight-refused",
          message:
            checked.kind === "target-changed"
              ? refusalLine({
                  problem: `Note "${prepared.notePath}" changed on disk before write.`,
                  repair: `inspect ${prepared.notePath}, run note edit plan again, and retry note edit apply.`,
                })
              : withRepair(
                  checked.message,
                  `inspect ${prepared.notePath} and run note edit apply again.`,
                ),
        };
        return;
      }
      const tempRelativePath = savedNameFor(
        prepared.notePath,
        published.operationId,
      );
      await transaction.record(
        writeEffect,
        () => {
          writeRootedBytes(
            prepared.wikiRoot,
            prepared.notePath,
            prepared.afterBytes,
            {
              tempRelativePath,
              expectedTarget: { kind: "bytes", bytes: prepared.baseBytes },
              verifyReadBack: true,
              ...(options.fileSeam === undefined
                ? {}
                : { fileSeam: options.fileSeam }),
            },
          );
          step = { kind: "written" };
          return Promise.resolve();
        },
        () =>
          Promise.resolve(
            step.kind === "written" &&
              hasRootedBytes(
                prepared.wikiRoot,
                prepared.notePath,
                prepared.afterBytes,
              ),
          ),
      );
    },
  );
  return { txOutcome, step };
}

type RawTransactionOutcome = Awaited<
  ReturnType<NoteEditApplyOptions["state"]["transaction"]>
>;
type TransactionProof = Extract<
  RawTransactionOutcome,
  { readonly kind: "ran" }
>["proof"];

type ApplyReplyDraft =
  | { readonly kind: "precondition"; readonly message: string }
  | {
      readonly kind: "blocked";
      readonly causeCode:
        | "DOMAIN_NOTE_EDIT_HELD"
        | "DOMAIN_NOTE_EDIT_UNRESOLVED"
        | "DOMAIN_NOTE_EDIT_UNAVAILABLE";
      readonly message: string;
    }
  | {
      readonly kind: "unconfirmed";
      readonly message: string;
      readonly transaction: TransactionProof;
    }
  | {
      readonly kind: "completed";
      readonly message: string;
      readonly data: ReturnType<typeof jsonData>;
      readonly transaction: TransactionProof;
    };

export function noteEditTransactionAnswer(input: {
  readonly diag: ReturnType<typeof noteEditDiagnosticsFor>;
  readonly prepared: NoteEditReadyPlan;
  readonly ran: NoteEditTransactionOutcome;
}): ApplyReplyDraft {
  const { diag, prepared, ran } = input;
  const { txOutcome, step } = ran;
  const preconditionCode =
    "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses;
  const completedCode = "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses;

  if (txOutcome.kind !== "ran") {
    const refusalKind = noteEditRefusalKind(txOutcome.kind);
    const causeCode = refusalCauseCodes[refusalKind];
    diag.refused(causeCode, refusalKind);
    return {
      kind: "blocked",
      causeCode,
      message: noteEditRefusalText({
        kind: refusalKind,
        reason: txOutcome.kind,
        notePath: prepared.notePath,
      }),
    };
  }
  if (txOutcome.proof.transactionState === "unchanged") {
    if (step.kind === "preflight-refused") {
      diag.refused(preconditionCode, "transaction-precondition");
      return { kind: "precondition", message: step.message };
    }
    diag.refused("DOMAIN_NOTE_EDIT_UNAVAILABLE", "stopped-before-write");
    return {
      kind: "blocked",
      causeCode: "DOMAIN_NOTE_EDIT_UNAVAILABLE",
      message: refusalLine({
        problem: "Note edit apply stopped before writing the file.",
        repair: "check the state folder and run note edit apply again.",
      }),
    };
  }
  if (
    txOutcome.proof.transactionState !== "completed" ||
    (step.kind !== "written" && step.kind !== "already-landed")
  ) {
    diag.unconfirmed(
      "DOMAIN_NOTE_EDIT_UNCONFIRMED",
      txOutcome.proof.transactionState,
    );
    return {
      kind: "unconfirmed",
      message: refusalLine({
        problem: `Note edit apply started for ${prepared.notePath} and did not confirm.`,
        repair:
          "run state report to see the note path and operation id, then run note edit apply again with the same --edit-file and fingerprints, or restore the note from git, then run state report.",
      }),
      transaction: txOutcome.proof,
    };
  }
  const status = step.kind === "already-landed" ? "unchanged" : "updated";
  const headerChanges = prepared.kind === "ready" ? prepared.headerChanges : [];
  const sectionChanges =
    prepared.kind === "ready" ? prepared.sectionChanges : [];
  diag.completed({
    causeCode: completedCode,
    status,
    headerChangeCount: headerChanges.length,
    sectionChangeCount: sectionChanges.length,
  });
  return {
    kind: "completed",
    message:
      status === "unchanged"
        ? `Note edit already landed on ${prepared.notePath}.`
        : `Applied note edit to ${prepared.notePath}.`,
    data: jsonData({
      notePath: prepared.notePath,
      status,
      baseFingerprint: prepared.baseFingerprint,
      afterFingerprint: prepared.afterFingerprint,
      headerChanges,
      sectionChanges,
    }),
    transaction: txOutcome.proof,
  };
}
