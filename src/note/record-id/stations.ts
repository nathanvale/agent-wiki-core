import { commonCauses, station } from "agent-cli-kernel";
import { stationWords } from "../../shared/wiki-command.ts";
import { notesCauses } from "../causes.ts";
import { noteEditSharedStations } from "../edit/stations.ts";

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
        "The planned initial record ID writes were verified against the plan fingerprint, re-checked inside the transaction, written atomically, and confirmed on read-back, or every target note already held its record ID.",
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
    ...noteEditSharedStations({
      cli,
      identity,
      unresolvedRepair:
        "Run state report to see the note path and operation id, then run note record-id plan --wiki <root> [--note <path>] and note record-id apply --wiki <root> [--note <path>] --plan-fingerprint <sha256> again or restore the note from git.",
      unconfirmedRepair:
        "Run state report to see the note path and operation id, then run note record-id plan --wiki <root> [--note <path>]: if it reports planned, run note record-id apply --wiki <root> [--note <path>] --plan-fingerprint <sha256> with the new fingerprint; if it reports complete, the write landed and nothing is left to apply (or restore the note from git).",
      unavailableRepair:
        "Inspect the state folder and note surface, then run note record-id apply again.",
      unconfirmedTrigger:
        "The initial record ID write started and its read-back did not confirm.",
      unconfirmedGuidance:
        "The initial record ID write started and is not confirmed.",
    }),
  ] as const;
}
