import { commonCauses, station } from "agent-cli-kernel";
import { stateReportIdentity } from "../shared/state-folders.ts";
import { stationWords } from "../shared/wiki-command.ts";
import { ingestionCauses } from "./causes.ts";

const causes = { ...commonCauses, ...ingestionCauses } as const;

export function pushStationsFor<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.ingestion-batch.push`,
) {
  const reportStep = {
    kind: "command",
    command: stateReportIdentity(cli),
    args: [],
  } as const;
  const handoff = (reason: string) =>
    ({ handoff: { owner: "human", reason, inspect: [reportStep] } }) as const;

  return [
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
      trigger: "The batch was checked and its push receipt was read back.",
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${identity}:stored`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger:
        "The wiki, the batch file, the store identity file or the item store cannot be used as given.",
      repairAction:
        "Read the message, correct the file or folder it names, and run the command again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Correct what the message names, then run the command again.",
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_BATCH_REFUSED",
      trigger:
        "The batch broke the version 1 contract, or names a record ID that is not exactly one filed record of an enabled family.",
      repairAction:
        "Fix every finding in the data, by position and kind, and run the command again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Fix every finding in the data, then run the command again.",
        },
      },
      independentObservable: `${identity}:batch-refused`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_EPOCH_STALE",
      trigger:
        "The batch's storeEpoch does not match the item store's current store epoch after an erasure.",
      repairAction:
        "Re-export the batch from the source at the store's current epoch and run the command again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Re-export the batch from the source at the store's current epoch, then run the command again.",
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
        "Run ingestion-batch push --resume-erase <requestId> with the pending request ID.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Run ingestion-batch push --resume-erase <requestId> to finish the pending erasure.",
        },
      },
      independentObservable: `${identity}:erasure-pending`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_ERASURE_REFUSED",
      trigger:
        "The erasure request file is invalid, the item store does not exist, the record has no stored history, or the request ID cannot be used.",
      repairAction:
        "Check the refusal findings and request ID, fix the request, and run the command again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Fix the erasure request or request ID, then run the command again.",
        },
      },
      independentObservable: `${identity}:erasure-refused`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
      trigger:
        "The item store's epoch is below its epoch floor, or the epoch floor file is missing, corrupt, or linked.",
      repairAction:
        "Discard the restored item store copy and re-export from the sources at the current store epoch; if <storeId>.epoch-floor is missing, corrupt, or linked, replace it with a trusted epoch value instead of deleting it.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Discard the restored item store copy and re-export from the sources, or replace an invalid <storeId>.epoch-floor with a trusted epoch value.",
        },
      },
      independentObservable: `${identity}:store-below-floor`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_HELD",
      trigger: "Another push to this item store is running.",
      repairAction:
        "Wait for the running push to finish, or run the state report to inspect it.",
      guidance: handoff("Another push to this item store is running."),
      independentObservable: `${identity}:held`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_UNRESOLVED",
      trigger:
        "An earlier push to this item store never finished and could not be healed.",
      repairAction:
        "Run the state report to inspect the earlier unfinished push that could not be healed.",
      guidance: handoff("An earlier push to this item store never finished."),
      independentObservable: `${identity}:unresolved`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
      trigger: "The state folder cannot take a change.",
      repairAction:
        "Read the message and repair the tool's state folder before retrying.",
      guidance: handoff("The state folder cannot take a change."),
      independentObservable: `${identity}:unavailable`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
      trigger: "The push started and its receipt could not be read back.",
      repairAction:
        "Run the state report to see the unfinished push, then push the same batch again: an identical re-send is harmless and heals the earlier push.",
      guidance: handoff("The push started and is not confirmed."),
      independentObservable: `${identity}:unconfirmed`,
    }),
  ];
}
