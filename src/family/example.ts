import { command, commonCauses, station } from "agent-cli-kernel";
import type { Family, FamilyExample } from "../family-table/rules.ts";
import {
  noInput,
  preconditionUnmet,
  refused,
  report,
  stationWords,
  succeeded,
} from "../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../shared/wiki-command.ts";
import {
  copiedExampleEntry,
  exampleFingerprint,
  loadCoreExamples,
  selectVariants,
} from "./examples.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const familyExampleInput = {
  ...noInput,
  arguments: [
    {
      name: "name",
      summary: "Name of the shipped example family.",
      required: true,
      value: {
        kind: "string",
        minLength: 1,
        maxLength: 128,
        choices: null,
        pattern: null,
      },
    },
  ],
  options: [
    {
      name: "--variant",
      aliases: [],
      summary:
        "Include only the named variant; repeat to choose several. Defaults to every variant.",
      required: false,
      repeatable: true,
      value: {
        kind: "string",
        minLength: 1,
        maxLength: 128,
        choices: null,
        pattern: null,
      },
    },
  ],
} as const;

function exampleMessage(
  familyName: string,
  variantNames: readonly string[] | undefined,
): string {
  if (variantNames === undefined) {
    return `Example "${familyName}" (no variants).`;
  }
  const label = variantNames.length === 1 ? "variant" : "variants";
  return `Example "${familyName}" with ${label} ${variantNames.join(", ")}.`;
}

export function familyExampleFor<const Cli extends string>(cli: Cli) {
  const identity: `${Cli}.family.example` = `${cli}.family.example`;
  return command({
    identity,
    route: ["family", "example"],
    summary:
      "Print a shipped example family entry with its fingerprint, ready to paste into family-table.json.",
    group: "Families" satisfies WikiHelpGroup,
    input: familyExampleInput,
    capabilities: {},
    stations: [
      station(commonCauses, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses,
        trigger: "The shipped example family entry was printed.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: `${identity}:printed`,
      }),
      station(commonCauses, {
        ...stationWords,
        commandIdentity: identity,
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        trigger:
          "No shipped example has that name, or a requested variant does not exist on that example.",
        repairAction:
          "Choose an example name and variant names from the list in the message, then run the command again.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Choose an example name and variant names from the list in the message, then run the command again.",
          },
        },
        independentObservable: `${identity}:precondition`,
      }),
    ],
    run: (input, context) => {
      const loaded = loadCoreExamples();
      if (!loaded.ok) {
        return context.result(
          preconditionUnmet(identity),
          refused(loaded.message),
        );
      }
      const example = loaded.families.find(
        (entry) => entry.family === input.name,
      );
      if (example === undefined) {
        const validNames = loaded.families.map((entry) => entry.family);
        return context.result(
          preconditionUnmet(identity),
          refused(
            refusalLine({
              problem: `Unknown example "${input.name}". Valid examples: ${validNames.join(", ")}.`,
              repair:
                "pass one of the valid example names and run family example again.",
            }),
          ),
        );
      }
      const selected = selectVariants(example, input["--variant"]);
      if (!selected.ok) {
        return context.result(
          preconditionUnmet(identity),
          refused(selected.message),
        );
      }
      const copied = copiedExampleEntry(example, selected.variants);
      const fingerprint = exampleFingerprint(copied);
      const variantNames = selected.variants?.map((variant) => variant.name);
      const exampleRecord: FamilyExample =
        variantNames === undefined
          ? { name: example.family, fingerprint }
          : { name: example.family, variants: variantNames, fingerprint };
      const entry: Family = { ...copied, example: exampleRecord };
      return context.result(
        succeeded(identity),
        report(exampleMessage(example.family, variantNames), { entry }),
      );
    },
  });
}
