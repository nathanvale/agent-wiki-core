import { join } from "node:path";
import type { StateCapability } from "agent-cli-kernel";
import type { RecordIdRefusalCode } from "../../note-name/record-id-grant/rules.ts";
import type { SurfaceFault } from "../../note-surface/rules.ts";
import { savedNameFor } from "../../shared/note-surface.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import { jsonData } from "../../shared/wiki-command.ts";
import { checkExpectedRootedFile } from "../../shared/wiki-write-expected.ts";
import { hasRootedBytes, writeRootedBytes } from "../../shared/wiki-write.ts";
import { checkRecordIdGrantInTransaction } from "../edit/record-id-check.ts";
import { writeEffect, type NoteEditApplyOptions } from "../edit/transaction.ts";
import { withRepair } from "../write.ts";
import {
  formatRecordIdRefusals,
  type PlanFingerprint,
  type PreparedRecordIdEntry,
  type RecordIdPlanEntry,
  type RecordIdPlanOutcome,
  type RecordIdPlanScope,
} from "./rules.ts";

type BlockedCause =
  | "DOMAIN_NOTE_EDIT_HELD"
  | "DOMAIN_NOTE_EDIT_UNRESOLVED"
  | "DOMAIN_NOTE_EDIT_UNAVAILABLE";

type RawTransactionOutcome = Awaited<
  ReturnType<NoteEditApplyOptions["state"]["transaction"]>
>;

type TransactionRefusalKind = Exclude<
  RawTransactionOutcome,
  { readonly kind: "ran" }
>["kind"];

type TransactionProof = Extract<
  RawTransactionOutcome,
  { readonly kind: "ran" }
>["proof"];

