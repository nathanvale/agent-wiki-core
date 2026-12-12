import { unattendedModeOf } from "../../shared/unattended/rules.ts";
import {
  type OwnerRequiredAnswer,
  ownerRequiredAnswer,
} from "../../shared/unattended/stations.ts";

export function reflectionAddOwnerRequired<const Identity extends string>(
  identity: Identity,
  parsed: { readonly "--unattended"?: boolean | undefined },
  options: {
    readonly environment: Readonly<Record<string, string | undefined>>;
  },
): OwnerRequiredAnswer<Identity> | null {
  return ownerRequiredAnswer({
    identity,
    route: "reflection add",
    mode: unattendedModeOf({
      option: parsed["--unattended"],
      environment: options.environment,
    }),
  });
}
