import { refusalLine } from "../refusal-line.ts";
export type UnattendedMode =
  | { readonly kind: "attended" }
  | {
      readonly kind: "unattended";
      readonly setBy: "option" | "environment";
    };

type UnattendedRun = Extract<UnattendedMode, { readonly kind: "unattended" }>;

export const unattendedEnvironmentVariable = "WIKI_UNATTENDED";

export const unattendedOption = {
  name: "--unattended",
  aliases: [],
  summary:
    "Mark this run as unattended: steps that need the owner are refused and change nothing.",
  required: false,
  repeatable: false,
  value: null,
} as const;

export const ownerRequiredRepair = "Run this with the owner present.";

export function unattendedModeOf(input: {
  readonly option: boolean | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
}): UnattendedMode {
  if (input.option === true) return { kind: "unattended", setBy: "option" };
  const value = Object.hasOwn(input.environment, unattendedEnvironmentVariable)
    ? input.environment[unattendedEnvironmentVariable]
    : undefined;
  return value === undefined || value === ""
    ? { kind: "attended" }
    : { kind: "unattended", setBy: "environment" };
}

function setByText(mode: UnattendedRun): string {
  switch (mode.setBy) {
    case "option":
      return "the --unattended option";
    case "environment":
      return `the ${unattendedEnvironmentVariable} environment variable`;
    default: {
      const unhandled: never = mode.setBy;
      return unhandled;
    }
  }
}

export function ownerRequiredRefusal(
  route: string,
  mode: UnattendedRun,
): string {
  return refusalLine({
    problem: `${route} needs the owner, and ${setByText(mode)} marks this run as unattended.`,
    repair: `${ownerRequiredRepair}`,
  });
}
