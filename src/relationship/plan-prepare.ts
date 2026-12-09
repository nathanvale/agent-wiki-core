import type { Family, FamilyTable } from "../family-table/rules.ts";
import type { IngestionDeclarations } from "../ingestion/rules.ts";
import type {
  NoteSurfaceFactory,
  PrivacyLevel,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionHeading,
  SectionRead,
  SectionReadOutcome,
  SurfaceFault,
} from "../note-surface/rules.ts";
import { readDraftUtf8File } from "../shared/bounded-file.ts";
import type { DeclaredCalendar } from "../shared/calendar/rules.ts";
import { scheduledSourcesOf } from "../shared/item-store/late-item.ts";
import {
  type PeopleListRow,
  readPeopleList,
} from "../shared/item-store/people-list.ts";
import {
  type StoreRefusalAnswer,
  type StoreRefusalInfo,
  storeReadRefusalAnswer,
  storeRefusalFromFault,
} from "../shared/item-store/store-refusals.ts";
import { type LocalDay, localDayOf } from "../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { resolveFiledRecord } from "../shared/record-resolution.ts";
import { sealOfBlock } from "../shared/section-seals.ts";
import {
  type PlanWeeklyLog,
  type WeeklyLogReadOutcome,
  readWeeklyLog,
  readWeeklyLogForPlan,
} from "../shared/weekly-log.ts";
import {
  type ComposedArchetype,
  composedArchetypeForPlan,
} from "./archetypes/composed/rules.ts";
import {
  type ArchetypeSelectionSource,
  effectiveFamilyOf,
  selectRecordChapterLength,
} from "./archetypes/selection/rules.ts";
import {
  type ArchetypeChapterLength,
  type ArchetypeName,
  type ArchetypeTable,
  archetypeTableStateOf,
} from "./archetypes/table/rules.ts";
import {
  type ChapterPlanWindow,
  approvedChaptersOf,
  lastApprovedChapter,
  planChapterWindow,
} from "./chapter-plan/rules.ts";
import {
  type FiledRecords,
  type LoadedPlanStore,
  type ResolvedStoredItem,
  readItemStoreForPlan,
  readPlanTables,
  resolveItemsAndHeldLocators,
  resolveRecordForPlan,
} from "./plan-store.ts";

export { resolveRecordForPlan };
import { parseRelationshipSection } from "./section/rules.ts";
import { wikiHighestLevelOf } from "./privacy/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";

const draftLimitBytes = 4 * 1024 * 1024;

type RelationshipPlanDraftMode =
  | { readonly kind: "plan-only" }
  | {
      readonly kind: "audit-draft";
      readonly draftPath: string;
      readonly rejectBom?: true;
    };

export type RelationshipPlanCommandOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly sources: IngestionDeclarations["sources"];
  readonly families: readonly string[];
  readonly relationship: RelationshipSettings;
  readonly calendar: DeclaredCalendar;
  readonly noteSurface: NoteSurfaceFactory;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
  readonly readSection: (
    access: SectionAccess,
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
  ) => Promise<SectionReadOutcome>;
};

type RelationshipPlanRequest = Pick<
  RelationshipPlanCommandOptions,
  | "environment"
  | "sources"
  | "families"
  | "relationship"
  | "sectionAccessFor"
  | "readSection"
> & {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly draftMode: RelationshipPlanDraftMode;
  readonly weeklyLogMode?: "require-valid" | "return-problem";
  readonly calendar: Pick<DeclaredCalendar, "timeZone" | "read">;
};

type ParsedSection = ReturnType<typeof parseRelationshipSection>;
type ApprovedChapters = ReturnType<typeof approvedChaptersOf>;
type LatestApprovedChapter = ReturnType<typeof lastApprovedChapter>;

