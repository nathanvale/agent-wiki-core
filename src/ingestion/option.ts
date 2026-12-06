import type { stateAddon } from "agent-cli-kernel/addons/state";
import { clockFault } from "../shared/clock/rules.ts";
import { stateReportIdentity } from "../shared/state-folders.ts";
import { assertIngestionDeclarations } from "./rules.ts";
import type { IngestionDeclarations } from "./rules.ts";

type IngestionStateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction" | "report" | "history"
>;

export type IngestionOption = IngestionDeclarations & {
  readonly state: IngestionStateHandle;
  readonly clock?: () => Date;
};

export function assertIngestionOption(
  cli: string,
  ingestion: IngestionOption,
): void {
  assertIngestionDeclarations(ingestion);
  const fault = clockFault(ingestion.clock);
  if (fault !== null) {
    throw new Error(
      `Invalid ingestion option: ${fault}. Repair: pass a function returning a valid Date as ingestion.clock or omit it.`,
    );
  }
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
