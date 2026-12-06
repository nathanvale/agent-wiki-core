import type { NoteSurfaceFactory } from "../note-surface/rules.ts";
import { resolveOptionalItemStore } from "../shared/item-store/blocks.ts";
import { readingStore } from "../shared/item-store/database.ts";
import { readPeopleList } from "../shared/item-store/people-list.ts";
import { planBatchInItemStore } from "../shared/item-store/plan.ts";
import {
  noInput,
  wikiOption,
  wikiReadCommand,
} from "../shared/wiki-command.ts";
import type { WikiReadAnswer } from "../shared/wiki-command.ts";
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
): Promise<WikiReadAnswer> {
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
  const storeCheck = readingStore(resolvedStore.selection, () => null);
  if (storeCheck.kind === "refused") {
    return { kind: "refused", message: storeCheck.message };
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
    case "batch-refused": {
      const data = refusedPushPlan(prepared.findings);
      return { kind: "ok", message: pushPlanLine(data), data };
    }
    case "ready": {
      const planned = planBatchInItemStore(
        prepared.selection,
        prepared.batch,
        peopleListOutcome.rows,
        prepared.nowFiled,
      );
      if (planned.kind === "refused") {
        return { kind: "refused", message: planned.message };
      }
      return {
        kind: "ok",
        message: pushPlanLine(planned.plan),
        data: planned.plan,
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
  return wikiReadCommand(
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