export type RelationshipPlanContext = {
  readonly recordId: RecordId;
  readonly draftText?: string;
  readonly access: SectionAccess;
  readonly filed: FiledRecords;
  readonly section: SectionRead;
  readonly parsedSection: ParsedSection;
  readonly approvedChapters: ApprovedChapters;
  readonly latestApproved: LatestApprovedChapter;
  readonly now: Date;
  readonly today: LocalDay;
  readonly timeZone: string;
  readonly reflectionSource: string;
  readonly store: LoadedPlanStore;
  readonly peopleListRows: readonly PeopleListRow[];
  readonly eligibleItems: readonly ResolvedStoredItem[];
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly plan: ChapterPlanWindow;
  readonly weeklyLog: PlanWeeklyLog;
  readonly familyTable: FamilyTable | null;
  readonly effectiveFamily: Family | null;
  readonly archetypeTable: ArchetypeTable | null;
  readonly composedArchetype: ComposedArchetype | null;
  readonly archetypes: readonly ArchetypeName[];
  readonly archetypesFrom: ArchetypeSelectionSource;
  readonly noteLevel: PrivacyLevel;
};

type WeeklyLogProblemOutcome = Extract<
  WeeklyLogReadOutcome,
  { readonly kind: "unreadable" | "invalid" }
>;

type RelationshipPlanContextOutcome =
  | { readonly kind: "ok"; readonly context: RelationshipPlanContext }
  | { readonly kind: "precondition"; readonly message: string }
  | { readonly kind: "surface-fault"; readonly fault: SurfaceFault }
  | {
      readonly kind: "weekly-log-problem";
      readonly weeklyLog: WeeklyLogProblemOutcome;
    }
  | StoreRefusalAnswer;

function mapStoreRefusal(
  storeRefusal: StoreRefusalInfo | undefined,
  fallbackMessage: string,
): Extract<
  RelationshipPlanContextOutcome,
  { readonly kind: "precondition" | "erasure-pending" | "below-floor" }
> {
  if (storeRefusal !== undefined) {
    const mapped = storeReadRefusalAnswer(storeRefusal);
    if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
      return mapped;
    }
  }
  return { kind: "precondition", message: fallbackMessage };
}

type ValidatedPlanInputs = {
  readonly recordId: RecordId;
  readonly draftText?: string;
  readonly reflectionSource: string;
  readonly now: Date;
  readonly timeZone: string;
  readonly store: LoadedPlanStore;
  readonly peopleListRows: readonly PeopleListRow[];
  readonly familyTable: FamilyTable | null;
  readonly archetypeTable: ArchetypeTable | null;
};

type PlanInputFailure = {
  readonly ok: false;
  readonly outcome: Exclude<
    RelationshipPlanContextOutcome,
    { readonly kind: "ok" }
  >;
};

function preconditionFailure(message: string): PlanInputFailure {
  return { ok: false, outcome: { kind: "precondition", message } };
}

function validateRequestHead(request: RelationshipPlanRequest):
  | {
      readonly ok: true;
      readonly recordId: RecordId;
      readonly draftText?: string;
      readonly reflectionSource: string;
      readonly now: Date;
    }
  | PlanInputFailure {
  const recordId = request.rawRecordId.trim();
  if (recordId === "") {
    return preconditionFailure(
      "Record ID cannot be blank. Repair: pass --record a non-empty record_id and run the command again.",
    );
  }
  let draftText: string | undefined;
  if (request.draftMode.kind === "audit-draft") {
    const draftRead = readDraftUtf8File(
      request.draftMode.draftPath,
      draftLimitBytes,
      request.draftMode.rejectBom === true ? { rejectBom: true } : undefined,
    );
    if (!draftRead.ok) return preconditionFailure(draftRead.message);
    draftText = draftRead.text;
  }
  const reflectionSource = request.relationship.reflectionSource;
  if (reflectionSource === undefined) {
    return preconditionFailure(
      "Relationship reflectionSource is missing. Repair: set relationship.reflectionSource and run the command again.",
    );
  }
  const clockOutcome = request.calendar.read();
  if (!clockOutcome.ok) return preconditionFailure(clockOutcome.message);
  return {
    ok: true,
    recordId,
    ...(draftText === undefined ? {} : { draftText }),
    reflectionSource,
    now: clockOutcome.instant,
  };
}

