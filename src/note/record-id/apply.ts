import { join } from "node:path";
import type { StateCapability } from "agent-cli-kernel";
import { refusalLine } from "../../shared/refusal-line.ts";
import { jsonData } from "../../shared/wiki-command.ts";
import {
  runNoteEditTransaction,
  writeEffect,
  type NoteEditApplyOptions,
  type NoteEditReadyPlan,
} from "../edit/transaction.ts";
import { withRepair } from "../write.ts";
import {
  formatRecordIdRefusals,
  type PlanFingerprint,
  type RecordIdPlanOutcome,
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

function unchangedStepReply(
  notePath: string,
  step: Awaited<ReturnType<typeof runNoteEditTransaction>>["step"],
): RecordIdApplyReply {
  switch (step.kind) {
    case "surface-fault":
      return {
        kind: "precondition",
        message: withRepair(
          step.fault.repair,
          "check the wiki notes and run note record-id apply again.",
        ),
      };
    case "record-id-refused":
      return {
        kind: "precondition",
        message: `${notePath} [${step.code}]: ${step.message}`,
      };
    case "preflight-refused":
      return {
        kind: "precondition",
        message: refusalLine({
          problem: `record-id-plan-changed: ${step.message}`,
          repair:
            "run note record-id plan again and pass its new --plan-fingerprint.",
        }),
      };
    case "idle":
    case "already-landed":
    case "written":
      return {
        kind: "blocked",
        causeCode: "DOMAIN_NOTE_EDIT_UNAVAILABLE",
        message: refusalLine({
          problem: "Note record-id apply stopped before writing.",
          repair: "check the state folder and run note record-id apply again.",
        }),
      };
    default: {
      const unhandled: never = step;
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
  readonly options: NoteEditApplyOptions;
  readonly signal: AbortSignal;
}): Promise<RecordIdApplyReply> {
  const { replanned } = input;
  if (replanned.planFingerprint !== input.expectedFingerprint) {
    const summary = replanned.entries
      .map((item) => `${item.note} (${item.recordId})`)
      .join(", ");
    return {
      kind: "precondition",
      message: refusalLine({
        problem: `record-id-plan-changed: fresh plan fingerprint ${replanned.planFingerprint} does not match --plan-fingerprint ${input.expectedFingerprint} (fresh entries: ${summary}).`,
        repair:
          "run note record-id plan again and pass its new --plan-fingerprint to note record-id apply.",
      }),
    };
  }
  const target = replanned.preparedEntries[0];
  const prepared: NoteEditReadyPlan = {
    kind: "ready",
    wikiRoot: input.wikiRoot,
    notePath: target.entry.note,
    baseFingerprint: target.entry.baseFingerprint,
    afterFingerprint: target.entry.afterFingerprint,
    baseBytes: target.baseBytes,
    afterBytes: target.afterBytes,
    headerChanges: [],
    sectionChanges: [],
    recordIdGrant: target.grant,
  };
  const ran = await runNoteEditTransaction({
    identity: input.identity,
    stateContext: input.stateContext,
    prepared,
    options: input.options,
    signal: input.signal,
  });
  if (ran.txOutcome.kind !== "ran") {
    return {
      kind: "blocked",
      causeCode: blockedCauseFor(ran.txOutcome.kind),
      message: refusalLine({
        problem: `Note record-id apply refused (${ran.txOutcome.kind}) for ${target.entry.note}.`,
        repair: `inspect state report, then run note record-id plan --wiki <root> --note ${target.entry.note} and note record-id apply --wiki <root> --note ${target.entry.note} --plan-fingerprint <sha256> again.`,
      }),
    };
  }
  if (ran.txOutcome.proof.transactionState === "unchanged") {
    return unchangedStepReply(target.entry.note, ran.step);
  }
  if (
    ran.txOutcome.proof.transactionState !== "completed" ||
    ran.step.kind !== "written"
  ) {
    return {
      kind: "unconfirmed",
      message: refusalLine({
        problem: `Note record-id apply started for ${target.entry.note} and did not confirm.`,
        repair: `run state report to see the note path and operation id, then run note record-id plan --wiki <root> --note ${target.entry.note}: if it reports planned, run note record-id apply --wiki <root> --note ${target.entry.note} --plan-fingerprint <sha256> with the new fingerprint; if it reports complete, the write landed and nothing is left to apply (or restore the note from git).`,
      }),
      transaction: ran.txOutcome.proof,
    };
  }
  return {
    kind: "completed",
    message: `Assigned record_id ${target.entry.recordId} to ${target.entry.note}.`,
    data: jsonData({
      status: "applied",
      planFingerprint: replanned.planFingerprint,
      entries: replanned.entries,
    }),
    transaction: ran.txOutcome.proof,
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
      const noteScopePath = join(input.wikiRoot, replanned.notePath);
      const noopTx = await input.options.state.transaction(
        input.stateContext,
        {
          command: input.identity,
          scope: {
            resources: [{ resource: "note", path: noteScopePath }],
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
        message: "No record ID writes needed; note already holds its ID.",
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
