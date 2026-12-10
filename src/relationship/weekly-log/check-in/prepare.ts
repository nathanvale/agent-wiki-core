import type { IngestionDeclarations } from "../../../ingestion/rules.ts";
import type {
  PrivacyLevel,
  RecordId,
  SectionAccess,
} from "../../../note-surface/rules.ts";
import { resolveItemSubjects } from "../../../shared/item-store/item-subject.ts";
import { scheduledSourcesOf } from "../../../shared/item-store/late-item.ts";
import {
  type PeopleListRow,
  readPeopleList,
} from "../../../shared/item-store/people-list.ts";
import type { ItemStoreContents } from "../../../shared/item-store/read.ts";
import {
  type StoreRefusalAnswer,
  storeReadRefusalAnswer,
  storeRefusalFromFault,
} from "../../../shared/item-store/store-refusals.ts";
import {
  type LocalDay,
  type LogWeek,
  isoWeekOfLocalDay,
  localDayOf,
  parseLogWeek,
} from "../../../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../../../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../../../shared/record-resolution.ts";
import { readWeeklyLogForPlan } from "../../../shared/weekly-log.ts";
import { briefHeadingContextFor } from "../../brief-headings/rules.ts";
import type { RelationshipPlanCommandOptions } from "../../plan-prepare.ts";
import {
  type FiledRecords,
  type ResolvedStoredItem,
  readItemStoreForPlan,
  readPlanTables,
  resolveNotePlanArchetypes,
} from "../../plan-store.ts";
import {
  weeklyLogLevelFindings,
  wikiHighestLevelOf,
} from "../../privacy/rules.ts";
import type { WeeklyLogRow } from "../rules.ts";
import {
  type CheckInSeenRecord,
  type PreparedCheckInRecord,
  type WeeklyCheckIn,
  activeRecordIdsForWeek,
  buildWeeklyCheckIn,
  isoWeekLocalDaySpan,
  seenRecordsForWeek,
} from "./rules.ts";

export type WeeklyCheckInCommandOptions = RelationshipPlanCommandOptions & {
  readonly kinds: IngestionDeclarations["kinds"];
};

export type WeeklyCheckInAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: WeeklyCheckIn;
    }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer;

type CheckInFailure = Exclude<WeeklyCheckInAnswer, { readonly kind: "ok" }>;

function resolveTargetWeek(
  rawWeek: string | undefined,
  today: LocalDay,
):
  | {
      readonly ok: true;
      readonly week: LogWeek;
      readonly weekStart: LocalDay;
      readonly weekEnd: LocalDay;
    }
  | { readonly ok: false; readonly message: string } {
  const week =
    rawWeek === undefined
      ? isoWeekOfLocalDay(today).week
      : parseLogWeek(rawWeek.trim());
  if (week === null) {
    return {
      ok: false,
      message: `Invalid ISO week "${rawWeek ?? ""}". Repair: pass --week in YYYY-Www format (for example, 2026-W20) and run the command again.`,
    };
  }
  const range = isoWeekLocalDaySpan(week);
  if (range === null) {
    return {
      ok: false,
      message: `ISO week "${week}" does not exist in that calendar year. Repair: pass a valid YYYY-Www week and run the command again.`,
    };
  }
  return { ok: true, week, ...range };
}

function weeklyLogPrivacyRefusal(
  rows: readonly WeeklyLogRow[],
  highestLevel: PrivacyLevel,
): string | null {
  const [finding] = weeklyLogLevelFindings(rows, highestLevel);
  return finding === undefined ? null : `${finding.detail} (privacy-refused)`;
}

function eligibleItemsForCheckIn(
  items: ItemStoreContents["items"],
  peopleListRows: readonly PeopleListRow[],
): readonly ResolvedStoredItem[] {
  const eligible: ResolvedStoredItem[] = [];
  for (const { item, resolution } of resolveItemSubjects(
    items,
    peopleListRows,
  )) {
    if (item.eligibility !== "eligible") continue;
    if (resolution.kind === "named" || resolution.kind === "linked") {
      eligible.push({ ...item, record: resolution.record });
    }
  }
  return eligible;
}

function checkInMessageFor(data: WeeklyCheckIn): string {
  const count = data.seen.length;
  const noun = count === 1 ? "record" : "records";
  const status = data.checkInDone ? "check-in complete" : "check-in open";
  return `Weekly check-in for ${data.week}: ${String(count)} ${noun} seen (${status}).`;
}

