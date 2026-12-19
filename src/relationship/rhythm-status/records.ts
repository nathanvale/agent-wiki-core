import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { RecordId, SectionAccess } from "../../note-surface/rules.ts";
import type { DeclaredCalendar } from "../../shared/calendar/rules.ts";
import { scheduledSourcesOf } from "../../shared/item-store/late-item.ts";
import { readAllReopenRequests } from "../../shared/item-store/reopen-requests.ts";
import type { ReopenRequest } from "../../shared/item-store/reopen-requests/rules.ts";
import {
  type StoreRefusalInfo,
  storeRefusalFromFault,
} from "../../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import { generatedBlockKeysOf } from "../chapter-apply/generated/rules.ts";
import {
  type RelationshipPlanCommandOptions,
  type RelationshipPlanContext,
  relationshipPlanContextFor,
} from "../plan-prepare.ts";
import {
  type PlanInputsRefusal,
  readPlanInputs,
  readWeeklyLogForContext,
} from "../plan-prepare/inputs.ts";
import { eligibleItemsOf } from "../plan-store.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { todayEntriesOf } from "../today/rules.ts";
import type { WeeklyLogRow } from "../weekly-log/rules.ts";
import { uncitedItemCounts } from "../weekly-log/uncited/rules.ts";
import type { RhythmRecordsAnswer, RhythmRun } from "./read.ts";
import {
  briefOutOfDateOf,
  chapterToCloseOf,
  checkInOf,
  needsOwnerOf,
  ownerCountsOf,
  recordTitleOf,
} from "./record-lists.ts";
import type { RhythmRecordLists } from "./rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";
import type { SuiteFolder } from "../../shared/state-folders.ts";

type RhythmRecordsOptions = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly sources: IngestionDeclarations["sources"];
  readonly kinds: IngestionDeclarations["kinds"];
  readonly families: readonly string[];
  readonly relationship: RelationshipSettings;
  readonly calendar: DeclaredCalendar;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
  readonly readSection: RelationshipPlanCommandOptions["readSection"];
};

