import { commonCauses, station } from "agent-cli-kernel";
import { wikiStateStep } from "../../shared/state-folders.ts";
import { ownerRequiredStation } from "../../shared/unattended/stations.ts";
import { stationWords } from "../../shared/wiki-command.ts";
import { notesCauses } from "../causes.ts";

const causes = { ...commonCauses, ...notesCauses } as const;

export function noteEditSharedStations<
  const Cli extends string,
  const Identity extends `${Cli}.note.${string}`,
>(input: {
  readonly cli: Cli;
  readonly identity: Identity;
  readonly unresolvedRepair: string;
  readonly unconfirmedRepair: string;
  readonly unavailableRepair: string;
  readonly unconfirmedTrigger: string;
  readonly unconfirmedGuidance: string;
}) {
  const { cli, identity } = input;
  return [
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
      repairAction: input.unresolvedRepair,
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
      repairAction: input.unavailableRepair,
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
      trigger: input.unconfirmedTrigger,
      repairAction: input.unconfirmedRepair,
      guidance: wikiStateStep(cli, input.unconfirmedGuidance),
      independentObservable: `${identity}:unconfirmed`,
    }),
  ] as const;
}

export function noteEditApplyStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.note.edit.apply`,
) {
  return [
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
      trigger:
        "The planned edit was verified against the note fingerprints, written atomically, and confirmed on read-back, or was already landed.",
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
        "The wiki, target note, edit file, family or archetype table, or expected fingerprints cannot be used as given.",
      repairAction:
        "Read the message, correct what it names or re-run note edit plan --wiki <root> --edit-file <path>, and run note edit apply again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Correct what the message names or re-run note edit plan --wiki <root> --edit-file <path>, then run note edit apply again.",
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    ...noteEditSharedStations({
      cli,
      identity,
      unresolvedRepair:
        "Run state report to see the note path and operation id, then run note edit apply again with the same --edit-file and fingerprints or restore the note from git.",
      unconfirmedRepair:
        "Run state report to see the note path and operation id, then run note edit apply again with the same --edit-file and fingerprints, or restore the note from git, then run state report.",
      unavailableRepair:
        "Inspect the state folder and note surface, then run note edit apply again.",
      unconfirmedTrigger:
        "The note edit write started and its read-back did not confirm.",
      unconfirmedGuidance: "The note edit started and is not confirmed.",
    }),
  ] as const;
}
