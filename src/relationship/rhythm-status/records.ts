import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { RecordId, SectionAccess } from "../../note-surface/rules.ts";
import type { DeclaredCalendar } from "../../shared/calendar/rules.ts";
import {
  type StoreRefusalInfo,
  storeRefusalFromFault,
} from "../../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import { scheduledSourcesOf } from "../../shared/item-store/late-item.ts";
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

type RhythmRecordsOptions = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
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
        message:
          "Weekly log is invalid. Repair: fix the weekly-log finding that family check names.",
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
  const access = options.sectionAccessFor(wikiRoot);
  const sources = scheduledSourcesOf(options.sources);
  const seen = new Set<RecordId>();
  const contexts: RelationshipPlanContext[] = [];
  const recordFaults: string[] = [];
  const sectionStore: { refusal: StoreRefusalInfo | null } = { refusal: null };
  const readSection: RhythmRecordsOptions["readSection"] = async (...args) => {
    const section = await options.readSection(...args);
    sectionStore.refusal =
      section.kind === "refused" ? storeRefusalFromFault(section.fault) : null;
    return section;
  };
  const controller = new AbortController();
  try {
    for await (const entry of access.surface.list({
      signal: controller.signal,
    })) {
      if (entry.kind === "refused") {
        recordFaults.push(surfaceRefusalMessage(entry.fault));
        continue;
      }
      if (seen.has(entry.recordId)) continue;
      seen.add(entry.recordId);
      const outcome = await relationshipPlanContextFor({
        request: { ...options, readSection },
        inputs: { ...loaded.value, recordId: entry.recordId },
        weeklyLog: () => weeklyLog,
        access,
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
          kind: "store-refused",
          reason: sectionStore.refusal.reason,
          message: sectionStore.refusal.message,
        };
      } else return refusalOf(outcome);
    }
  } finally {
    controller.abort();
  }
  const rows =
    weeklyLog.weeklyLog.kind === "valid" ? weeklyLog.weeklyLog.rows : [];
  const owner = needsOwnerOf(
    contexts.map((context) => ({
      record: context.recordId,
      ...ownerCountsOf({ context, scheduledSources: sources }),
    })),
  );
  const lists: RhythmRecordLists = {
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
      eligibleItems: eligibleItemsOf(
        loaded.value.store.items,
        loaded.value.peopleListRows,
      ),
      reflectionSource: loaded.value.reflectionSource,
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
  return {
    kind: "read",
    value: lists,
    recordFaults,
    noteTitles: new Map(
      contexts.map((context) => [
        context.section.note.location.label,
        recordTitleOf(context),
      ]),
    ),
  };
}