function validatePlanInputs(
  request: RelationshipPlanRequest,
):
  | { readonly ok: true; readonly value: ValidatedPlanInputs }
  | PlanInputFailure {
  const head = validateRequestHead(request);
  if (!head.ok) return head;
  const storeOutcome = readItemStoreForPlan({
    cli: request.cli,
    environment: request.environment,
    wikiRoot: request.wikiRoot,
    scheduledSources: scheduledSourcesOf(request.sources),
  });
  if (!storeOutcome.ok) {
    return {
      ok: false,
      outcome: mapStoreRefusal(storeOutcome.storeRefusal, storeOutcome.message),
    };
  }
  const peopleListOutcome = readPeopleList(request.wikiRoot);
  if (!peopleListOutcome.ok) {
    return preconditionFailure(peopleListOutcome.message);
  }
  const tables = readPlanTables(request.wikiRoot);
  if (!tables.ok) return preconditionFailure(tables.message);
  return {
    ok: true,
    value: {
      recordId: head.recordId,
      ...(head.draftText === undefined ? {} : { draftText: head.draftText }),
      reflectionSource: head.reflectionSource,
      now: head.now,
      timeZone: request.calendar.timeZone,
      store: storeOutcome,
      peopleListRows: peopleListOutcome.rows,
      familyTable: tables.familyTable,
      archetypeTable: tables.archetypeTable,
    },
  };
}

function buildPlanContext(input: {
  readonly inputs: ValidatedPlanInputs;
  readonly access: SectionAccess;
  readonly filed: FiledRecords;
  readonly section: SectionRead;
  readonly relationship: RelationshipSettings;
  readonly weeklyLog: PlanWeeklyLog;
  readonly effectiveFamily: Family | null;
  readonly composedArchetype: ComposedArchetype | null;
  readonly archetypes: readonly ArchetypeName[];
  readonly archetypesFrom: ArchetypeSelectionSource;
  readonly noteChapterLength: ArchetypeChapterLength | null;
  readonly noteLevel: PrivacyLevel;
}): RelationshipPlanContext {
  const {
    inputs,
    access,
    filed,
    section,
    relationship,
    weeklyLog,
    effectiveFamily,
    composedArchetype,
    archetypes,
    archetypesFrom,
    noteChapterLength,
    noteLevel,
  } = input;
  const parsedSection = parseRelationshipSection(
    section,
    relationship.sectionHeading,
    { sealOf: sealOfBlock },
  );
  const approvedChapters = approvedChaptersOf(parsedSection, section.leftNote);
  const latestApproved = lastApprovedChapter(parsedSection, section.leftNote);
  const today = localDayOf(inputs.now, inputs.timeZone);
  const plan = planChapterWindow({
    today,
    timeZone: inputs.timeZone,
    chapterLength:
      noteChapterLength ??
      composedArchetype?.chapterLength ??
      relationship.chapterLength ??
      "quarterly",
    latestApprovedWindow: latestApproved?.window ?? null,
  });
  const { eligibleItems, heldSourceLocators } = resolveItemsAndHeldLocators(
    inputs.store.items,
    inputs.peopleListRows,
    inputs.recordId,
  );
  return {
    recordId: inputs.recordId,
    ...(inputs.draftText === undefined ? {} : { draftText: inputs.draftText }),
    access,
    filed,
    section,
    parsedSection,
    approvedChapters,
    latestApproved,
    now: inputs.now,
    today,
    timeZone: inputs.timeZone,
    reflectionSource: inputs.reflectionSource,
    store: inputs.store,
    peopleListRows: inputs.peopleListRows,
    eligibleItems,
    heldSourceLocators,
    plan,
    weeklyLog,
    familyTable: inputs.familyTable,
    effectiveFamily,
    archetypeTable: inputs.archetypeTable,
    composedArchetype,
    archetypes,
    archetypesFrom,
    noteLevel,
  };
}

