import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import { resolveOptionalItemStore } from "../shared/item-store/blocks.ts";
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
import { ensureRefusalLine } from "./plain.ts";
import {
  pushPlanLine,
  pushPlanPlainLines,
  refusedPushPlan,
} from "./plan/rules.ts";
import { batchOption, prepareBatch } from "./prepare.ts";

type IngestionBatchPlanOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly ingestion: IngestionOption;
  readonly noteSurface: NoteSurfaceFactory;
};

const planInput = { ...noInput, options: [wikiOption, batchOption] } as const;

async function runIngestionBatchPlan(
  cli: string,
  wikiRoot: string,
  batchPath: string,
  options: IngestionBatchPlanOptions,
): Promise<WikiStoreReadAnswer> {
  const resolvedStore = resolveOptionalItemStore(
    cli,
    options.environment,
    wikiRoot,
    true,
  );
  if (resolvedStore.kind !== "store") {
    return {
      kind: "refused",
      message:
        resolvedStore.kind === "refused"
          ? resolvedStore.message
          : "item-store-id.json cannot be used (missing). Repair: create item-store-id.json beside family-table.json.",
    };
  }
  const peopleListOutcome = readPeopleList(wikiRoot);
  if (!peopleListOutcome.ok) {
    return { kind: "refused", message: peopleListOutcome.message };
  }
  const storeSnapshot = readItemStore(resolvedStore.selection);
  if (storeSnapshot.kind === "refused") {
    return storeReadRefusalAnswer(storeSnapshot);
  }
  if (storeSnapshot.kind === "epoch-stale") {
    return {
      kind: "refused",
      message: `The item store epoch is ${String(storeSnapshot.storeEpoch)}.`,
    };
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
    surface,
    verifyStore: false,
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
        message: `The item store epoch is ${String(prepared.storeEpoch)}.`,
      };
    case "batch-refused": {
      const data = refusedPushPlan(prepared.findings);
      return { kind: "ok", message: pushPlanLine(data), data };
    }
    case "ready": {
      const plan = planBatchFromSnapshot(
        storeSnapshot.kind === "ok" ? storeSnapshot.value : null,
        prepared.batch,
        peopleListOutcome.rows,
        prepared.nowFiled,
        storeSnapshot.kind === "missing" ? storeSnapshot.storeEpoch : undefined,
      );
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
      noteSurface: options.noteSurface,
      plain: pushPlanPlainLines,
    },
    planInput,
    (wikiRoot, parsed) =>
      runIngestionBatchPlan(cli, wikiRoot, parsed["--batch"], options),
  );
}