function refusalOf(
  outcome: PlanInputsRefusal,
): Exclude<RhythmRecordsAnswer, { readonly kind: "read" }> {
  switch (outcome.kind) {
    case "erasure-pending":
      return {
        kind: "store-refused",
        reason: "erasure-pending",
        message: outcome.message,
      };
    case "below-floor":
      return {
        kind: "store-refused",
        reason: "below-floor",
        message: outcome.message,
      };
    case "precondition":
      return { kind: "refused", message: outcome.message };
    case "weekly-log-problem":
      return {
        kind: "refused",
        message: refusalLine({
          problem: "Weekly log is invalid.",
          repair: "fix the weekly-log finding that family check names.",
        }),
      };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function rebuiltOnRunDay(
  context: RelationshipPlanContext,
  calendar: DeclaredCalendar,
  run: RhythmRun,
): boolean {
  return [...generatedBlockKeysOf(context.briefHeading)].some((key) => {
    const entry = context.section.entries.get(key);
    return (
      entry !== undefined &&
      calendar.dayOf(new Date(entry.writtenAt)) === run.today
    );
  });
}

function reopenRequestsByRecordOf(
  selection: Parameters<typeof readAllReopenRequests>[0]["selection"],
):
  | {
      readonly ok: true;
      readonly byRecord: ReadonlyMap<RecordId, readonly ReopenRequest[]>;
    }
  | {
      readonly ok: false;
      readonly answer: Extract<
        RhythmRecordsAnswer,
        { readonly kind: "store-refused" }
      >;
    } {
  const outcome = readAllReopenRequests({ selection });
  if (outcome.kind === "refused") {
    return {
      ok: false,
      answer: {
        kind: "store-refused",
        reason: outcome.reason,
        message: outcome.message,
      },
    };
  }
  const byRecord = new Map<RecordId, ReopenRequest[]>();
  if (outcome.kind === "ok") {
    for (const request of outcome.value) {
      const list = byRecord.get(request.recordId) ?? [];
      list.push(request);
      byRecord.set(request.recordId, list);
    }
  }
  return { ok: true, byRecord };
}

type LoadedPlanInputs = Extract<
  ReturnType<typeof readPlanInputs>,
  { readonly ok: true }
>["value"];

type WeeklyLogPlanRead = ReturnType<typeof readWeeklyLogForContext>;

function buildRhythmRecordLists(input: {
  readonly contexts: readonly RelationshipPlanContext[];
  readonly sources: ReadonlySet<string>;
  readonly options: RhythmRecordsOptions;
  readonly run: RhythmRun;
  readonly rows: readonly WeeklyLogRow[];
  readonly loaded: LoadedPlanInputs;
  readonly reopenByRecord: ReadonlyMap<RecordId, readonly ReopenRequest[]>;
}): RhythmRecordLists {
  const { contexts, sources, options, run, rows, loaded, reopenByRecord } =
    input;
  const owner = needsOwnerOf(
    contexts.map((context) => ({
      record: context.recordId,
      ...ownerCountsOf({
        context,
        scheduledSources: sources,
        reopenRequests: reopenByRecord.get(context.recordId) ?? [],
        today: run.today,
      }),
    })),
  );
  return {
    today: contexts
      .flatMap((context) =>
        todayEntriesOf(context, sources).map((entry) => ({
          record: entry.record,
          title: recordTitleOf(context),
          at: entry.at,
        })),
      )
      .toSorted((left, right) => Date.parse(left.at) - Date.parse(right.at)),
    rebuiltToday: contexts.filter((context) =>
      rebuiltOnRunDay(context, options.calendar, run),
    ).length,
    outOfDate: contexts.flatMap((context) => {
      const entry = briefOutOfDateOf(context, run.now, options.sources);
      return entry === null ? [] : [entry];
    }),
    uncited: uncitedItemCounts(
      contexts.map((context) => ({
        recordId: context.recordId,
        noteLevel: context.noteLevel,
        cutoffMilliseconds: run.now.getTime(),
        timeZone: context.timeZone,
        reflectionSource: context.reflectionSource,
        window: context.plan.window,
        chapterLength: context.plan.chapterLength,
        eligibleItems: context.eligibleItems,
        rows,
      })),
    ),
    checkIn: checkInOf({
      records: contexts.map((context) => ({
        record: context.recordId,
        title: recordTitleOf(context),
        noteLevel: context.noteLevel,
      })),
      eligibleItems: eligibleItemsOf(loaded.store.items, loaded.peopleListRows),
      reflectionSource: loaded.reflectionSource,
      rows,
      scheduledSources: sources,
      kinds: options.kinds,
      now: run.now,
      today: run.today,
      timeZone: options.calendar.timeZone,
    }),
    chapters: contexts.flatMap((context) => {
      const entry = chapterToCloseOf(context);
      return entry === null ? [] : [entry];
    }),
    needsOwner: owner.needsOwner,
    pendingSuggestions: owner.pendingSuggestions,
  };
}

type CollectedRhythmContexts =
  | {
      readonly ok: true;
      readonly contexts: readonly RelationshipPlanContext[];
      readonly recordFaults: readonly string[];
    }
  | { readonly ok: false; readonly answer: RhythmRecordsAnswer };

async function collectRhythmContexts(input: {
  readonly options: RhythmRecordsOptions;
  readonly loaded: LoadedPlanInputs;
  readonly weeklyLog: Extract<WeeklyLogPlanRead, { readonly ok: true }>;
  readonly reopenByRecord: ReadonlyMap<RecordId, readonly ReopenRequest[]>;
  readonly access: ReturnType<RhythmRecordsOptions["sectionAccessFor"]>;
}): Promise<CollectedRhythmContexts> {
  const seen = new Set<RecordId>();
  const contexts: RelationshipPlanContext[] = [];
  const recordFaults: string[] = [];
  const sectionStore: { refusal: StoreRefusalInfo | null } = { refusal: null };
  const readSection: RhythmRecordsOptions["readSection"] = async (...args) => {
    const section = await input.options.readSection(...args);
    sectionStore.refusal =
      section.kind === "refused" ? storeRefusalFromFault(section.fault) : null;
    return section;
  };
  const controller = new AbortController();
  try {
    for await (const entry of input.access.surface.list({
      signal: controller.signal,
    })) {
      if (entry.kind === "refused") {
        recordFaults.push(surfaceRefusalMessage(entry.fault));
        continue;
      }
      if (seen.has(entry.recordId)) continue;
      seen.add(entry.recordId);
      const outcome = await relationshipPlanContextFor({
        request: { ...input.options, readSection },
        inputs: { ...input.loaded, recordId: entry.recordId },
        weeklyLog: () => input.weeklyLog,
        reopenRequests: input.reopenByRecord.get(entry.recordId) ?? [],
        access: input.access,
        filed: {
          records: new Map([[entry.recordId, entry]]),
          shared: new Set(),
          refused: new Map(),
        },
        listedFamily: entry.family,
        readOptions: { signal: controller.signal },
      });
      if (outcome.kind === "ok") contexts.push(outcome.context);
      else if (outcome.kind === "surface-fault") {
        recordFaults.push(surfaceRefusalMessage(outcome.fault));
      } else if (sectionStore.refusal !== null) {
        return {
          ok: false,
          answer: {
            kind: "store-refused",
            reason: sectionStore.refusal.reason,
            message: sectionStore.refusal.message,
          },
        };
      } else return { ok: false, answer: refusalOf(outcome) };
    }
  } finally {
    controller.abort();
  }
  return { ok: true, contexts, recordFaults };
}

export async function readRhythmRecords(
  options: RhythmRecordsOptions,
  wikiRoot: string,
  run: RhythmRun,
): Promise<RhythmRecordsAnswer> {
  const calendar = {
    timeZone: options.calendar.timeZone,
    read: () => ({ ok: true as const, instant: run.now, day: run.today }),
  };
  const loaded = readPlanInputs({
    ...options,
    wikiRoot,
    calendar,
    readOnly: true,
  });
  if (!loaded.ok) {
    return loaded.storeRefusal === undefined
      ? refusalOf(loaded.outcome)
      : {
          kind: "store-refused",
          reason: loaded.storeRefusal.reason,
          message: loaded.storeRefusal.message,
        };
  }
  const weeklyLog = readWeeklyLogForContext(
    { wikiRoot },
    loaded.value.archetypeTable,
  );
  if (!weeklyLog.ok) return refusalOf(weeklyLog.outcome);
  const reopenMapOutcome = reopenRequestsByRecordOf(
    loaded.value.store.selection,
  );
  if (!reopenMapOutcome.ok) return reopenMapOutcome.answer;
  const collected = await collectRhythmContexts({
    options,
    loaded: loaded.value,
    weeklyLog,
    reopenByRecord: reopenMapOutcome.byRecord,
    access: options.sectionAccessFor(wikiRoot),
  });
  if (!collected.ok) return collected.answer;
  const rows =
    weeklyLog.weeklyLog.kind === "valid" ? weeklyLog.weeklyLog.rows : [];
  const lists = buildRhythmRecordLists({
    contexts: collected.contexts,
    sources: scheduledSourcesOf(options.sources),
    options,
    run,
    rows,
    loaded: loaded.value,
    reopenByRecord: reopenMapOutcome.byRecord,
  });
  return {
    kind: "read",
    value: lists,
    recordFaults: collected.recordFaults,
    noteTitles: new Map(
      collected.contexts.map((context) => [
        context.section.note.location.label,
        recordTitleOf(context),
      ]),
    ),
  };
}
