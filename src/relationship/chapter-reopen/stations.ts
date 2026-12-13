import { ownerRequiredStation } from "../../shared/unattended/stations.ts";
import { wikiWriteCommandStations } from "../wiki-write-stations.ts";

export function chapterReopenStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.chapter.reopen`,
) {
  return [
    ...wikiWriteCommandStations({
      cli,
      identity,
      routeName: "chapter reopen",
      completedTrigger:
        "The reopen request was opened, proposed, restored, dismissed, or already unchanged.",
      preconditionTrigger:
        "The wiki, record ID, chapter reference, mode option, reason file, chapter state, or item store cannot be used as given.",
      refusedTrigger:
        "The note surface prepare or preflight refused the write.",
      unavailableTrigger:
        "The note surface, item store, or state folder is unavailable.",
      unavailableReason:
        "The note surface, item store, or state folder is unavailable.",
      unconfirmedTrigger:
        "The reopen write started and its read-back did not confirm.",
      unconfirmedRepair:
        "Run state report to inspect the unfinished write, then run the same chapter reopen command again.",
      unconfirmedReason: "The reopen write started and is not confirmed.",
    }),
    ownerRequiredStation(identity, cli),
  ] as const;
}
