import type { DiagnosticsCapability, commonCauses } from "agent-cli-kernel";

const commandRoute = "weekly-log apply";
const eventPrefix = "weekly-log.apply";

export function weeklyLogApplyDiagnosticsFor(
  diagnostics: DiagnosticsCapability,
) {
  return {
    completed: (input: {
      readonly file: string;
      readonly rowCount: number;
    }): void => {
      diagnostics.record(
        `${eventPrefix}.completed`,
        {
          command: commandRoute,
          outcome: "completed",
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
          status: "written",
          file: input.file,
          rowCount: input.rowCount,
        },
        "info",
      );
    },
    unchanged: (input: {
      readonly file: string;
      readonly rowCount: number;
    }): void => {
      diagnostics.record(
        `${eventPrefix}.unchanged`,
        {
          command: commandRoute,
          outcome: "completed",
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
          status: "unchanged",
          file: input.file,
          rowCount: input.rowCount,
        },
        "info",
      );
    },
    refused: (input: {
      readonly causeCode: string;
      readonly reason: string;
      readonly findingCount?: number;
      readonly file?: string;
    }): void => {
      const level =
        input.causeCode === "DOMAIN_WIKI_WRITE_HELD" ||
        input.causeCode === "DOMAIN_WIKI_WRITE_UNRESOLVED" ||
        input.causeCode === "DOMAIN_WIKI_WRITE_UNAVAILABLE"
          ? "warning"
          : "info";
      diagnostics.record(
        `${eventPrefix}.refused`,
        {
          command: commandRoute,
          outcome: "refused",
          causeCode: input.causeCode,
          reason: input.reason,
          ...(input.findingCount === undefined
            ? {}
            : { findingCount: input.findingCount }),
          ...(input.file === undefined ? {} : { file: input.file }),
        },
        level,
      );
    },
    unconfirmed: (input: {
      readonly file: string;
      readonly rowCount: number;
      readonly transactionState: string;
      readonly reason: string;
    }): void => {
      diagnostics.record(
        `${eventPrefix}.unconfirmed`,
        {
          command: commandRoute,
          outcome: "unconfirmed",
          causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
          file: input.file,
          rowCount: input.rowCount,
          transactionState: input.transactionState,
          reason: input.reason,
        },
        "error",
      );
    },
  };
}
