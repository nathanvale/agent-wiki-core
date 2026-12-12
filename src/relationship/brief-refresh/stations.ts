import { ownerRequiredStation } from "../../shared/unattended/stations.ts";
import { wikiWriteCommandStations } from "../wiki-write-stations.ts";

export function briefRefreshStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.brief.refresh`,
) {
  return [
    ...wikiWriteCommandStations({
      cli,
      identity,
      routeName: "brief refresh",
      completedTrigger:
        "Each record's generated blocks were rebuilt, rescued, left unchanged or refused on their own.",
      preconditionTrigger:
        "The wiki, record ID, mode option, clock, weekly log or item store cannot be used as given.",
      refusedTrigger:
        "A generated block was edited by hand, its edit cannot be kept, or the surface or preflight refused the write.",
      unavailableTrigger:
        "The note surface, item store or state folder is unavailable.",
      unavailableReason: "The note surface or state folder is unavailable.",
      unconfirmedTrigger:
        "The write started and its read-back did not confirm.",
      unconfirmedRepair:
        "Run state report to inspect the unfinished write, then run the same brief refresh command again.",
      unconfirmedReason: "The write started and is not confirmed.",
    }),
    ownerRequiredStation(identity, cli),
  ] as const;
}
