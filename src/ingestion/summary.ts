import type {
  NoteSurfaceFactory,
  RecordListEntry,
} from "../note-surface/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { resolveOptionalItemStore } from "../shared/item-store/blocks.ts";
import { waitingAndOrphanedRecordMarks } from "../shared/item-store/record-marks.ts";
import { readItemStoreSummary } from "../shared/item-store/summary.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { wikiInput, wikiReadCommand } from "../shared/wiki-command.ts";
import type { WikiReadAnswer } from "../shared/wiki-command.ts";
import { batchContract } from "./batch/rules.ts";
import type { IngestionOption } from "./option.ts";
import {
  emptyStoreSummaryData,
  storeSummaryLine,
  storeSummaryPlainLines,
} from "./summary/rules.ts";
import type { StoreSummaryData } from "./summary/rules.ts";

type ItemStoreSummaryOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly ingestion: IngestionOption;
  readonly noteSurface: NoteSurfaceFactory;
};

async function listSurfaceRecords(
  noteSurface: NoteSurfaceFactory,
  wikiRoot: string,
  families: readonly string[],
): Promise<
  | { readonly kind: "ok"; readonly entries: readonly RecordListEntry[] }
  | { readonly kind: "refused"; readonly message: string }
> {
  const surface = noteSurface({ wikiRoot, families });
  const entries: RecordListEntry[] = [];
  for await (const entry of surface.list()) {
    if (entry.kind === "refused" && entry.recordId === null) {
      return { kind: "refused", message: surfaceRefusalMessage(entry.fault) };
    }
    entries.push(entry);
  }
  return { kind: "ok", entries };
}

async function runItemStoreSummary(
  cli: string,
  wikiRoot: string,
  options: ItemStoreSummaryOptions,
): Promise<WikiReadAnswer> {
  const resolved = resolveOptionalItemStore(
    cli,
    options.environment,
    wikiRoot,
    true,
  );
  if (resolved.kind !== "store") {
    return {
      kind: "refused",
      message:
        resolved.kind === "refused"
          ? resolved.message
          : "item-store-id.json cannot be used (missing). Repair: create item-store-id.json beside family-table.json.",
    };
  }
  const storeOutcome = readItemStoreSummary(resolved.selection);
  switch (storeOutcome.kind) {
    case "refused":
      return { kind: "refused", message: storeOutcome.message };
    case "no-store": {
      const empty = emptyStoreSummaryData(resolved.selection.storeId);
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
      message: `${tableOutcome.path} cannot be used (${tableOutcome.detail}). Repair: fix family-table.json and run the command again.`,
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
    accepts: batchContract,
    counts: storeOutcome.summary.counts,
    readThrough: storeOutcome.summary.readThrough,
    latestPush: storeOutcome.summary.latestPush,
    waiting: recordState.waiting,
    orphaned: recordState.orphaned,
    coverage: storeOutcome.summary.coverage,
  };
  return { kind: "ok", message: storeSummaryLine(data), data };
}

export function itemStoreSummaryFor<const Cli extends string>(
  cli: Cli,
  options: ItemStoreSummaryOptions,
) {
  const identity: `${Cli}.item-store.summary` = `${cli}.item-store.summary`;
  return wikiReadCommand(
    {
      identity,
      route: ["item-store", "summary"],
      summary:
        "Summarize what the wiki's item store holds without item text or locators.",
      noteSurface: options.noteSurface,
      plain: storeSummaryPlainLines,
    },
    wikiInput,
    (wikiRoot) => runItemStoreSummary(cli, wikiRoot, options),
  );
}
