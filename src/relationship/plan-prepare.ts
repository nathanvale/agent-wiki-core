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
import type { PeopleListRow } from "../shared/item-store/people-list.ts";
import type { ReopenRequest } from "../shared/item-store/reopen-requests/rules.ts";
import {
  type StoreRefusalAnswer,
  storeRefusalFromFault,
} from "../shared/item-store/store-refusals.ts";
import { type LocalDay, localDayOf } from "../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { sealOfBlock } from "../shared/section-seals.ts";
import type { PlanWeeklyLog } from "../shared/weekly-log.ts";
import type { ComposedArchetype } from "./archetypes/composed/rules.ts";
import {
  type ArchetypeSelectionSource,
  effectiveChapterLengthFor,
} from "./archetypes/selection/rules.ts";
import type {
  ArchetypeChapterLength,
  ArchetypeName,
  ArchetypeTable,
} from "./archetypes/table/rules.ts";
import { briefHeadingContextFor } from "./brief-headings/rules.ts";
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
  resolveItemsAndHeldLocators,
  resolveNotePlanArchetypes,
  resolveRecordForPlan,
} from "./plan-store.ts";

export { resolveRecordForPlan };
import {
  type PlanInputs,
  type PlanInputsRefusal,
  mapStoreRefusal,
  readPlanInputs,
  readReopenRequestsForPlan,
  readWeeklyLogForContext,
} from "./plan-prepare/inputs.ts";
import { parseRelationshipSection } from "./section/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";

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
  readonly suite?: SuiteFolder;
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
  readonly reopenRequests: readonly ReopenRequest[];
  readonly familyTable: FamilyTable | null;
  readonly effectiveFamily: Family | null;
  readonly archetypeTable: ArchetypeTable | null;
  readonly composedArchetype: ComposedArchetype | null;
  readonly archetypes: readonly ArchetypeName[];
  readonly archetypesFrom: ArchetypeSelectionSource;
  readonly noteLevel: PrivacyLevel;
  readonly briefHeading: string;
};

type RelationshipPlanContextOutcome =
  | { readonly kind: "ok"; readonly context: RelationshipPlanContext }
  | { readonly kind: "surface-fault"; readonly fault: SurfaceFault }
  | PlanInputsRefusal;

type RecordPlanInputs = PlanInputs & {
  readonly recordId: RecordId;
  readonly draftText?: string;
};

