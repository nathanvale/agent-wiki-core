import { unattendedModeOf } from "../../shared/unattended/rules.ts";
import {
  type OwnerRequiredAnswer,
  ownerRequiredAnswer,
} from "../../shared/unattended/stations.ts";
import type { ChapterApplyCommandOptions } from "./prepare.ts";

export function chapterApplyOwnerRequired<const Identity extends string>(
  identity: Identity,
  parsed: {
    readonly "--repair"?: boolean | undefined;
    readonly "--unattended"?: boolean | undefined;
  },
  options: Pick<ChapterApplyCommandOptions, "environment">,
): OwnerRequiredAnswer<Identity> | null {
  if (parsed["--repair"] === true) return null;
  return ownerRequiredAnswer({
    identity,
    route: "chapter apply --draft",
    mode: unattendedModeOf({
      option: parsed["--unattended"],
      environment: options.environment,
    }),
  });
}
