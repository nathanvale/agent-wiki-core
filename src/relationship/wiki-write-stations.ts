import { commonCauses, station } from "agent-cli-kernel";
import { stateReportIdentity } from "../shared/state-folders.ts";
import {
  stationWords,
  wikiStoreRefusalStations,
} from "../shared/wiki-command.ts";
import { relationshipCauses } from "./causes.ts";

const causes = { ...commonCauses, ...relationshipCauses } as const;

export function wikiWriteCommandStations<
  const Cli extends string,
  const Identity extends string,
>(input: {
  readonly cli: Cli;
  readonly identity: Identity;
  readonly routeName: string;
  readonly completedTrigger: string;
  readonly preconditionTrigger: string;
  readonly refusedTrigger: string;
  readonly unavailableTrigger: string;
  readonly unavailableReason: string;
  readonly unconfirmedTrigger: string;
  readonly unconfirmedRepair: string;
  readonly unconfirmedReason: string;
}) {
  const { cli, identity, routeName } = input;
  const handoff = (reason: string) =>
    ({
      handoff: {
        owner: "human",
        reason,
        inspect: [
          {
            kind: "command",
            command: stateReportIdentity(cli),
            args: [],
          },
        ],
      },
    }) as const;
  return [
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
      trigger: input.completedTrigger,
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${identity}:written`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger: input.preconditionTrigger,
      repairAction: `Read the message, correct what it names, and run ${routeName} again.`,
      guidance: {
        next: {
          kind: "instruction",
          text: `Correct what the message names, then run ${routeName} again.`,
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_REFUSED",
      trigger: input.refusedTrigger,
      repairAction: `Fix every finding or fault named in the refusal and run ${routeName} again.`,
      guidance: {
        next: {
          kind: "instruction",
          text: `Fix every finding or fault named in the refusal, then run ${routeName} again.`,
        },
      },
      independentObservable: `${identity}:refused`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      trigger: input.unavailableTrigger,
      repairAction: `Wait if a retry wait was given, inspect the state report, and run ${routeName} again.`,
      guidance: handoff(input.unavailableReason),
      independentObservable: `${identity}:unavailable`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_HELD",
      trigger: "Another write to this wiki is running.",
      repairAction:
        "Wait for the running write to finish, or run state report to inspect it.",
      guidance: handoff("Another write to this wiki is running."),
      independentObservable: `${identity}:held`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_UNRESOLVED",
      trigger:
        "An earlier write to this wiki did not finish and could not be closed.",
      repairAction:
        "Run state report to inspect the unfinished write before retrying.",
      guidance: handoff("An earlier write to this wiki did not finish."),
      independentObservable: `${identity}:unresolved`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_UNCONFIRMED",
      trigger: input.unconfirmedTrigger,
      repairAction: input.unconfirmedRepair,
      guidance: handoff(input.unconfirmedReason),
      independentObservable: `${identity}:unconfirmed`,
    }),
    ...wikiStoreRefusalStations(identity),
  ] as const;
}

export function wikiWriteCauseOf(
  kind: string,
):
  | "DOMAIN_WIKI_WRITE_HELD"
  | "DOMAIN_WIKI_WRITE_UNRESOLVED"
  | "DOMAIN_WIKI_WRITE_UNAVAILABLE" {
  if (kind === "held-lock" || kind === "busy") return "DOMAIN_WIKI_WRITE_HELD";
  if (kind === "unresolved-case") return "DOMAIN_WIKI_WRITE_UNRESOLVED";
  return "DOMAIN_WIKI_WRITE_UNAVAILABLE";
}