export async function prepareRelationshipPlanContext(
  request: RelationshipPlanRequest,
): Promise<RelationshipPlanContextOutcome> {
  const validated = validatePlanInputs(request);
  if (!validated.ok) return validated.outcome;
  const inputs = validated.value;
  const access = request.sectionAccessFor(request.wikiRoot);
  const recordOutcome = await resolveRecordForPlan(
    access,
    inputs.recordId,
    request.families,
  );
  if (recordOutcome.kind === "refused") {
    return { kind: "precondition", message: recordOutcome.message };
  }
  if (recordOutcome.kind === "unavailable") {
    return { kind: "surface-fault", fault: recordOutcome.fault };
  }
  const sectionOutcome = await request.readSection(
    access,
    inputs.recordId,
    request.relationship.sectionHeading,
  );
  if (sectionOutcome.kind === "refused") {
    const storeRefusal = storeRefusalFromFault(sectionOutcome.fault);
    return storeRefusal !== null
      ? mapStoreRefusal(
          storeRefusal,
          surfaceRefusalMessage(sectionOutcome.fault),
        )
      : { kind: "surface-fault", fault: sectionOutcome.fault };
  }
  const resolvedEntry = resolveFiledRecord(recordOutcome.filed, inputs.recordId);
  const listedFamily =
    resolvedEntry.kind === "one" ? resolvedEntry.record.family : undefined;
  const effectiveFamily = effectiveFamilyOf(inputs.familyTable, {
    path: sectionOutcome.section.note.location.label,
    headerFields: sectionOutcome.section.note.context.headerFields,
    ...(listedFamily === undefined ? {} : { listedFamily }),
  });
  const archetypeOutcome = composedArchetypeForPlan({
    headerFields: sectionOutcome.section.note.context.headerFields,
    family: effectiveFamily,
    table: inputs.archetypeTable,
    path: sectionOutcome.section.note.location.label,
    recordId: inputs.recordId,
    highestLevel: wikiHighestLevelOf(request.relationship),
  });
  if (!archetypeOutcome.ok) {
    return { kind: "precondition", message: archetypeOutcome.message };
  }
  const chapterLengthOutcome = selectRecordChapterLength({
    headerFields: sectionOutcome.section.note.context.headerFields,
    family: effectiveFamily,
  });
  if (chapterLengthOutcome.kind === "malformed") {
    return { kind: "precondition", message: chapterLengthOutcome.detail };
  }
  let weeklyLog: PlanWeeklyLog;
  if (request.weeklyLogMode === "return-problem") {
    const rawLog = readWeeklyLog(request.wikiRoot, {
      archetypeTable: archetypeTableStateOf(inputs.archetypeTable),
    });
    if (rawLog.kind === "unreadable" || rawLog.kind === "invalid") {
      return { kind: "weekly-log-problem", weeklyLog: rawLog };
    }
    weeklyLog = rawLog;
  } else {
    const weeklyLogOutcome = readWeeklyLogForPlan(request.wikiRoot, {
      archetypeTable: inputs.archetypeTable,
    });
    if (!weeklyLogOutcome.ok) {
      return { kind: "precondition", message: weeklyLogOutcome.message };
    }
    weeklyLog = weeklyLogOutcome.weeklyLog;
  }
  return {
    kind: "ok",
    context: buildPlanContext({
      inputs,
      access,
      filed: recordOutcome.filed,
      section: sectionOutcome.section,
      relationship: request.relationship,
      weeklyLog,
      effectiveFamily,
      composedArchetype: archetypeOutcome.composedArchetype,
      archetypes: archetypeOutcome.archetypes,
      archetypesFrom: archetypeOutcome.archetypesFrom,
      noteChapterLength:
        chapterLengthOutcome.kind === "selected"
          ? chapterLengthOutcome.value
          : null,
      noteLevel: archetypeOutcome.noteLevel,
    }),
  };
}

export async function preparePlanCommandContext(
  request: RelationshipPlanRequest,
): Promise<
  | { readonly kind: "ok"; readonly context: RelationshipPlanContext }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer
> {
  const prepared = await prepareRelationshipPlanContext(request);
  switch (prepared.kind) {
    case "ok":
    case "erasure-pending":
    case "below-floor":
      return prepared;
    case "precondition":
      return { kind: "refused", message: prepared.message };
    case "surface-fault":
      return {
        kind: "refused",
        message: surfaceRefusalMessage(prepared.fault),
      };
    case "weekly-log-problem":
      return {
        kind: "refused",
        message:
          "Weekly log cannot be used. Repair: run `family check` and fix the weekly-log finding before retrying.",
      };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}
