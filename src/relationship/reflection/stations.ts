import { commonCauses, station } from "agent-cli-kernel";
import { ingestionCauses } from "../../ingestion/causes/rules.ts";
import { stateReportIdentity } from "../../shared/state-folders.ts";
import { ownerRequiredStation } from "../../shared/unattended/stations.ts";
import { stationWords } from "../../shared/wiki-command.ts";

const causes = { ...commonCauses, ...ingestionCauses } as const;

function captureHandoff<const Cli extends string>(cli: Cli, reason: string) {
  return {
    handoff: {
      owner: "human" as const,
      reason,
      inspect: [
        {
          kind: "command" as const,
          command: stateReportIdentity(cli),
          args: [] as const,
        },
      ],
    },
  } as const;
}

export function reflectionAddStationsFor<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.reflection.add`,
) {
  const handoff = (reason: string) => captureHandoff(cli, reason);

  return [
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
      trigger:
        "The reflection was captured in the item store and its receipt was read back.",
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${identity}:captured`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger:
        "The wiki, record, reflection text file, --refers-to span, clock, or item store cannot be used as given.",
      repairAction:
        "Read the message, fix the input or folder it names, and run reflection add again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Fix what the message names, then run reflection add again.",
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
      trigger:
        "The capture item did not satisfy the item store contract for this wiki.",
      repairAction:
        "Check the wiki's reflection source, reflection kind, and record settings, then run reflection add again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Check the reflection source, kind, and record settings, then run reflection add again.",
        },
      },
      independentObservable: `${identity}:capture-refused`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_EPOCH_STALE",
      trigger:
        "The item store's epoch changed during capture because an erasure completed concurrently.",
      repairAction:
        "Run reflection add again so it reads the item store's current epoch.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Run reflection add again.",
        },
      },
      independentObservable: `${identity}:epoch-stale`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_ERASURE_PENDING",
      trigger: "An earlier erasure on this item store is still pending.",
      repairAction:
        "Run state report and follow its step to finish the pending erasure, then run reflection add again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Run state report and follow its step to finish the pending erasure, then run reflection add again.",
        },
      },
      independentObservable: `${identity}:erasure-pending`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      trigger:
        "The item store's epoch is below its epoch floor, or the epoch floor file is missing, corrupt, or linked.",
      repairAction:
        "Restore a current item store or replace an invalid <storeId>.epoch-floor with a trusted epoch value, then run reflection add again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Restore a current item store or replace an invalid <storeId>.epoch-floor, then run reflection add again.",
        },
      },
      independentObservable: `${identity}:store-below-floor`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_HELD",
      trigger:
        "Another capture or item store write is already running on this wiki.",
      repairAction:
        "Wait for the running write to finish, or run state report to inspect it, then run reflection add again.",
      guidance: handoff(
        "Another capture or item store write is running on this wiki.",
      ),
      independentObservable: `${identity}:held`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_UNRESOLVED",
      trigger:
        "An earlier capture on this wiki never finished and could not be closed automatically.",
      repairAction:
        "Run state report to inspect the earlier unfinished capture, then run reflection add again.",
      guidance: handoff("An earlier capture on this wiki never finished."),
      independentObservable: `${identity}:unresolved`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
      trigger: "The tool's state folder cannot accept a capture.",
      repairAction:
        "Check permissions and layout of the tool's state folder, then run reflection add again.",
      guidance: handoff("The tool's state folder cannot accept a capture."),
      independentObservable: `${identity}:unavailable`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
      trigger:
        "The capture started and its store receipt could not be read back.",
      repairAction:
        "Run state report to inspect the unfinished capture, then run the same reflection add again today (or on a later day check the weekly check-in before capturing again).",
      guidance: handoff("The capture started and is not confirmed."),
      independentObservable: `${identity}:unconfirmed`,
    }),
    ownerRequiredStation(identity, cli),
  ];
}
