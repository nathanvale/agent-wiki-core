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
import type { WikiCalendar } from "../../shared/calendar/rules.ts";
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

export type NoteWriteTransactionOptions = {
  readonly noteSurface: NoteSurfaceFactory;
  readonly state: NoteEditStateHandle;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly commandOwnedSections?: readonly SectionHeading[];
  readonly fileSeam?: WikiWriteSeam;
};

export type NoteEditPlanOptions = {
  readonly noteSurface: NoteSurfaceFactory;
  readonly calendar: WikiCalendar;
  readonly commandOwnedSections?: readonly SectionHeading[];
};

export type NoteEditApplyOptions = NoteWriteTransactionOptions & {
  readonly calendar: WikiCalendar;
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

export type NoteEditReadyPlan = Exclude<
  NoteEditApplyPrepared,
  { readonly kind: "precondition" }
>;

type NoteBytesPreflightStop = {
  readonly kind: "preflight-refused";
  readonly notePath: string;
  readonly message: string;
};

export type NoteWritePreflightStop =
  | NoteBytesPreflightStop
  | {
      readonly kind: "surface-fault";
      readonly notePath: string;
      readonly fault: SurfaceFault;
    }
  | {
      readonly kind: "record-id-refused";
      readonly notePath: string;
      readonly code: RecordIdRefusalCode | "record-id-plan-changed";
      readonly message: string;
    };

type NoteEditStepState =
  | { readonly kind: "idle" }
  | { readonly kind: "preflight-refused"; readonly message: string }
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
  const clockOutcome = input.options.calendar.read();
  if (!clockOutcome.ok) {
    return { kind: "precondition", message: clockOutcome.message };
  }
  const planned = planResolvedNoteEdit({
    wikiRoot: input.wikiRoot,
    target: target.value,
    changes: parsedChanges.value,
    commandOwnedSections: input.options.commandOwnedSections ?? [],
    day: clockOutcome.day,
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

export type NoteEditTransactionOutcome = {
  readonly txOutcome: Awaited<
    ReturnType<NoteEditApplyOptions["state"]["transaction"]>
  >;
  readonly step: NoteEditStepState;
};

export async function preflightNoteWriteInTransaction(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly baseBytes: Uint8Array;
  readonly recordIdGrant: null;
  readonly route: "note edit" | "note record-id";
  readonly options: NoteWriteTransactionOptions;
  readonly signal?: AbortSignal;
}): Promise<NoteBytesPreflightStop | null>;
export async function preflightNoteWriteInTransaction(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly baseBytes: Uint8Array;
  readonly recordIdGrant: RecordIdGrant;
  readonly route: "note edit" | "note record-id";
  readonly options: NoteWriteTransactionOptions;
  readonly signal?: AbortSignal;
}): Promise<NoteWritePreflightStop | null>;
export async function preflightNoteWriteInTransaction(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly baseBytes: Uint8Array;
  readonly recordIdGrant: RecordIdGrant | null;
  readonly route: "note edit" | "note record-id";
  readonly options: NoteWriteTransactionOptions;
  readonly signal?: AbortSignal;
}): Promise<NoteWritePreflightStop | null> {
  const { wikiRoot, notePath, baseBytes, recordIdGrant, route, options } =
    input;
  const checked = checkExpectedRootedFile(wikiRoot, notePath, {
    kind: "bytes",
    bytes: baseBytes,
  });
  if (checked.kind !== "matches") {
    return {
      kind: "preflight-refused",
      notePath,
      message:
        checked.kind === "target-changed"
          ? refusalLine({
              problem: `Note "${notePath}" changed on disk before write.`,
              repair: `inspect ${notePath}, run ${route} plan again, and retry ${route} apply.`,
            })
          : withRepair(
              checked.message,
              `inspect ${notePath} and run ${route} apply again.`,
            ),
    };
  }
  if (recordIdGrant === null) return null;
  const rechecked = await checkRecordIdGrantInTransaction({
    wikiRoot,
    notePath,
    baseBytes,
    recordIdGrant,
    noteSurface: options.noteSurface,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (rechecked.kind === "surface-fault") {
    return { kind: "surface-fault", notePath, fault: rechecked.fault };
  }
  if (rechecked.kind === "refused") {
    return {
      kind: "record-id-refused",
      notePath,
      code: rechecked.code,
      message: rechecked.message,
    };
  }
  return null;
}

export function writeNoteBytesInTransaction(input: {
  readonly wikiRoot: string;
  readonly notePath: string;
  readonly baseBytes: Uint8Array;
  readonly afterBytes: Uint8Array;
  readonly tempSuffix: string;
  readonly options: NoteWriteTransactionOptions;
}): void {
  writeRootedBytes(input.wikiRoot, input.notePath, input.afterBytes, {
    tempRelativePath: savedNameFor(input.notePath, input.tempSuffix),
    expectedTarget: { kind: "bytes", bytes: input.baseBytes },
    verifyReadBack: true,
    ...(input.options.fileSeam === undefined
      ? {}
      : { fileSeam: input.options.fileSeam }),
  });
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
      const preflightStop = await preflightNoteWriteInTransaction({
        wikiRoot: prepared.wikiRoot,
        notePath: prepared.notePath,
        baseBytes: prepared.baseBytes,
        recordIdGrant: null,
        route: "note edit",
        options,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      if (preflightStop !== null) {
        step = { kind: "preflight-refused", message: preflightStop.message };
        return;
      }
      await transaction.record(
        writeEffect,
        () => {
          writeNoteBytesInTransaction({
            wikiRoot: prepared.wikiRoot,
            notePath: prepared.notePath,
            baseBytes: prepared.baseBytes,
            afterBytes: prepared.afterBytes,
            tempSuffix: published.operationId,
            options,
          });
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
