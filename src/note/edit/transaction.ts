import { join } from "node:path";
import type { StateCapability } from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import type {
  RecordIdGrant,
  RecordIdRefusalCode,
} from "../../note-name/record-id-grant/rules.ts";
import type {
  NoteSurfaceFactory,
  SectionHeading,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import { savedNameFor } from "../../shared/note-surface.ts";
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
import { checkRecordIdGrantInTransaction } from "./record-id-check.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export {
  mapApplyReply,
  noteEditTransactionAnswer,
} from "./transaction-answer.ts";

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
      readonly recordIdGrant: RecordIdGrant | null;
    };

export type NoteEditReadyPlan = Exclude<
  NoteEditApplyPrepared,
  { readonly kind: "precondition" }
>;

type NoteEditStepState =
  | { readonly kind: "idle" }
  | { readonly kind: "preflight-refused"; readonly message: string }
  | { readonly kind: "surface-fault"; readonly fault: SurfaceFault }
  | {
      readonly kind: "record-id-refused";
      readonly code: RecordIdRefusalCode | "record-id-plan-changed";
      readonly message: string;
    }
  | { readonly kind: "already-landed" }
  | { readonly kind: "written" };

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
    recordIdGrant: null,
  };
}

export type NoteEditTransactionOutcome = {
  readonly txOutcome: Awaited<
    ReturnType<NoteEditApplyOptions["state"]["transaction"]>
  >;
  readonly step: NoteEditStepState;
};

async function recordIdStepBeforeWrite(input: {
  readonly prepared: Extract<NoteEditReadyPlan, { readonly kind: "ready" }>;
  readonly options: NoteEditApplyOptions;
  readonly signal?: AbortSignal;
}): Promise<NoteEditStepState | null> {
  if (input.prepared.recordIdGrant === null) return null;
  const rechecked = await checkRecordIdGrantInTransaction({
    wikiRoot: input.prepared.wikiRoot,
    notePath: input.prepared.notePath,
    baseBytes: input.prepared.baseBytes,
    recordIdGrant: input.prepared.recordIdGrant,
    noteSurface: input.options.noteSurface,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (rechecked.kind === "surface-fault") {
    return { kind: "surface-fault", fault: rechecked.fault };
  }
  if (rechecked.kind === "refused") {
    return {
      kind: "record-id-refused",
      code: rechecked.code,
      message: rechecked.message,
    };
  }
  return null;
}

export async function runNoteEditTransaction(input: {
  readonly identity: string;
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly prepared: NoteEditReadyPlan;
  readonly options: NoteEditApplyOptions;
  readonly signal?: AbortSignal;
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
      const recordIdStop = await recordIdStepBeforeWrite({
        prepared,
        options,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      if (recordIdStop !== null) {
        step = recordIdStop;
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
