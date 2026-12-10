import type { commonCauses } from "agent-cli-kernel";
import { ingestionLimits } from "../../ingestion/rules.ts";
import type { RecordId, SectionAccess } from "../../note-surface/rules.ts";
import {
  type ItemStoreSelection,
  selectItemStore,
} from "../../shared/item-store/identity.ts";
import { scheduledSourcesOf } from "../../shared/item-store/late-item.ts";
import { localDayOf } from "../../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import { wikiStateFolders } from "../../shared/state-folders.ts";
import type { PlanWeeklyLog } from "../../shared/weekly-log.ts";
import { surfaceFaultOutcome } from "../chapter-apply/settle.ts";
import {
  type RelationshipPlanContext,
  relationshipPlanContextFor,
  resolveRecordForPlan,
} from "../plan-prepare.ts";
import {
  type PlanInputs,
  type PlanInputsRefusal,
  readPlanInputs,
  readWeeklyLogForContext,
} from "../plan-prepare/inputs.ts";
import type { FiledRecords } from "../plan-store.ts";
import {
  type BriefRefreshCommandOptions,
  type CaptureSettings,
  type RecordRefreshPlan,
  type RefusalCause,
  planRecordRefresh,
} from "./prepare.ts";
import type { BriefRefreshMode } from "./rules.ts";

type TodayEntry = { readonly record: RecordId; readonly at: string };

export type BriefRefreshRun = {
  readonly plans: readonly RecordRefreshPlan[];
  readonly today: readonly TodayEntry[];
  readonly scheduledCoveredTo: Readonly<Record<string, string | null>>;
  readonly selection: ItemStoreSelection | null;
  readonly capture: CaptureSettings;
};

type BriefRefreshPrepareOutcome =
  | { readonly kind: "ready"; readonly run: BriefRefreshRun }
  | {
      readonly kind: "refused";
      readonly causeCode: RefusalCause;
      readonly message: string;
    };

type RunShared = {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly rescue: boolean;
  readonly options: BriefRefreshCommandOptions;
  readonly inputs: PlanInputs;
  readonly weeklyLog: PlanWeeklyLog;
  readonly access: SectionAccess;
  readonly capture: CaptureSettings;
};

