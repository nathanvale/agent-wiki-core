import { commonCauses, station } from "agent-cli-kernel";
import { wikiStateStep } from "../../shared/state-folders.ts";
import { stationWords } from "../../shared/wiki-command.ts";
import { notesCauses } from "../causes.ts";

const causes = { ...commonCauses, ...notesCauses } as const;

export function noteCreateStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.note.create`,
) {
  return [
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
      trigger:
        "The family template was rendered, filled, written to its expected path and read back.",
      repairAction: null,
      guidance: { next: { kind: "done" } },
      independentObservable: `${identity}:created`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      trigger:
        "The wiki, family table, family, variant, title, record ID or target path cannot be used as given.",
      repairAction:
        "Read the message, correct what it names, and run note create again.",
      guidance: {
        next: {
          kind: "instruction",
          text: "Correct what the message names, then run note create again.",
        },
      },
      independentObservable: `${identity}:precondition`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_CREATE_HELD",
      trigger: "Another write to this note is running.",
      repairAction:
        "Wait for the running write to finish, or run state report to inspect it.",
      guidance: wikiStateStep(cli, "Another write to this note is running."),
      independentObservable: `${identity}:held`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_CREATE_UNRESOLVED",
      trigger:
        "An earlier write to this note did not finish and could not be closed.",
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
      causeCode: "DOMAIN_NOTE_CREATE_UNAVAILABLE",
      trigger: "The note surface or state folder is unavailable.",
      repairAction:
        "Inspect the state folder and note surface, then run note create again.",
      guidance: wikiStateStep(
        cli,
        "The note surface or state folder is unavailable.",
      ),
      independentObservable: `${identity}:unavailable`,
    }),
    station(causes, {
      ...stationWords,
      commandIdentity: identity,
      causeCode: "DOMAIN_NOTE_CREATE_UNCONFIRMED",
      trigger: "The note write started and its read-back did not confirm.",
      repairAction:
        "Run state report to see the note path and operation id, then check the target path on disk by hand. That note stays blocked until a qualified close exists or the same note create supersedes it.",
      guidance: wikiStateStep(
        cli,
        "The note write started and is not confirmed.",
      ),
      independentObservable: `${identity}:unconfirmed`,
    }),
  ] as const;
}
