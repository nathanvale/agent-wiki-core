import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import { resolveRequiredItemStore } from "../shared/item-store/blocks.ts";
import {
  resolveItemSubjects,
  unlinkedPartyKeys,
} from "../shared/item-store/item-subject.ts";
import { readPeopleList } from "../shared/item-store/people-list.ts";
import type { PeopleListRow } from "../shared/item-store/people-list.ts";
import { waitingAndOrphanedRecordMarks } from "../shared/item-store/record-marks.ts";
import { storeReadRefusalAnswer } from "../shared/item-store/store-refusals.ts";
import { readItemStoreSummary } from "../shared/item-store/summary.ts";
import { listSurfaceRecords } from "../shared/note-surface.ts";
import { wikiInput, wikiStoreReadCommand } from "../shared/wiki-command.ts";
import type { WikiStoreReadAnswer } from "../shared/wiki-command.ts";
import { batchContract } from "./batch/rules.ts";
import type { IngestionOption } from "./option.ts";
import {
  emptyStoreSummaryData,
  storeSummaryLine,
  storeSummaryPlainLines,
} from "./summary/rules.ts";
import type {
  StoreSummaryData,
  StoreSummaryPartiesBySource,
} from "./summary/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

type ItemStoreSummaryOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly ingestion: IngestionOption;
  readonly noteSurface: NoteSurfaceFactory;
};

function summarizePartiesBySource(
  summary: Extract<
    ReturnType<typeof readItemStoreSummary>,
    { readonly kind: "summary" }
  >["summary"],
  peopleListRows: readonly PeopleListRow[],
): readonly StoreSummaryPartiesBySource[] {
  const unlinkedItemsBySource = new Map<string, number>();
  for (const resolved of resolveItemSubjects(
    summary.partyKeyItems,
    peopleListRows,
  )) {
    if (resolved.resolution.kind !== "unlinked") continue;
    unlinkedItemsBySource.set(
      resolved.item.source,
      (unlinkedItemsBySource.get(resolved.item.source) ?? 0) + 1,
    );
  }
  return summary.partyKeysBySource.map((entry) => ({
    source: entry.source,
    partyKeys: entry.partyKeys.length,
    unlinkedPartyKeys: unlinkedPartyKeys(entry.partyKeys, peopleListRows)
      .length,
    unlinkedItems: unlinkedItemsBySource.get(entry.source) ?? 0,
  }));
}

async function runItemStoreSummary(
  cli: string,
  wikiRoot: string,
  options: ItemStoreSummaryOptions,
): Promise<WikiStoreReadAnswer> {
  const resolved = resolveRequiredItemStore({
    cli,
    environment: options.environment,
    wikiRoot,
    ...(options.suite === undefined ? {} : { suite: options.suite }),
  });
  if (resolved.kind === "refused") {
    return { kind: "refused", message: resolved.message };
  }
  const peopleListOutcome = readPeopleList(wikiRoot);
  if (!peopleListOutcome.ok) {
    return { kind: "refused", message: peopleListOutcome.message };
  }
  const storeOutcome = readItemStoreSummary(resolved.selection, {
    ...(options.ingestion.ownWordsSource === undefined
      ? {}
      : { ownWordsSource: options.ingestion.ownWordsSource }),
  });
  switch (storeOutcome.kind) {
    case "refused":
      return storeReadRefusalAnswer(storeOutcome);
    case "no-store": {
      const empty = emptyStoreSummaryData(
        resolved.selection.storeId,
        storeOutcome.storeEpoch,
      );
      return { kind: "ok", message: storeSummaryLine(empty), data: empty };
    }
    case "summary":
      break;
    default: {
      const unhandled: never = storeOutcome;
      return unhandled;
    }
  }
  const tableOutcome = readFamilyTable(wikiRoot);
  if (!tableOutcome.ok) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: `${tableOutcome.path} cannot be used (${tableOutcome.detail}).`,
        repair: "fix family-table.json and run the command again.",
      }),
    };
  }
  const listedOutcome = await listSurfaceRecords(
    options.noteSurface,
    wikiRoot,
    options.ingestion.families,
  );
  if (listedOutcome.kind === "refused") {
    return listedOutcome;
  }
  const recordState = waitingAndOrphanedRecordMarks(
    listedOutcome.entries,
    tableOutcome.table,
    options.ingestion.families,
    storeOutcome.summary.recordMarks,
  );
  const data: StoreSummaryData = {
    storeId: resolved.selection.storeId,
    storeExists: true,
    formatVersion: storeOutcome.summary.formatVersion,
    storeEpoch: storeOutcome.summary.storeEpoch,
    accepts: batchContract,
    counts: storeOutcome.summary.counts,
    nonOwnWordsTextRows: storeOutcome.summary.nonOwnWordsTextRows,
    readThrough: storeOutcome.summary.readThrough,
    latestPush: storeOutcome.summary.latestPush,
    waiting: recordState.waiting,
    orphaned: recordState.orphaned,
    coverage: storeOutcome.summary.coverage,
    parties: summarizePartiesBySource(
      storeOutcome.summary,
      peopleListOutcome.rows,
    ),
  };
  return { kind: "ok", message: storeSummaryLine(data), data };
}

export function itemStoreSummaryFor<const Cli extends string>(
  cli: Cli,
  options: ItemStoreSummaryOptions,
) {
  const identity: `${Cli}.item-store.summary` = `${cli}.item-store.summary`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["item-store", "summary"],
      summary:
        "Summarize what the wiki's item store holds without item text or locators.",
      group: "Ingestion",
      noteSurface: options.noteSurface,
      plain: storeSummaryPlainLines,
    },
    wikiInput,
    (wikiRoot) => runItemStoreSummary(cli, wikiRoot, options),
  );
}
