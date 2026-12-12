import { ownerRequiredStation } from "../../shared/unattended/stations.ts";
import { wikiWriteCommandStations } from "../wiki-write-stations.ts";

export function chapterApplyStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.chapter.apply`,
) {
  return [
    ...wikiWriteCommandStations({
      cli,
      identity,
      routeName: "chapter apply",
      completedTrigger:
        "The draft was written, approved chapters were repaired, or the section was already unchanged.",
      preconditionTrigger:
        "The wiki, record ID, mode option, draft file or item store cannot be used as given.",
      refusedTrigger:
        "The seal check, draft audit, surface prepare or preflight refused the write.",
      unavailableTrigger:
        "The note surface, item store or state folder is unavailable.",
      unavailableReason: "The note surface or state folder is unavailable.",
      unconfirmedTrigger:
        "The write started and its read-back did not confirm.",
      unconfirmedRepair:
        "Run state report to inspect the unfinished write, then run chapter apply again with the same draft, or run chapter apply --repair again with the same wiki and record.",
      unconfirmedReason: "The write started and is not confirmed.",
    }),
    ownerRequiredStation(identity, cli),
  ] as const;
}