function mapStoreRefusalOrMessage(
  storeRefusal: Parameters<typeof storeReadRefusalAnswer>[0] | undefined,
  message: string,
): CheckInFailure {
  if (storeRefusal !== undefined) {
    const mapped = storeReadRefusalAnswer(storeRefusal);
    if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
      return mapped;
    }
  }
  return { kind: "refused", message };
}

async function prepareSeenRecords(input: {
  readonly access: SectionAccess;
  readonly filed: FiledRecords;
  readonly seenActivity: readonly CheckInSeenRecord[];
  readonly tables: Extract<
    ReturnType<typeof readPlanTables>,
    { readonly ok: true }
  >;
  readonly options: WeeklyCheckInCommandOptions;
}): Promise<
  | { readonly ok: true; readonly records: readonly PreparedCheckInRecord[] }
  | { readonly ok: false; readonly failure: CheckInFailure }
> {
  const preparedRecords: PreparedCheckInRecord[] = [];
  for (const activity of input.seenActivity) {
    const sectionOutcome = await input.options.readSection(
      input.access,
      activity.record,
      input.options.relationship.sectionHeading,
    );
    if (sectionOutcome.kind === "refused") {
      const storeRefusal = storeRefusalFromFault(sectionOutcome.fault);
      return {
        ok: false,
        failure: mapStoreRefusalOrMessage(
          storeRefusal ?? undefined,
          surfaceRefusalMessage(sectionOutcome.fault),
        ),
      };
    }
    const noteConfig = resolveNotePlanArchetypes({
      recordId: activity.record,
      filed: input.filed,
      section: sectionOutcome.section,
      familyTable: input.tables.familyTable,
      archetypeTable: input.tables.archetypeTable,
      relationship: input.options.relationship,
    });
    if (!noteConfig.ok) {
      return {
        ok: false,
        failure: { kind: "refused", message: noteConfig.message },
      };
    }
    preparedRecords.push({
      record: activity.record,
      title: sectionOutcome.section.note.context.title ?? activity.record,
      noteLevel: noteConfig.noteLevel,
      contactCount: activity.contactCount,
    });
  }
  return { ok: true, records: preparedRecords };
}

function loadCheckInInputs(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawWeek: string | undefined;
  readonly options: WeeklyCheckInCommandOptions;
}):
  | {
      readonly ok: true;
      readonly reflectionSource: string;
      readonly nowMilliseconds: number;
      readonly timeZone: string;
      readonly week: LogWeek;
      readonly weekStart: LocalDay;
      readonly weekEnd: LocalDay;
      readonly scheduledSources: ReadonlySet<string>;
      readonly eligibleItems: readonly ResolvedStoredItem[];
      readonly existingRows: readonly WeeklyLogRow[];
      readonly tables: Extract<
        ReturnType<typeof readPlanTables>,
        { readonly ok: true }
      >;
    }
  | { readonly ok: false; readonly failure: CheckInFailure } {
  const { cli, wikiRoot, rawWeek, options } = input;
  const reflectionSource = options.relationship.reflectionSource;
  if (reflectionSource === undefined) {
    return {
      ok: false,
      failure: {
        kind: "refused",
        message:
          "Relationship reflectionSource is missing. Repair: set relationship.reflectionSource and run the command again.",
      },
    };
  }
  const clockOutcome = options.calendar.read();
  if (!clockOutcome.ok) {
    return {
      ok: false,
      failure: { kind: "refused", message: clockOutcome.message },
    };
  }
  const timeZone = options.calendar.timeZone;
  const today = localDayOf(clockOutcome.instant, timeZone);
  const targetWeek = resolveTargetWeek(rawWeek, today);
  if (!targetWeek.ok) {
    return {
      ok: false,
      failure: { kind: "refused", message: targetWeek.message },
    };
  }
  const scheduledSources = scheduledSourcesOf(options.sources);
  const storeOutcome = readItemStoreForPlan({
    cli,
    environment: options.environment,
    wikiRoot,
    scheduledSources,
    readOnly: true,
  });
  if (!storeOutcome.ok) {
    return {
      ok: false,
      failure: mapStoreRefusalOrMessage(
        storeOutcome.storeRefusal,
        storeOutcome.message,
      ),
    };
  }
  const peopleListOutcome = readPeopleList(wikiRoot);
  if (!peopleListOutcome.ok) {
    return {
      ok: false,
      failure: { kind: "refused", message: peopleListOutcome.message },
    };
  }
  const { reservedHeadings } = briefHeadingContextFor({
    briefHeadings: options.relationship.briefHeadings,
  });
  const tables = readPlanTables(wikiRoot, { reservedHeadings });
  if (!tables.ok) {
    return { ok: false, failure: { kind: "refused", message: tables.message } };
  }
  const weeklyLogOutcome = readWeeklyLogForPlan(wikiRoot, {
    archetypeTable: tables.archetypeTable,
  });
  if (!weeklyLogOutcome.ok) {
    return {
      ok: false,
      failure: { kind: "refused", message: weeklyLogOutcome.message },
    };
  }
  const existingRows =
    weeklyLogOutcome.weeklyLog.kind === "valid"
      ? weeklyLogOutcome.weeklyLog.rows
      : [];
  const logPrivacyError = weeklyLogPrivacyRefusal(
    existingRows,
    wikiHighestLevelOf(options.relationship),
  );
  if (logPrivacyError !== null) {
    return {
      ok: false,
      failure: { kind: "refused", message: logPrivacyError },
    };
  }
  return {
    ok: true,
    reflectionSource,
    nowMilliseconds: clockOutcome.instant.getTime(),
    timeZone,
    week: targetWeek.week,
    weekStart: targetWeek.weekStart,
    weekEnd: targetWeek.weekEnd,
    scheduledSources,
    eligibleItems: eligibleItemsForCheckIn(
      storeOutcome.items,
      peopleListOutcome.rows,
    ),
    existingRows,
    tables,
  };
}

