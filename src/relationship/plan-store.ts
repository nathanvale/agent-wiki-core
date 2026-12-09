import { initialStoreEpoch } from "../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../ingestion/batch/rules.ts";
import type { RecordId } from "../note-surface/rules.ts";
import { resolveRequiredItemStore } from "../shared/item-store/blocks.ts";
import { resolveItemSubjects } from "../shared/item-store/item-subject.ts";
import type { PeopleListRow } from "../shared/item-store/people-list.ts";
import {
  type ItemStoreContents,
  readItemStore,
} from "../shared/item-store/read.ts";
import {
  locatorEligibleStateOf,
  recordLocatorStatesOf,
} from "../shared/item-store/retractions.ts";
import type { StoreRefusalInfo } from "../shared/item-store/store-refusals.ts";

export type LoadedPlanStore = {
  readonly storeId: string;
  readonly storePath: string;
  readonly storeEpoch: StoreEpoch;
  readonly items: ItemStoreContents["items"];
  readonly coverage: ItemStoreContents["coverage"];
  readonly readThrough: number;
};

export type ResolvedStoredItem = ItemStoreContents["items"][number] & {
  readonly record: string;
};

type StoreReadOutcome =
  | ({ readonly ok: true } & LoadedPlanStore)
  | {
      readonly ok: false;
      readonly message: string;
      readonly storeRefusal?: StoreRefusalInfo;
    };

export function readItemStoreForPlan(input: {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly wikiRoot: string;
  readonly scheduledSources: ReadonlySet<string>;
  readonly readOnly?: boolean;
}): StoreReadOutcome {
  const resolved = resolveRequiredItemStore({
    cli: input.cli,
    environment: input.environment,
    wikiRoot: input.wikiRoot,
  });
  if (resolved.kind === "refused") {
    return { ok: false, message: resolved.message };
  }
  const stored = readItemStore(resolved.selection, {
    scheduledSources: input.scheduledSources,
    ...(input.readOnly === undefined ? {} : { readOnly: input.readOnly }),
  });
  if (stored.kind === "refused") {
    return { ok: false, message: stored.message, storeRefusal: stored };
  }
  const value = stored.kind === "ok" ? stored.value : null;
  return {
    ok: true,
    storeId: resolved.selection.storeId,
    storePath: resolved.selection.path,
    storeEpoch: value?.storeEpoch ?? initialStoreEpoch,
    items: value?.items ?? [],
    coverage: value?.coverage ?? [],
    readThrough: value?.readThrough ?? 0,
  };
}

export function resolveItemsAndHeldLocators(
  items: ItemStoreContents["items"],
  peopleListRows: readonly PeopleListRow[],
  recordId: RecordId,
): {
  readonly eligibleItems: readonly ResolvedStoredItem[];
  readonly heldSourceLocators: ReadonlySet<string>;
} {
  const resolvedItems: ResolvedStoredItem[] = [];
  for (const { item, resolution } of resolveItemSubjects(
    items,
    peopleListRows,
  )) {
    if (resolution.kind === "named" || resolution.kind === "linked") {
      resolvedItems.push({ ...item, record: resolution.record });
    }
  }
  const locatorStates = recordLocatorStatesOf(resolvedItems, recordId);
  const heldSourceLocators = new Set<string>();
  for (const locator of locatorStates.keys()) {
    if (locatorEligibleStateOf(locatorStates, locator) === "eligible") {
      heldSourceLocators.add(locator);
    }
  }
  return {
    eligibleItems: resolvedItems.filter(
      (item) => item.eligibility === "eligible",
    ),
    heldSourceLocators,
  };
}
