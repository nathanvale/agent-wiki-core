import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import { resolveRequiredItemStore } from "../shared/item-store/blocks.ts";
import { scheduledSourcesOf } from "../shared/item-store/late-item.ts";
import { readPeopleList } from "../shared/item-store/people-list.ts";
import { planBatchFromSnapshot } from "../shared/item-store/plan.ts";
import { readItemStore } from "../shared/item-store/read.ts";
import { storeReadRefusalAnswer } from "../shared/item-store/store-refusals.ts";
import {
  noInput,
  wikiOption,
  wikiStoreReadCommand,
} from "../shared/wiki-command.ts";
import type { WikiStoreReadAnswer } from "../shared/wiki-command.ts";
import type { IngestionOption } from "./option.ts";
import { ensureRefusalLine, epochStaleRefusalText } from "./plain.ts";
import {
  pushPlanLine,
  pushPlanPlainLines,
  refusedPushPlan,
} from "./plan/rules.ts";
import { batchOption, prepareBatch } from "./prepare.ts";

type IngestionBatchPlanOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly ingestion: IngestionOption;
  readonly calendar: Pick<WikiCalendar, "read">;
  readonly noteSurface: NoteSurfaceFactory;
};

const planInput = { ...noInput, options: [wikiOption, batchOption] } as const;

function suiteSpread(suite: SuiteFolder | undefined): {
  readonly suite?: SuiteFolder;
} {
  return suite === undefined ? {} : { suite };
}

async function runIngestionBatchPlan(
  cli: string,
  wikiRoot: string,
  batchPath: string,
  options: IngestionBatchPlanOptions,
): Promise<WikiStoreReadAnswer> {
  const suiteField = suiteSpread(options.suite);
  const resolvedStore = resolveRequiredItemStore({
    cli,
    environment: options.environment,
    wikiRoot,
    ...suiteField,
  });
  if (resolvedStore.kind === "refused") {
    return { kind: "refused", message: resolvedStore.message };
  }
  const peopleListOutcome = readPeopleList(wikiRoot);
  if (!peopleListOutcome.ok) {
    return { kind: "refused", message: peopleListOutcome.message };
  }
  const scheduledSources = scheduledSourcesOf(options.ingestion.sources);
  const storeSnapshot = readItemStore(resolvedStore.selection, {
    scheduledSources,
  });
  if (storeSnapshot.kind === "refused") {
    return storeReadRefusalAnswer(storeSnapshot);
  }

  const surface = options.noteSurface({
    wikiRoot,
    families: options.ingestion.families,
  });
  const prepared = await prepareBatch({
    cli,
    wikiRoot,
    batchPath,
    ingestion: options.ingestion,
    environment: options.environment,
    ...suiteField,
    surface,
    verifyStore: false,
    refusedSource: null,
  });
  switch (prepared.kind) {
    case "refused":
      return {
        kind: "refused",
        message: ensureRefusalLine(
          prepared.message,
          "correct the file or folder named above and run the command again.",
        ),
      };
    case "epoch-stale":
      return {
        kind: "refused",
        message: epochStaleRefusalText(prepared.storeEpoch),
      };
    case "owner-required":
      return { kind: "refused", message: prepared.message };
    case "batch-refused": {
      const data = refusedPushPlan(prepared.findings);
      return { kind: "ok", message: pushPlanLine(data), data };
    }
    case "ready": {
      const needsClock =
        storeSnapshot.kind === "ok" &&
        scheduledSources.has(prepared.batch.source);
      let arrivedMilliseconds = 0;
      if (needsClock) {
        const clockOutcome = options.calendar.read();
        if (!clockOutcome.ok) {
          return { kind: "refused", message: clockOutcome.message };
        }
        arrivedMilliseconds = clockOutcome.instant.getTime();
      }
      const plan = planBatchFromSnapshot({
        snapshot: storeSnapshot.kind === "ok" ? storeSnapshot.value : null,
        batch: prepared.batch,
        peopleListRows: peopleListOutcome.rows,
        nowFiled: prepared.nowFiled,
        arrivedMilliseconds,
        scheduledSources,
        ...(storeSnapshot.kind === "missing"
          ? { missingStoreEpoch: storeSnapshot.storeEpoch }
          : {}),
      });
      return {
        kind: "ok",
        message: pushPlanLine(plan),
        data: plan,
      };
    }
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

export function ingestionBatchPlanFor<const Cli extends string>(
  cli: Cli,
  options: IngestionBatchPlanOptions,
) {
  const identity: `${Cli}.ingestion-batch.plan` = `${cli}.ingestion-batch.plan`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["ingestion-batch", "plan"],
      summary:
        "Inspect what pushing one version 1 ingestion batch would do without changing the item store.",
      group: "Ingestion",
      noteSurface: options.noteSurface,
      plain: pushPlanPlainLines,
    },
    planInput,
    (wikiRoot, parsed) =>
      runIngestionBatchPlan(cli, wikiRoot, parsed["--batch"], options),
  );
}
