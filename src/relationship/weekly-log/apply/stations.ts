import { wikiWriteCommandStations } from "../../wiki-write-stations.ts";

export function weeklyLogApplyStations<const Cli extends string>(
  cli: Cli,
  identity: `${Cli}.weekly-log.apply`,
) {
  return wikiWriteCommandStations({
    cli,
    identity,
    routeName: "weekly-log apply",
    completedTrigger:
      "The draft rows were sealed and appended to the weekly log, or were already present at its end.",
    preconditionTrigger:
      "The wiki, record ID, draft file or item store cannot be used as given.",
    refusedTrigger:
      "The weekly log check, seal check, draft audit, size limit or target check refused the append.",
    unavailableTrigger:
      "The note surface, weekly-log folder or state folder is unavailable.",
    unavailableReason:
      "The note surface, weekly-log folder or state folder is unavailable.",
    unconfirmedTrigger: "The append started and its read-back did not confirm.",
    unconfirmedRepair:
      "Run state report to inspect the unfinished write, then run weekly-log apply again with the same draft (fixing the draft if it now refuses).",
    unconfirmedReason: "The append started and is not confirmed.",
  });
}
