import { commonCauses, station } from "agent-cli-kernel";
import { stateReportIdentity } from "../state-folders.ts";
import { noEffects, stationWords } from "../wiki-command.ts";
import { unattendedCauses } from "./causes.ts";
import {
  type UnattendedMode,
  ownerRequiredRefusal,
  ownerRequiredRepair,
} from "./rules.ts";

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

export type OwnerRequiredAnswer<Identity extends string> = readonly [
  {
    readonly commandIdentity: Identity;
    readonly causeCode: "DOMAIN_OWNER_REQUIRED";
  },
  {
    readonly message: string;
    readonly data: null;
    readonly effects: typeof noEffects;
  },
];

export function ownerRequiredAnswer<const Identity extends string>(input: {
  readonly identity: Identity;
  readonly route: string;
  readonly mode: UnattendedMode;
}): OwnerRequiredAnswer<Identity> | null {
  switch (input.mode.kind) {
    case "attended":
      return null;
    case "unattended":
      return [
        {
          commandIdentity: input.identity,
          causeCode: "DOMAIN_OWNER_REQUIRED",
        },
        {
          message: ownerRequiredRefusal(input.route, input.mode),
          data: null,
          effects: noEffects,
        },
      ];
    default: {
      const unhandled: never = input.mode;
      return unhandled;
    }
  }
}