type RecordIdApplyReply =
  | { readonly kind: "precondition"; readonly message: string }
  | {
      readonly kind: "blocked";
      readonly causeCode: BlockedCause;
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

type EntryStopReason =
  | {
      readonly kind: "preflight-refused";
      readonly notePath: string;
      readonly message: string;
    }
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

function blockedCauseFor(kind: TransactionRefusalKind): BlockedCause {
  switch (kind) {
    case "held-lock":
    case "busy":
      return "DOMAIN_NOTE_EDIT_HELD";
    case "unresolved-case":
      return "DOMAIN_NOTE_EDIT_UNRESOLVED";
    case "denied":
    case "approval-lost":
    case "approval-unavailable":
    case "unavailable":
      return "DOMAIN_NOTE_EDIT_UNAVAILABLE";
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

function scopeFlag(scope: RecordIdPlanScope): string {
  return scope.kind === "single-note" ? ` --note ${scope.notePath}` : "";
}

function prependWrittenSummary(
  written: readonly RecordIdPlanEntry[],
  message: string,
): string {
  if (written.length === 0) return message;
  const list = written
    .map((item) => `${item.note} (${item.recordId})`)
    .join(", ");
  return `Already written (${list}); refused at ${message}`;
}

function stopMessage(
  stop: EntryStopReason,
  written: readonly RecordIdPlanEntry[],
  scope: RecordIdPlanScope,
): string {
  const flag = scopeFlag(scope);
  switch (stop.kind) {
    case "surface-fault":
      return prependWrittenSummary(
        written,
        withRepair(
          stop.fault.repair,
          `check the wiki notes and run note record-id plan --wiki <root>${flag} again.`,
        ),
      );
    case "record-id-refused":
      return prependWrittenSummary(
        written,
        `${stop.notePath} [${stop.code}]: ${stop.message}`,
      );
    case "preflight-refused":
      return prependWrittenSummary(
        written,
        refusalLine({
          problem: `record-id-plan-changed: ${stop.message}`,
          repair: `run note record-id plan --wiki <root>${flag} again and pass its new --plan-fingerprint.`,
        }),
      );
    default: {
      const unhandled: never = stop;
      return unhandled;
    }
  }
}

async function preflightEntryInTransaction(input: {
  readonly wikiRoot: string;
  readonly target: PreparedRecordIdEntry;
  readonly options: NoteEditApplyOptions;
  readonly signal: AbortSignal;
}): Promise<EntryStopReason | null> {
  const { wikiRoot, target, options, signal } = input;
  const notePath = target.entry.note;
  const checked = checkExpectedRootedFile(wikiRoot, notePath, {
    kind: "bytes",
    bytes: target.baseBytes,
  });
  if (checked.kind !== "matches") {
    return {
      kind: "preflight-refused",
      notePath,
      message:
        checked.kind === "target-changed"
          ? refusalLine({
              problem: `Note "${notePath}" changed on disk before write.`,
              repair: `inspect ${notePath}, run note record-id plan again, and retry note record-id apply.`,
            })
          : withRepair(
              checked.message,
              `inspect ${notePath} and run note record-id apply again.`,
            ),
    };
  }
  const rechecked = await checkRecordIdGrantInTransaction({
    wikiRoot,
    notePath,
    baseBytes: target.baseBytes,
    recordIdGrant: target.grant,
    noteSurface: options.noteSurface,
    signal,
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

function writePreparedEntry(input: {
  readonly wikiRoot: string;
  readonly target: PreparedRecordIdEntry;
  readonly operationId: string;
  readonly index: number;
  readonly options: NoteEditApplyOptions;
}): void {
  const { wikiRoot, target, operationId, index, options } = input;
  const suffix = index === 0 ? operationId : `${operationId}-${String(index)}`;
  writeRootedBytes(wikiRoot, target.entry.note, target.afterBytes, {
    tempRelativePath: savedNameFor(target.entry.note, suffix),
    expectedTarget: { kind: "bytes", bytes: target.baseBytes },
    verifyReadBack: true,
    ...(options.fileSeam === undefined ? {} : { fileSeam: options.fileSeam }),
  });
}

async function applyPlannedOutcome(input: {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly expectedFingerprint: PlanFingerprint;
  readonly replanned: Extract<
    RecordIdPlanOutcome,
    { readonly kind: "planned" }
  >;
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly options: NoteEditApplyOptions;
  readonly signal: AbortSignal;
}): Promise<RecordIdApplyReply> {
  const { replanned } = input;
  const flag = scopeFlag(replanned.scope);
  if (replanned.planFingerprint !== input.expectedFingerprint) {
    const summary = replanned.entries
      .map((item) => `${item.note} (${item.recordId})`)
      .join(", ");
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `record-id-plan-changed: fresh plan fingerprint ${replanned.planFingerprint} does not match --plan-fingerprint ${input.expectedFingerprint} (fresh entries: ${summary}).`,
        repair: `run note record-id plan --wiki <root>${flag} again and pass its new --plan-fingerprint to note record-id apply --wiki <root>${flag} --plan-fingerprint <sha256>.`,
      }),
    };
  }

  const [firstTarget, ...restTargets] = replanned.preparedEntries;
  const writtenEntries: PreparedRecordIdEntry[] = [];
  let stoppedAt: EntryStopReason | null = null;
  let activeNotePath = firstTarget.entry.note;

  const txOutcome = await input.options.state.transaction(
    input.stateContext,
    {
      command: input.identity,
      scope: {
        resources: replanned.preparedEntries.map((target) => ({
          resource: "note",
          path: join(input.wikiRoot, target.entry.note),
        })),
      },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      const firstStop = await preflightEntryInTransaction({
        wikiRoot: input.wikiRoot,
        target: firstTarget,
        options: input.options,
        signal: input.signal,
      });
      if (firstStop !== null) {
        stoppedAt = firstStop;
        return;
      }
      await transaction.record(
        writeEffect,
        async () => {
          activeNotePath = firstTarget.entry.note;
          writePreparedEntry({
            wikiRoot: input.wikiRoot,
            target: firstTarget,
            operationId: published.operationId,
            index: 0,
            options: input.options,
          });
          writtenEntries.push(firstTarget);

          for (let index = 0; index < restTargets.length; index += 1) {
            const target = restTargets[index];
            if (target === undefined) continue;
            activeNotePath = target.entry.note;
            const stop = await preflightEntryInTransaction({
              wikiRoot: input.wikiRoot,
              target,
              options: input.options,
              signal: input.signal,
            });
            if (stop !== null) {
              stoppedAt = stop;
              break;
            }
            writePreparedEntry({
              wikiRoot: input.wikiRoot,
              target,
              operationId: published.operationId,
              index: index + 1,
              options: input.options,
            });
            writtenEntries.push(target);
          }
        },
        () => {
          const allWrittenConfirmed = writtenEntries.every((item) =>
            hasRootedBytes(input.wikiRoot, item.entry.note, item.afterBytes),
          );
          return Promise.resolve(
            stoppedAt === null &&
              writtenEntries.length === replanned.preparedEntries.length &&
              allWrittenConfirmed,
          );
        },
      );
    },
  );

  const writtenPlanEntries = writtenEntries.map((item) => item.entry);
  if (txOutcome.kind !== "ran") {
    return {
      kind: "blocked",
      causeCode: blockedCauseFor(txOutcome.kind),
      message: refusalLine({
        problem: `Note record-id apply refused (${txOutcome.kind}) for ${firstTarget.entry.note}.`,
        repair: `inspect state report, then run note record-id plan --wiki <root>${flag} and note record-id apply --wiki <root>${flag} --plan-fingerprint <sha256> again.`,
      }),
    };
  }
  if (txOutcome.proof.transactionState === "unchanged") {
    if (stoppedAt !== null) {
      return {
        kind: "precondition",
        message: stopMessage(stoppedAt, writtenPlanEntries, replanned.scope),
      };
    }
    return {
      kind: "blocked",
      causeCode: "DOMAIN_NOTE_EDIT_UNAVAILABLE",
      message: refusalLine({
        problem: "Note record-id apply stopped before writing.",
        repair: "check the state folder and run note record-id apply again.",
      }),
    };
  }
  if (txOutcome.proof.transactionState !== "completed") {
    return {
      kind: "unconfirmed",
      message:
        stoppedAt !== null
          ? stopMessage(stoppedAt, writtenPlanEntries, replanned.scope)
          : prependWrittenSummary(
              writtenPlanEntries,
              refusalLine({
                problem: `Note record-id apply started for ${activeNotePath} and did not confirm.`,
                repair: `run state report to see the note path and operation id, then run note record-id plan --wiki <root>${flag}: if it reports planned, run note record-id apply --wiki <root>${flag} --plan-fingerprint <sha256> with the new fingerprint; if it reports complete, the write landed and nothing is left to apply (or restore the note from git).`,
              }),
            ),
      transaction: txOutcome.proof,
    };
  }
  const firstEntry = replanned.entries[0];
  const message =
    replanned.entries.length === 1
      ? `Assigned record_id ${firstEntry.recordId} to ${firstEntry.note}.`
      : `Assigned record_id to ${String(replanned.entries.length)} notes.`;
  return {
    kind: "completed",
    message,
    data: jsonData({
      status: "applied",
      planFingerprint: replanned.planFingerprint,
      entries: replanned.entries,
    }),
    transaction: txOutcome.proof,
  };
}

export async function executeRecordIdApply(input: {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly expectedFingerprint: PlanFingerprint;
  readonly replanned: RecordIdPlanOutcome;
  readonly stateContext: StateCapability<typeof writeEffect>;
  readonly options: NoteEditApplyOptions;
  readonly signal: AbortSignal;
}): Promise<RecordIdApplyReply> {
  const { replanned } = input;
  switch (replanned.kind) {
    case "complete": {
      const scopeResource =
        replanned.scope.kind === "single-note"
          ? {
              resource: "note",
              path: join(input.wikiRoot, replanned.scope.notePath),
            }
          : { resource: "wiki", path: input.wikiRoot };
      const noopTx = await input.options.state.transaction(
        input.stateContext,
        {
          command: input.identity,
          scope: {
            resources: [scopeResource],
          },
          supersedeUnresolved: true,
        },
        async (transaction) => {
          await transaction.record(
            writeEffect,
            () => Promise.resolve(),
            () => Promise.resolve(true),
          );
        },
      );
      if (noopTx.kind !== "ran") {
        return {
          kind: "blocked",
          causeCode: blockedCauseFor(noopTx.kind),
          message: refusalLine({
            problem: `Note record-id apply refused (${noopTx.kind}) while confirming complete state.`,
            repair: "inspect state report and run note record-id apply again.",
          }),
        };
      }
      return {
        kind: "completed",
        message:
          replanned.scope.kind === "single-note"
            ? "No record ID writes needed; note already holds its ID."
            : "No record ID writes needed; every family-folder note already holds its ID.",
        data: jsonData({ status: "complete", entries: [] }),
        transaction: noopTx.proof,
      };
    }
    case "precondition":
      return { kind: "precondition", message: replanned.message };
    case "surface-fault":
      return {
        kind: "precondition",
        message: withRepair(
          replanned.fault.repair,
          "check the wiki notes and run note record-id plan again.",
        ),
      };
    case "refused":
      return {
        kind: "precondition",
        message: formatRecordIdRefusals(
          replanned.refusals,
          "record-id-plan-changed (re-plan refused)",
        ),
      };
    case "planned":
      return applyPlannedOutcome({
        identity: input.identity,
        wikiRoot: input.wikiRoot,
        expectedFingerprint: input.expectedFingerprint,
        replanned,
        stateContext: input.stateContext,
        options: input.options,
        signal: input.signal,
      });
    default: {
      const unhandled: never = replanned;
      return unhandled;
    }
  }
}
