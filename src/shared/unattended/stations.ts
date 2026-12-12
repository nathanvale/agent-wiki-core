import { commonCauses, station } from "agent-cli-kernel";
import { stateReportIdentity } from "../state-folders.ts";
import { stationWords } from "../wiki-command.ts";
import { unattendedCauses } from "./causes.ts";
import { ownerRequiredRepair } from "./rules.ts";

const causes = { ...commonCauses, ...unattendedCauses } as const;

export function ownerRequiredStation<
  const Cli extends string,
  const Identity extends string,
>(identity: Identity, cli: Cli) {
  const reason = "This step needs the owner, and the run is unattended.";
  return station(causes, {
    ...stationWords,
    commandIdentity: identity,
    causeCode: "DOMAIN_OWNER_REQUIRED",
    trigger:
      "The run is unattended (the --unattended option or the WIKI_UNATTENDED environment variable) and this step needs the owner.",
    repairAction: ownerRequiredRepair,
    guidance: {
      handoff: {
        owner: "human",
        reason,
        inspect: [
          { kind: "command", command: stateReportIdentity(cli), args: [] },
        ],
      },
    },
    independentObservable: `${identity}:owner-required`,
  });
}
