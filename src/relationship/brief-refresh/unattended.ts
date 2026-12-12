import { unattendedModeOf } from "../../shared/unattended/rules.ts";
import {
  type OwnerRequiredAnswer,
  ownerRequiredAnswer,
} from "../../shared/unattended/stations.ts";
import type { BriefRefreshCommandOptions } from "./prepare.ts";

export function briefRefreshOwnerRequired<const Identity extends string>(
  identity: Identity,
  parsed: {
    readonly "--rescue"?: boolean | undefined;
    readonly "--unattended"?: boolean | undefined;
  },
  options: Pick<BriefRefreshCommandOptions, "environment">,
): OwnerRequiredAnswer<Identity> | null {
  if (parsed["--rescue"] !== true) return null;
  return ownerRequiredAnswer({
    identity,
    route: "brief refresh --rescue",
    mode: unattendedModeOf({
      option: parsed["--unattended"],
      environment: options.environment,
    }),
  });
}
