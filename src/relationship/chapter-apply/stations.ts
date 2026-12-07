import { commonCauses, station } from "agent-cli-kernel";
import { stateReportIdentity } from "../../shared/state-folders.ts";
import {
  stationWords,
  wikiStoreRefusalStations,
} from "../../shared/wiki-command.ts";
import { relationshipCauses } from "../causes.ts";

const causes = { ...commonCauses, ...relationshipCauses } as const;

export function chapterApplyStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.chapter.apply`,
) {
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
      trigger:
        "The draft was written, approved chapters were repaired, or the section was already unchanged.",
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${identity}:written`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger:
        "The wiki, record ID, mode option, draft file or item store cannot be used as given.",
      repairAction:
        "Read the message, correct what it names, and run chapter apply again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Correct what the message names, then run chapter apply again.",
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_REFUSED",
      trigger:
        "The seal check, draft audit, surface prepare or preflight refused the write.",
      repairAction:
        "Fix every finding or fault named in the refusal and run chapter apply again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Fix every finding or fault named in the refusal, then run chapter apply again.",
        },
      },
      independentObservable: `${identity}:refused`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      trigger: "The note surface, item store or state folder is unavailable.",
      repairAction:
        "Wait if a retry wait was given, inspect the state report, and run chapter apply again.",
      guidance: handoff("The note surface or state folder is unavailable."),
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
      trigger: "The write started and its read-back did not confirm.",
      repairAction:
        "Run state report to inspect the unfinished write, then run chapter apply again with the same draft, or run chapter apply --repair again with the same wiki and record.",
      guidance: handoff("The write started and is not confirmed."),
      independentObservable: `${identity}:unconfirmed`,
    }),
    ...wikiStoreRefusalStations(identity),
  ] as const;
}