function buildPlanContext(input: {
  readonly inputs: RecordPlanInputs;
  readonly access: SectionAccess;
  readonly filed: FiledRecords;
  readonly section: SectionRead;
  readonly relationship: RelationshipSettings;
  readonly weeklyLog: PlanWeeklyLog;
  readonly reopenRequests: readonly ReopenRequest[];
  readonly effectiveFamily: Family | null;
  readonly composedArchetype: ComposedArchetype | null;
  readonly archetypes: readonly ArchetypeName[];
  readonly archetypesFrom: ArchetypeSelectionSource;
  readonly noteChapterLength: ArchetypeChapterLength | null;
  readonly noteLevel: PrivacyLevel;
  readonly listedFamily: string;
}): RelationshipPlanContext {
  const {
    inputs,
    access,
    filed,
    section,
    relationship,
    weeklyLog,
    reopenRequests,
    effectiveFamily,
    composedArchetype,
    archetypes,
    archetypesFrom,
    noteChapterLength,
    noteLevel,
    listedFamily,
  } = input;
  const { activeHeading: briefHeading } = briefHeadingContextFor({
    briefHeadings: relationship.briefHeadings,
    familyName: effectiveFamily?.family ?? listedFamily,
  });
  const parsedSection = parseRelationshipSection(
    section,
    relationship.sectionHeading,
    { sealOf: sealOfBlock, briefHeading },
  );
  const approvedChapters = approvedChaptersOf(parsedSection, section.leftNote);
  const latestApproved = lastApprovedChapter(parsedSection, section.leftNote);
  const today = localDayOf(inputs.now, inputs.timeZone);
  const plan = planChapterWindow({
    today,
    timeZone: inputs.timeZone,
    chapterLength: effectiveChapterLengthFor({
      noteChapterLength,
      composedChapterLength: composedArchetype?.chapterLength,
      settingsChapterLength: relationship.chapterLength,
    }),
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
    reopenRequests,
    familyTable: inputs.familyTable,
    effectiveFamily,
    archetypeTable: inputs.archetypeTable,
    composedArchetype,
    archetypes,
    archetypesFrom,
    noteLevel,
    briefHeading,
  };
}

export async function relationshipPlanContextFor(input: {
  readonly request: Pick<
    RelationshipPlanRequest,
    "relationship" | "readSection"
  >;
  readonly inputs: RecordPlanInputs;
  readonly weeklyLog: () => ReturnType<typeof readWeeklyLogForContext>;
  readonly reopenRequests?: readonly ReopenRequest[];
  readonly access: SectionAccess;
  readonly filed: FiledRecords;
  readonly listedFamily: string;
  readonly readOptions?: ReadOptions;
}): Promise<RelationshipPlanContextOutcome> {
  const { request, inputs } = input;
  const sectionOutcome = await request.readSection(
    input.access,
    inputs.recordId,
    request.relationship.sectionHeading,
    input.readOptions,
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
  const noteConfig = resolveNotePlanArchetypes({
    recordId: inputs.recordId,
    filed: input.filed,
    section: sectionOutcome.section,
    familyTable: inputs.familyTable,
    archetypeTable: inputs.archetypeTable,
    relationship: request.relationship,
  });
  if (!noteConfig.ok) {
    return { kind: "precondition", message: noteConfig.message };
  }
  const weeklyLogResult = input.weeklyLog();
  if (!weeklyLogResult.ok) return weeklyLogResult.outcome;
  return {
    kind: "ok",
    context: buildPlanContext({
      inputs,
      access: input.access,
      filed: input.filed,
      section: sectionOutcome.section,
      relationship: request.relationship,
      weeklyLog: weeklyLogResult.weeklyLog,
      reopenRequests: input.reopenRequests ?? [],
      listedFamily: input.listedFamily,
      ...noteConfig,
    }),
  };
}

function recordHeadOf(request: RelationshipPlanRequest):
  | {
      readonly ok: true;
      readonly recordId: RecordId;
      readonly draftText?: string;
    }
  | { readonly ok: false; readonly message: string } {
  const recordId = request.rawRecordId.trim();
  if (recordId === "") {
    return {
      ok: false,
      message: refusalLine({
        problem: "Record ID cannot be blank.",
        repair:
          "pass --record a non-empty record_id and run the command again.",
      }),
    };
  }
  if (request.draftMode.kind !== "audit-draft") return { ok: true, recordId };
  const draftRead = readDraftUtf8File(
    request.draftMode.draftPath,
    draftLimitBytes,
    request.draftMode.rejectBom === true ? { rejectBom: true } : undefined,
  );
  return draftRead.ok
    ? { ok: true, recordId, draftText: draftRead.text }
    : { ok: false, message: draftRead.message };
}

export async function prepareRelationshipPlanContext(
  request: RelationshipPlanRequest,
): Promise<RelationshipPlanContextOutcome> {
  const head = recordHeadOf(request);
  if (!head.ok) return { kind: "precondition", message: head.message };
  const loaded = readPlanInputs(request);
  if (!loaded.ok) return loaded.outcome;
  const reopenOutcome = readReopenRequestsForPlan({
    selection: loaded.value.store.selection,
    recordId: head.recordId,
  });
  if (!reopenOutcome.ok) return reopenOutcome.outcome;
  const inputs: RecordPlanInputs = {
    ...loaded.value,
    recordId: head.recordId,
    ...(head.draftText === undefined ? {} : { draftText: head.draftText }),
  };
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
  return relationshipPlanContextFor({
    request,
    inputs,
    weeklyLog: () => readWeeklyLogForContext(request, inputs.archetypeTable),
    reopenRequests: reopenOutcome.reopenRequests,
    access,
    filed: recordOutcome.filed,
    listedFamily: recordOutcome.listedFamily,
  });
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
        message: refusalLine({
          problem: "Weekly log cannot be used.",
          repair:
            "run `family check --wiki <root>` and fix the weekly-log finding before retrying.",
        }),
      };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}