function inputsRefusal(outcome: PlanInputsRefusal): BriefRefreshPrepareOutcome {
  switch (outcome.kind) {
    case "erasure-pending":
      return {
        kind: "refused",
        causeCode: "DOMAIN_INGESTION_ERASURE_PENDING",
        message: outcome.message,
      };
    case "below-floor":
      return {
        kind: "refused",
        causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
        message: outcome.message,
      };
    case "precondition":
      return {
        kind: "refused",
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        message: outcome.message,
      };
    case "weekly-log-problem":
      return {
        kind: "refused",
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        message:
          "Weekly log is invalid. Repair: fix the weekly-log finding and run `family check` before running brief refresh.",
      };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function captureSettingsOf(
  options: BriefRefreshCommandOptions,
): CaptureSettings | null {
  const reflectionSource = options.relationship.reflectionSource;
  const reflectionKind = options.relationship.reflectionKind;
  if (reflectionSource === undefined || reflectionKind === undefined) {
    return null;
  }
  const sourceDeclaration = options.sources[reflectionSource];
  const kind = options.declarations.kinds[reflectionKind];
  if (
    sourceDeclaration === undefined ||
    kind === undefined ||
    kind.text === false
  ) {
    return null;
  }
  return {
    reflectionSource,
    reflectionKind,
    sourceDeclaration,
    maxCharacters: Math.min(
      kind.text.maxCharacters,
      ingestionLimits.textCharacters,
    ),
  };
}

function todayEntriesOf(
  context: RelationshipPlanContext,
  sources: ReadonlySet<string>,
): readonly TodayEntry[] {
  return context.eligibleItems.flatMap((item) =>
    item.record === context.recordId &&
    sources.has(item.source) &&
    localDayOf(new Date(item.occurredMilliseconds), context.timeZone) ===
      context.today
      ? [{ record: context.recordId, at: item.occurred }]
      : [],
  );
}

function coveredToOf(
  inputs: PlanInputs,
  sources: ReadonlySet<string>,
): Readonly<Record<string, string | null>> {
  const coveredTo: Record<string, string | null> = {};
  for (const source of [...sources].toSorted()) {
    let latest: { readonly at: string; readonly ms: number } | null = null;
    for (const claim of inputs.store.coverage) {
      if (claim.source !== source) continue;
      if (latest === null || claim.throughMilliseconds > latest.ms) {
        latest = { at: claim.through, ms: claim.throughMilliseconds };
      }
    }
    coveredTo[source] = latest?.at ?? null;
  }
  return coveredTo;
}

function isListedForAll(
  context: RelationshipPlanContext,
  sources: ReadonlySet<string>,
): boolean {
  if (
    context.section.note.blocks.length > 0 ||
    context.section.entries.size > 0
  )
    return true;
  const rows = context.weeklyLog.kind === "valid" ? context.weeklyLog.rows : [];
  if (rows.some((row) => row.record === context.recordId)) return true;
  return context.eligibleItems.some(
    (item) =>
      item.record === context.recordId &&
      sources.has(item.source) &&
      item.occurredMilliseconds > context.now.getTime(),
  );
}

type RecordContextOutcome =
  | { readonly kind: "context"; readonly context: RelationshipPlanContext }
  | { readonly kind: "plan"; readonly plan: RecordRefreshPlan };

async function contextForRecord(
  shared: RunShared,
  recordId: RecordId,
  filed: FiledRecords,
  listedFamily: string,
  signal?: AbortSignal,
): Promise<RecordContextOutcome> {
  const outcome = await relationshipPlanContextFor({
    request: shared.options,
    inputs: { ...shared.inputs, recordId },
    weeklyLog: () => ({ ok: true, weeklyLog: shared.weeklyLog }),
    access: shared.access,
    filed,
    listedFamily,
    ...(signal === undefined ? {} : { readOptions: { signal } }),
  });
  if (outcome.kind === "ok")
    return { kind: "context", context: outcome.context };
  if (outcome.kind === "surface-fault") {
    const mapped = surfaceFaultOutcome(outcome.fault);
    return {
      kind: "plan",
      plan: {
        kind: "refused",
        recordId,
        causeCode:
          mapped.kind === "unavailable"
            ? "DOMAIN_WIKI_WRITE_UNAVAILABLE"
            : "DOMAIN_WIKI_WRITE_REFUSED",
        message: surfaceRefusalMessage(outcome.fault),
      },
    };
  }
  const refusal = inputsRefusal(outcome);
  return {
    kind: "plan",
    plan:
      refusal.kind === "refused"
        ? {
            kind: "refused",
            recordId,
            causeCode: refusal.causeCode,
            message: refusal.message,
          }
        : {
            kind: "refused",
            recordId,
            causeCode:
              "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
            message: "Record could not be read.",
          },
  };
}

function planFor(
  shared: RunShared,
  context: RelationshipPlanContext,
  adoptHandKept: boolean,
): Promise<RecordRefreshPlan> {
  return planRecordRefresh({
    identity: shared.identity,
    context,
    rescue: shared.rescue,
    adoptHandKept,
    capture: shared.capture,
    options: shared.options,
  });
}

async function prepareOneRecord(
  shared: RunShared,
  recordId: RecordId,
): Promise<
  | {
      readonly plans: readonly RecordRefreshPlan[];
      readonly today: readonly TodayEntry[];
    }
  | BriefRefreshPrepareOutcome
> {
  const resolved = await resolveRecordForPlan(
    shared.access,
    recordId,
    shared.options.families,
  );
  if (resolved.kind === "refused") {
    return {
      kind: "refused",
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      message: resolved.message,
    };
  }
  if (resolved.kind === "unavailable") {
    return {
      kind: "refused",
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      message: surfaceRefusalMessage(resolved.fault),
    };
  }
  const found = await contextForRecord(
    shared,
    recordId,
    resolved.filed,
    resolved.listedFamily,
  );
  if (found.kind === "plan") return { plans: [found.plan], today: [] };
  const sources = scheduledSourcesOf(shared.options.sources);
  return {
    plans: [await planFor(shared, found.context, shared.rescue)],
    today: todayEntriesOf(found.context, sources),
  };
}

async function prepareAllRecords(shared: RunShared): Promise<
  | {
      readonly plans: readonly RecordRefreshPlan[];
      readonly today: readonly TodayEntry[];
    }
  | BriefRefreshPrepareOutcome
> {
  const sources = scheduledSourcesOf(shared.options.sources);
  const plans: RecordRefreshPlan[] = [];
  const today: TodayEntry[] = [];
  const seen = new Set<RecordId>();
  const controller = new AbortController();
  try {
    for await (const entry of shared.access.surface.list({
      signal: controller.signal,
    })) {
      if (entry.kind === "refused") {
        if (entry.recordId === null) {
          controller.abort();
          return {
            kind: "refused",
            causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
            message: surfaceRefusalMessage(entry.fault),
          };
        }
        plans.push({
          kind: "refused",
          recordId: entry.recordId,
          causeCode: "DOMAIN_WIKI_WRITE_REFUSED",
          message: surfaceRefusalMessage(entry.fault),
        });
        continue;
      }
      if (seen.has(entry.recordId)) {
        plans.push({
          kind: "refused",
          recordId: entry.recordId,
          causeCode:
            "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
          message: `Record "${entry.recordId}" is shared by more than one filed record. Repair: give each filed record a unique record_id, then run brief refresh again.`,
        });
        continue;
      }
      seen.add(entry.recordId);
      const filed: FiledRecords = {
        records: new Map([[entry.recordId, entry]]),
        shared: new Set(),
        refused: new Map(),
      };
      const found = await contextForRecord(
        shared,
        entry.recordId,
        filed,
        entry.family,
        controller.signal,
      );
      if (found.kind === "plan") {
        plans.push(found.plan);
        continue;
      }
      if (!isListedForAll(found.context, sources)) continue;
      today.push(...todayEntriesOf(found.context, sources));
      plans.push(await planFor(shared, found.context, false));
    }
  } finally {
    controller.abort();
  }
  return { plans, today };
}

export async function prepareBriefRefresh(input: {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly mode: BriefRefreshMode;
  readonly rescue: boolean;
  readonly options: BriefRefreshCommandOptions;
}): Promise<BriefRefreshPrepareOutcome> {
  const { options, wikiRoot } = input;
  const capture = captureSettingsOf(options);
  if (capture === null) {
    return {
      kind: "refused",
      causeCode:
        "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
      message:
        "Reflection source or reflection kind is not configured for text capture. Repair: configure relationship.reflectionSource and relationship.reflectionKind in wikiCoreFor, then run brief refresh again.",
    };
  }
  const loaded = readPlanInputs({ ...options, cli: options.cli, wikiRoot });
  if (!loaded.ok) return inputsRefusal(loaded.outcome);
  const weeklyLog = readWeeklyLogForContext(
    { wikiRoot },
    loaded.value.archetypeTable,
  );
  if (!weeklyLog.ok) return inputsRefusal(weeklyLog.outcome);
  const shared: RunShared = {
    identity: input.identity,
    wikiRoot,
    rescue: input.rescue,
    options,
    inputs: loaded.value,
    weeklyLog: weeklyLog.weeklyLog,
    access: options.sectionAccessFor(wikiRoot),
    capture,
  };
  const prepared =
    input.mode.kind === "record"
      ? await prepareOneRecord(shared, input.mode.recordId)
      : await prepareAllRecords(shared);
  if ("kind" in prepared) return prepared;
  const folders = wikiStateFolders(options.cli, options.environment, wikiRoot);
  const selected = folders.resolved
    ? selectItemStore(wikiRoot, folders.itemStore)
    : null;
  return {
    kind: "ready",
    run: {
      plans: prepared.plans,
      today: prepared.today.toSorted(
        (left, right) => Date.parse(left.at) - Date.parse(right.at),
      ),
      scheduledCoveredTo: coveredToOf(
        loaded.value,
        scheduledSourcesOf(options.sources),
      ),
      selection: selected?.ok === true ? selected.selection : null,
      capture,
    },
  };
}
