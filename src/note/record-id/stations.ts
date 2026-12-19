import { commonCauses, station } from "agent-cli-kernel";
import { wikiStateStep } from "../../shared/state-folders.ts";
import { ownerRequiredStation } from "../../shared/unattended/stations.ts";
import { stationWords } from "../../shared/wiki-command.ts";
import { notesCauses } from "../causes.ts";

const causes = { ...commonCauses, ...notesCauses } as const;

export function noteRecordIdApplyStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.note.record-id.apply`,
) {
  return [
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
      trigger:
        "The planned initial record ID write was verified against the plan fingerprint, re-checked inside the transaction, written atomically, and confirmed on read-back, or the note already held its record ID.",
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${identity}:applied`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger:
        "The wiki, target note, plan fingerprint, holder listing, or re-planned entries cannot be applied as given.",
      repairAction:
        "Read the message, correct what it names or run note record-id plan again, and retry note record-id apply with the new plan fingerprint.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Correct what the message names or run note record-id plan again, then retry note record-id apply.",
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    ownerRequiredStation(identity, cli),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_EDIT_HELD",
      trigger: "Another write to this note is running.",
      repairAction:
        "Wait for the running write to finish, or run state report to inspect it.",
      guidance: wikiStateStep(cli, "Another write to this note is running."),
      independentObservable: `${identity}:held`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_EDIT_UNRESOLVED",
      trigger:
        "An earlier write to this note did not finish and could not be closed.",
      repairAction:
        "Run state report to see the note path and operation id, then run note record-id plan --wiki <root> and note record-id apply --wiki <root> --plan-fingerprint <sha256> again or restore the note from git.",
      guidance: wikiStateStep(
        cli,
        "An earlier write to this note did not finish.",
      ),
      independentObservable: `${identity}:unresolved`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_EDIT_UNAVAILABLE",
      trigger: "The note surface or state folder is unavailable.",
      repairAction:
        "Inspect the state folder and note surface, then run note record-id apply again.",
      guidance: wikiStateStep(
        cli,
        "The note surface or state folder is unavailable.",
      ),
      independentObservable: `${identity}:unavailable`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_EDIT_UNCONFIRMED",
      trigger:
        "The initial record ID write started and its read-back did not confirm.",
      repairAction:
        "Run state report to see the note path and operation id, then run note record-id plan --wiki <root> and note record-id apply --wiki <root> --plan-fingerprint <sha256> again or restore the note from git.",
      guidance: wikiStateStep(
        cli,
        "The initial record ID write started and is not confirmed.",
      ),
      independentObservable: `${identity}:unconfirmed`,
    }),
  ] as const;
}
