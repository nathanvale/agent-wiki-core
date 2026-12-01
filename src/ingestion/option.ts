import type { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity } from "../shared/state-folders.ts";
import { assertIngestionDeclarations } from "./rules.ts";
import type { IngestionDeclarations } from "./rules.ts";

export type IngestionStateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction" | "report" | "history"
>;

export type IngestionOption = IngestionDeclarations & {
  readonly state: IngestionStateHandle;
};

export function assertIngestionOption(
  cli: string,
  ingestion: IngestionOption,
): void {
  assertIngestionDeclarations(ingestion);
  const step = ingestion.state.descriptor.ifNoResult.step;
  if (
    step.kind !== "command" ||
    step.command !== stateReportIdentity(cli) ||
    step.args.length !== 0
  )
    throw new Error(
      "The ingestion option's state add-on must report through the core's state report command with no arguments. Repair: build the state add-on with report: stateReportIdentity(cli).",
    );
}