function activeRecordListingFailure(
  filed: FiledRecords,
  activeRecordIds: readonly RecordId[],
): CheckInFailure | null {
  for (const recordId of activeRecordIds) {
    const resolution = resolveFiledRecord(filed, recordId);
    if (resolution.kind === "shared") {
      return {
        kind: "refused",
        message: `Record "${recordId}" is shared by more than one filed record. Repair: give each filed record a unique record_id, then run the command again.`,
      };
    }
    if (resolution.kind === "refused") {
      const storeRefusal = storeRefusalFromFault(resolution.fault);
      return mapStoreRefusalOrMessage(
        storeRefusal ?? undefined,
        surfaceRefusalMessage(resolution.fault),
      );
    }
  }
  return null;
}

export async function runWeeklyLogCheckIn(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawWeek: string | undefined;
  readonly options: WeeklyCheckInCommandOptions;
}): Promise<WeeklyCheckInAnswer> {
  const loaded = loadCheckInInputs(input);
  if (!loaded.ok) return loaded.failure;
  const access = input.options.sectionAccessFor(input.wikiRoot);
  const listed = await filedRecords(access.surface);
  if (!listed.ok) {
    return { kind: "refused", message: surfaceRefusalMessage(listed.fault) };
  }
  const activeRecordIds = activeRecordIdsForWeek({
    eligibleItems: loaded.eligibleItems,
    rows: loaded.existingRows,
    reflectionSource: loaded.reflectionSource,
    weekStart: loaded.weekStart,
    weekEnd: loaded.weekEnd,
    timeZone: loaded.timeZone,
  });
  const listingFailure = activeRecordListingFailure(
    listed.filed,
    activeRecordIds,
  );
  if (listingFailure !== null) return listingFailure;
  const seenActivity = seenRecordsForWeek({
    filedRecordIds: new Set(listed.filed.records.keys()),
    eligibleItems: loaded.eligibleItems,
    rows: loaded.existingRows,
    reflectionSource: loaded.reflectionSource,
    weekStart: loaded.weekStart,
    weekEnd: loaded.weekEnd,
    timeZone: loaded.timeZone,
  });
  const prepared = await prepareSeenRecords({
    access,
    filed: listed.filed,
    seenActivity,
    tables: loaded.tables,
    options: input.options,
  });
  if (!prepared.ok) return prepared.failure;
  const data = buildWeeklyCheckIn({
    week: loaded.week,
    weekStart: loaded.weekStart,
    weekEnd: loaded.weekEnd,
    preparedRecords: prepared.records,
    eligibleItems: loaded.eligibleItems,
    rows: loaded.existingRows,
    kinds: input.options.kinds,
    scheduledSources: loaded.scheduledSources,
    reflectionSource: loaded.reflectionSource,
    nowMilliseconds: loaded.nowMilliseconds,
    timeZone: loaded.timeZone,
  });
  return {
    kind: "ok",
    message: checkInMessageFor(data),
    data,
  };
}
