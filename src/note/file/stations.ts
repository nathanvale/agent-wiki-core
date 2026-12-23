import { commonCauses, station } from "agent-cli-kernel";
import { wikiStateStep } from "../../shared/state-folders.ts";
import { stationWords, stringOption } from "../../shared/wiki-command.ts";
import { notesCauses } from "../causes.ts";

export const recordOption = stringOption(
  "--record",
  "Relative path of the unfiled note inside the wiki root.",
  true,
  512,
);

export const sourceOption = stringOption(
  "--source",
  "Single-line source note to append under the family's sourceLines heading.",
  false,
  512,
);

const causes = { ...commonCauses, ...notesCauses } as const;

export function noteFileStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.note.file`,
) {
  return [
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
      trigger:
        "The unfiled note's header was filled, written to its expected path, read back, and removed from the unfiled folder.",
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${identity}:filed`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger:
        "The wiki, family table, unfiled note, family, variant, record ID or target path cannot be used as given.",
      repairAction:
        "Read the message, correct what it names, and run note file again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Correct what the message names, then run note file again.",
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_FILE_HELD",
      trigger: "Another write to the unfiled or target note is running.",
      repairAction:
        "Wait for the running write to finish, or run state report to inspect it.",
      guidance: wikiStateStep(cli, "Another write to this note is running."),
      independentObservable: `${identity}:held`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_FILE_UNRESOLVED",
      trigger:
        "An earlier write to the unfiled or target note did not finish and could not be closed.",
      repairAction:
        "Run state report to see the note path and operation id, then check the note on disk by hand. That note stays blocked until a qualified close exists.",
      guidance: wikiStateStep(
        cli,
        "An earlier write to this note did not finish.",
      ),
      independentObservable: `${identity}:unresolved`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_FILE_UNAVAILABLE",
      trigger: "The note surface or state folder is unavailable.",
      repairAction:
        "Inspect the state folder and note surface, then run note file again.",
      guidance: wikiStateStep(
        cli,
        "The note surface or state folder is unavailable.",
      ),
      independentObservable: `${identity}:unavailable`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_FILE_UNCONFIRMED",
      trigger: "The note filing started and its read-back did not confirm.",
      repairAction:
        "Run state report to see the note path and operation id, then check the target and unfiled paths on disk by hand. If the unfiled note is still present, run the same note file command again to finish and supersede it; if the unfiled note is already gone and the target is filed, that note stays blocked until a qualified close exists.",
      guidance: wikiStateStep(
        cli,
        "The note filing started and is not confirmed.",
      ),
      independentObservable: `${identity}:unconfirmed`,
    }),
  ] as const;
}
