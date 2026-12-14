import { command, commonCauses, station } from "agent-cli-kernel";
import {
  noInput,
  report,
  stationWords,
  succeeded,
} from "../../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../../shared/wiki-command.ts";
import { noteEditJsonSchemaFile, noteEditSchemaId } from "./parse/rules.ts";

type NoteEditExampleHeaderWrite = {
  readonly name: string;
  readonly value: string | number | boolean | readonly string[] | null;
};

type NoteEditExampleSectionLineEdit =
  | {
      readonly kind: "append";
      readonly section: string;
      readonly line: string;
      readonly createIfMissing?: boolean;
    }
  | {
      readonly kind: "replace";
      readonly section: string;
      readonly matchLine: string;
      readonly nextLine: string;
    }
  | {
      readonly kind: "remove";
      readonly section: string;
      readonly matchLine: string;
    };

type NoteEditExample = {
  readonly headerWrites: readonly NoteEditExampleHeaderWrite[];
  readonly sectionLineEdits: readonly NoteEditExampleSectionLineEdit[];
};

export const noteEditExample = Object.freeze({
  headerWrites: Object.freeze([
    Object.freeze({ name: "status", value: "active" }),
    Object.freeze({ name: "serves", value: "Operations" }),
  ]),
  sectionLineEdits: Object.freeze([
    Object.freeze({
      kind: "append" as const,
      section: "Overview",
      line: "- Order cedar siding panels.",
    }),
    Object.freeze({
      kind: "append" as const,
      section: "Notes",
      line: "- Timber delivery confirmed for Friday.",
      createIfMissing: false,
    }),
    Object.freeze({
      kind: "replace" as const,
      section: "Overview",
      matchLine: "- Timber delivery tentative.",
      nextLine: "- Timber delivery booked for Friday.",
    }),
    Object.freeze({
      kind: "remove" as const,
      section: "Overview",
      matchLine: "- Check spare latch inventory.",
    }),
  ]),
}) satisfies NoteEditExample;

export function noteEditExampleFor<const Cli extends string>(cli: Cli) {
  const identity: `${Cli}.note.edit.example` = `${cli}.note.edit.example`;
  return command({
    identity,
    route: ["note", "edit", "example"],
    summary:
      "Print a valid --edit-file JSON example for note edit plan and apply.",
    group: "Notes" satisfies WikiHelpGroup,
    input: noInput,
    capabilities: {},
    stations: [
      station(commonCauses, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses,
        trigger: "The note edit example was printed.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: `${identity}:printed`,
      }),
    ],
    run: (_input, context) =>
      context.result(
        succeeded(identity),
        report("Example --edit-file document for note edit plan and apply.", {
          schemaId: noteEditSchemaId,
          schemaFile: noteEditJsonSchemaFile,
          example: noteEditExample,
        }),
      ),
  });
}
