import type { DiagnosticsCapability, commonCauses } from "agent-cli-kernel";
import { diagnosticErrorKind } from "../write-diagnostics.ts";

type NoteEditDiagnosticRoute = "note edit plan" | "note edit apply";

type NoteEditRefusalReason =
  | "owner-required"
  | "aborted"
  | "non-file-surface"
  | "wiki-root"
  | "precondition"
  | "transaction-precondition"
  | "stopped-before-write"
  | "held"
  | "unresolved"
  | "unavailable";

const warningRefusalReasons: ReadonlySet<NoteEditRefusalReason> = new Set([
  "held",
  "unresolved",
  "unavailable",
  "stopped-before-write",
]);

function eventPrefixFor(
  route: NoteEditDiagnosticRoute,
): "note.edit.plan" | "note.edit.apply" {
  return route === "note edit plan" ? "note.edit.plan" : "note.edit.apply";
}

export function noteEditDiagnosticsFor(
  diagnostics: DiagnosticsCapability,
  route: NoteEditDiagnosticRoute,
) {
  const prefix = eventPrefixFor(route);
  return {
    completed: (details: {
      readonly causeCode: string;
      readonly status: "ready" | "updated" | "unchanged";
      readonly headerChangeCount: number;
      readonly sectionChangeCount: number;
    }): void => {
      diagnostics.record(
        `${prefix}.completed`,
        {
          command: route,
          outcome: "completed",
          causeCode: details.causeCode,
          status: details.status,
          headerChangeCount: details.headerChangeCount,
          sectionChangeCount: details.sectionChangeCount,
        },
        "info",
      );
    },
    refused: (causeCode: string, reason: NoteEditRefusalReason): void => {
      diagnostics.record(
        `${prefix}.refused`,
        {
          command: route,
          outcome: "refused",
          causeCode,
          reason,
        },
        warningRefusalReasons.has(reason) ? "warning" : "info",
      );
    },
    unconfirmed: (causeCode: string, transactionState: string): void => {
      diagnostics.record(
        `${prefix}.unconfirmed`,
        {
          command: route,
          outcome: "unconfirmed",
          causeCode,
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
          errorKind: diagnosticErrorKind(error),
        },
        "error",
      );
    },
  };
}
