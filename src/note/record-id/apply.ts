import { join } from "node:path";
import type { StateCapability } from "agent-cli-kernel";
import { refusalLine } from "../../shared/refusal-line.ts";
import { jsonData } from "../../shared/wiki-command.ts";
import { hasRootedBytes } from "../../shared/wiki-write.ts";
import {
  preflightNoteWriteInTransaction,
  writeEffect,
  writeNoteBytesInTransaction,
  type NoteWritePreflightStop,
  type NoteWriteTransactionOptions,
} from "../edit/transaction.ts";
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
  ReturnType<NoteWriteTransactionOptions["state"]["transaction"]>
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
      readonly kind: "stopped";
      readonly message: string;
      readonly transaction: TransactionProof;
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

function stopMessage(input: {
  readonly stop: NoteWritePreflightStop;
  readonly written: readonly RecordIdPlanEntry[];
  readonly scope: RecordIdPlanScope;
}): string {
  const { stop, written, scope } = input;
  const flag = scopeFlag(scope);
  switch (stop.kind) {
    case "surface-fault":
      return prependWrittenSummary(
        written,
        withRepair(
          `${stop.notePath} [${stop.fault.kind}]: ${stop.fault.repair}`,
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

function stateScopeResourcesFor(
  wikiRoot: string,
  scope: RecordIdPlanScope,
): readonly { readonly resource: "note" | "wiki"; readonly path: string }[] {
  switch (scope.kind) {
    case "single-note":
      return [{ resource: "note", path: join(wikiRoot, scope.notePath) }];
    case "whole-wiki":
      if (scope.notePaths.length === 0) {
        return [{ resource: "wiki", path: wikiRoot }];
      }
      return scope.notePaths.map((notePath) => ({
        resource: "note",
        path: join(wikiRoot, notePath),
      }));
    default: {
      const unhandled: never = scope;
      return unhandled;
    }
  }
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
  readonly options: NoteWriteTransactionOptions;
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
  let stoppedAt: NoteWritePreflightStop | null = null;
  let activeNotePath = firstTarget.entry.note;

  const txOutcome = await input.options.state.transaction(
    input.stateContext,
    {
      command: input.identity,
      scope: {
        resources: stateScopeResourcesFor(input.wikiRoot, replanned.scope),
      },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      const firstStop = await preflightNoteWriteInTransaction({
        wikiRoot: input.wikiRoot,
        notePath: firstTarget.entry.note,
        baseBytes: firstTarget.baseBytes,
        recordIdGrant: firstTarget.grant,
        route: "note record-id",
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
          writeNoteBytesInTransaction({
            wikiRoot: input.wikiRoot,
            notePath: firstTarget.entry.note,
            baseBytes: firstTarget.baseBytes,
            afterBytes: firstTarget.afterBytes,
            tempSuffix: published.operationId,
            options: input.options,
          });
          writtenEntries.push(firstTarget);

          for (const [offset, target] of restTargets.entries()) {
            activeNotePath = target.entry.note;
            const stop = await preflightNoteWriteInTransaction({
              wikiRoot: input.wikiRoot,
              notePath: target.entry.note,
              baseBytes: target.baseBytes,
              recordIdGrant: target.grant,
              route: "note record-id",
              options: input.options,
              signal: input.signal,
            });
            if (stop !== null) {
              stoppedAt = stop;
              break;
            }
            writeNoteBytesInTransaction({
              wikiRoot: input.wikiRoot,
              notePath: target.entry.note,
              baseBytes: target.baseBytes,
              afterBytes: target.afterBytes,
              tempSuffix: `${published.operationId}-${String(offset + 1)}`,
              options: input.options,
            });
            writtenEntries.push(target);
          }
        },
        () => {
          const expectedCount =
            stoppedAt === null
              ? replanned.preparedEntries.length
              : writtenEntries.length;
          return Promise.resolve(
            writtenEntries.length === expectedCount &&
              writtenEntries.every((item) =>
                hasRootedBytes(
                  input.wikiRoot,
                  item.entry.note,
                  item.afterBytes,
                ),
              ),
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
        message: stopMessage({
          stop: stoppedAt,
          written: writtenPlanEntries,
          scope: replanned.scope,
        }),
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
          ? stopMessage({
              stop: stoppedAt,
              written: writtenPlanEntries,
              scope: replanned.scope,
            })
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
  if (stoppedAt !== null) {
    return {
      kind: "stopped",
      message: stopMessage({
        stop: stoppedAt,
        written: writtenPlanEntries,
        scope: replanned.scope,
      }),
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
  readonly options: NoteWriteTransactionOptions;
  readonly signal: AbortSignal;
}): Promise<RecordIdApplyReply> {
  const { replanned } = input;
  switch (replanned.kind) {
    case "complete": {
      const noopTx = await input.options.state.transaction(
        input.stateContext,
        {
          command: input.identity,
          scope: {
            resources: stateScopeResourcesFor(input.wikiRoot, replanned.scope),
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
