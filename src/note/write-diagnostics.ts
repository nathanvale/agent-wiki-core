import type { DiagnosticsCapability, commonCauses } from "agent-cli-kernel";
import type { RecordId } from "../note-surface/rules.ts";

type NoteWriteRefusalReason =
  | "non-file-surface"
  | "wiki-root"
  | "precondition"
  | "transaction-precondition"
  | "stopped-before-write"
  | "held"
  | "unresolved"
  | "unavailable";

type NoteWriteDiagnosticRoute = "note create" | "note file";

type NoteWriteDiagnosticPlan = {
  readonly family: string;
  readonly variant?: string;
  readonly recordId?: RecordId;
};

function eventPrefixFor(
  route: NoteWriteDiagnosticRoute,
): "note.create" | "note.file" {
  return route === "note create" ? "note.create" : "note.file";
}

export function noteWriteDiagnosticsFor(
  diagnostics: DiagnosticsCapability,
  route: NoteWriteDiagnosticRoute,
) {
  const prefix = eventPrefixFor(route);
  return {
    completed: (plan: NoteWriteDiagnosticPlan): void => {
      diagnostics.record(
        `${prefix}.completed`,
        {
          command: route,
          outcome: "completed",
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
          family: plan.family,
          ...(plan.variant === undefined ? {} : { variant: plan.variant }),
          hasRecordId: plan.recordId !== undefined,
        },
        "info",
      );
    },
    refused: (causeCode: string, reason: NoteWriteRefusalReason): void => {
      const level =
        reason === "held" ||
        reason === "unresolved" ||
        reason === "unavailable" ||
        reason === "stopped-before-write"
          ? "warning"
          : "info";
      diagnostics.record(
        `${prefix}.refused`,
        {
          command: route,
          outcome: "refused",
          causeCode,
          reason,
        },
        level,
      );
    },
    unconfirmed: (
      causeCode: string,
      plan: NoteWriteDiagnosticPlan,
      transactionState: string,
    ): void => {
      diagnostics.record(
        `${prefix}.unconfirmed`,
        {
          command: route,
          outcome: "unconfirmed",
          causeCode,
          family: plan.family,
          ...(plan.variant === undefined ? {} : { variant: plan.variant }),
          hasRecordId: plan.recordId !== undefined,
          transactionState,
        },
        "error",
      );
    },
    failed: (error: unknown): void => {
      diagnostics.record(
        `${prefix}.failed`,
        {
          command: route,
          outcome: "failed",
          causeCode:
            "INTERNAL_RESULT_UNKNOWN" satisfies keyof typeof commonCauses,
          errorKind: error instanceof Error ? error.name : typeof error,
        },
        "error",
      );
    },
  };
}
