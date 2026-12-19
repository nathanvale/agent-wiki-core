import type { commonCauses } from "agent-cli-kernel";
import { refusalLine } from "../../shared/refusal-line.ts";
import {
  jsonData,
  noEffects,
  preconditionUnmet,
  refused,
} from "../../shared/wiki-command.ts";
import type { noteEditDiagnosticsFor } from "./diagnostics.ts";
import type {
  NoteEditApplyOptions,
  NoteEditReadyPlan,
  NoteEditTransactionOutcome,
} from "./transaction.ts";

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

type BlockedBody = {
  readonly message: string;
  readonly data: null;
  readonly effects: typeof noEffects;
};

type ApplyResultSink<Id extends string, R> = ((
  station: ReturnType<typeof preconditionUnmet<Id>>,
  body: ReturnType<typeof refused>,
) => R) &
  ((
    station: {
      readonly commandIdentity: Id;
      readonly causeCode:
        | "DOMAIN_NOTE_EDIT_HELD"
        | "DOMAIN_NOTE_EDIT_UNRESOLVED"
        | "DOMAIN_NOTE_EDIT_UNAVAILABLE";
    },
    body: BlockedBody,
  ) => R) &
  ((
    station: {
      readonly commandIdentity: Id;
      readonly causeCode: "DOMAIN_NOTE_EDIT_UNCONFIRMED";
    },
    body: {
      readonly message: string;
      readonly data: null;
      readonly transaction: TransactionProof;
    },
  ) => R) &
  ((
    station: {
      readonly commandIdentity: Id;
      readonly causeCode: "SUCCESS_COMPLETED";
    },
    body: {
      readonly message: string;
      readonly data: ReturnType<typeof jsonData>;
      readonly transaction: TransactionProof;
    },
  ) => R);

export function mapApplyReply<Id extends string, R>(input: {
  readonly identity: Id;
  readonly reply: ApplyReplyDraft;
  readonly result: ApplyResultSink<Id, R>;
}): R {
  const { identity, reply, result } = input;
  switch (reply.kind) {
    case "precondition":
      return result(preconditionUnmet(identity), refused(reply.message));
    case "blocked":
      return result(
        { commandIdentity: identity, causeCode: reply.causeCode },
        {
          message: reply.message,
          data: null,
          effects: noEffects,
        },
      );
    case "unconfirmed":
      return result(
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
      return result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        },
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
}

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
