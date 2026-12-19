import type { Family, FamilyTable } from "../family-table/rules.ts";
import { initialStoreEpoch } from "../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../ingestion/batch/rules.ts";
import type {
  PrivacyLevel,
  RecordId,
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../note-surface/rules.ts";
import {
  familyFieldNamesOf,
  readArchetypeTable,
  readFamilyTable,
} from "../shared/family-table.ts";
import { resolveRequiredItemStore } from "../shared/item-store/blocks.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import { resolveItemSubjects } from "../shared/item-store/item-subject.ts";
import type { PeopleListRow } from "../shared/item-store/people-list.ts";
import {
  type EventTimeItem,
  type ItemStoreContents,
  eventTimeCurrentItems,
  readItemStore,
} from "../shared/item-store/read.ts";
import {
  locatorEligibleStateOf,
  recordLocatorStatesOf,
} from "../shared/item-store/retractions.ts";
import type { StoreRefusalInfo } from "../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";
import {
  type ComposedArchetype,
  composedArchetypeForPlan,
} from "./archetypes/composed/rules.ts";
import {
  type ArchetypeSelectionSource,
  effectiveFamilyOf,
  selectRecordChapterLength,
} from "./archetypes/selection/rules.ts";
import type {
  ArchetypeChapterLength,
  ArchetypeName,
  ArchetypeTable,
} from "./archetypes/table/rules.ts";
import { wikiHighestLevelOf } from "./privacy/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";
import { hasRepair, refusalLine } from "../shared/refusal-line.ts";

export type LoadedPlanStore = {
  readonly selection: ItemStoreSelection;
  readonly storeId: string;
  readonly storePath: string;
  readonly storeEpoch: StoreEpoch;
  readonly items: ItemStoreContents["items"];
  readonly coverage: ItemStoreContents["coverage"];
  readonly readThrough: number;
};

export type ResolvedStoredItem = EventTimeItem & {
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
  readonly suite?: SuiteFolder;
  readonly wikiRoot: string;
  readonly scheduledSources: ReadonlySet<string>;
  readonly readOnly?: boolean;
}): StoreReadOutcome {
  const resolved = resolveRequiredItemStore({
    cli: input.cli,
    environment: input.environment,
    ...(input.suite === undefined ? {} : { suite: input.suite }),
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
    selection: resolved.selection,
    storeId: resolved.selection.storeId,
    storePath: resolved.selection.path,
    storeEpoch: value?.storeEpoch ?? initialStoreEpoch,
    items: value?.items ?? [],
    coverage: value?.coverage ?? [],
    readThrough: value?.readThrough ?? 0,
  };
}

function resolvedItemsOf(
  items: ItemStoreContents["items"],
  peopleListRows: readonly PeopleListRow[],
): readonly ResolvedStoredItem[] {
  const resolvedItems: ResolvedStoredItem[] = [];
  for (const { item, resolution } of resolveItemSubjects(
    eventTimeCurrentItems(items),
    peopleListRows,
  )) {
    if (resolution.kind === "named" || resolution.kind === "linked") {
      resolvedItems.push({ ...item, record: resolution.record });
    }
  }
  return resolvedItems;
}

function eligibleOf(
  resolvedItems: readonly ResolvedStoredItem[],
): readonly ResolvedStoredItem[] {
  return resolvedItems.filter((item) => item.eligibility === "eligible");
}

export function eligibleItemsOf(
  items: ItemStoreContents["items"],
  peopleListRows: readonly PeopleListRow[],
): readonly ResolvedStoredItem[] {
  return eligibleOf(resolvedItemsOf(items, peopleListRows));
}

export function resolveItemsAndHeldLocators(
  items: ItemStoreContents["items"],
  peopleListRows: readonly PeopleListRow[],
  recordId: RecordId,
): {
  readonly eligibleItems: readonly ResolvedStoredItem[];
  readonly heldSourceLocators: ReadonlySet<string>;
} {
  const resolvedItems = resolvedItemsOf(items, peopleListRows);
  const undatedRecordLocators = items.flatMap((item) =>
    item.eventTime.kind === "undated" && item.subject.kind === "record"
      ? [
          {
            record: item.subject.record,
            locator: item.locator,
            eligibility: item.eligibility,
          },
        ]
      : [],
  );
  const locatorStates = recordLocatorStatesOf(
    [...resolvedItems, ...undatedRecordLocators],
    recordId,
  );
  const heldSourceLocators = new Set<string>();
  for (const locator of locatorStates.keys()) {
    if (locatorEligibleStateOf(locatorStates, locator) === "eligible") {
      heldSourceLocators.add(locator);
    }
  }
  return {
    eligibleItems: eligibleOf(resolvedItems),
    heldSourceLocators,
  };
}

export type FiledRecords = Pick<
  Extract<
    Awaited<ReturnType<typeof filedRecords>>,
    { readonly ok: true }
  >["filed"],
  "records" | "shared" | "refused"
>;

type RecordResolutionOutcome =
  | {
      readonly kind: "ok";
      readonly filed: FiledRecords;
      readonly listedFamily: string;
    }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "unavailable"; readonly fault: SurfaceFault };

function surfaceRecordFault(fault: SurfaceFault): RecordResolutionOutcome {
  return fault.kind === "unavailable"
    ? { kind: "unavailable", fault }
    : { kind: "refused", message: surfaceRefusalMessage(fault) };
}

export async function resolveRecordForPlan(
  access: SectionAccess,
  recordId: string,
  families: readonly string[],
): Promise<RecordResolutionOutcome> {
  const listed = await filedRecords(access.surface);
  if (!listed.ok) return surfaceRecordFault(listed.fault);
  const resolution = resolveFiledRecord(listed.filed, recordId);
  if (resolution.kind === "one") {
    return {
      kind: "ok",
      filed: listed.filed,
      listedFamily: resolution.record.family,
    };
  }
  if (resolution.kind === "refused") {
    return surfaceRecordFault(resolution.fault);
  }
  const message =
    resolution.kind === "shared"
      ? refusalLine({
          problem: `Record "${recordId}" is shared by more than one filed record.`,
          repair:
            "give each filed record a unique record_id, then run the command again.",
        })
      : refusalLine({
          problem: `Record "${recordId}" was not found among filed records of enabled families (${families.join(", ")}).`,
          repair:
            "pass --record the record_id of one filed record in an enabled family and run the command again.",
        });
  return { kind: "refused", message };
}

export function readPlanTables(
  wikiRoot: string,
  options: { readonly reservedHeadings?: ReadonlySet<string> } = {},
):
  | {
      readonly ok: true;
      readonly familyTable: FamilyTable | null;
      readonly archetypeTable: ArchetypeTable | null;
    }
  | { readonly ok: false; readonly message: string } {
  const familyTableOutcome = readFamilyTable(wikiRoot);
  if (
    !familyTableOutcome.ok &&
    familyTableOutcome.detail !== "File does not exist."
  ) {
    const problem = `${familyTableOutcome.path}: ${familyTableOutcome.detail}`;
    return {
      ok: false,
      message: hasRepair(familyTableOutcome.detail)
        ? problem
        : refusalLine({
            problem,
            repair: `Fix ${familyTableOutcome.path} and run again.`,
          }),
    };
  }
  const familyTable = familyTableOutcome.ok ? familyTableOutcome.table : null;
  const archetypeOutcome = readArchetypeTable(wikiRoot, {
    ...(familyTable !== null
      ? { familyFieldNames: familyFieldNamesOf(familyTable) }
      : {}),
    ...(options.reservedHeadings === undefined
      ? {}
      : { reservedHeadings: options.reservedHeadings }),
  });
  if (archetypeOutcome.kind === "invalid") {
    return {
      ok: false,
      message: refusalLine({
        problem: `Archetype table archetypes.json is invalid (${archetypeOutcome.findings[0].detail}).`,
        repair:
          "fix archetypes.json and run family check --wiki <root> before retrying.",
      }),
    };
  }
  return {
    ok: true,
    familyTable,
    archetypeTable:
      archetypeOutcome.kind === "valid" ? archetypeOutcome.table : null,
  };
}

export function resolveNotePlanArchetypes(input: {
  readonly recordId: RecordId;
  readonly filed: FiledRecords;
  readonly section: SectionRead;
  readonly familyTable: FamilyTable | null;
  readonly archetypeTable: ArchetypeTable | null;
  readonly relationship: RelationshipSettings;
}):
  | {
      readonly ok: true;
      readonly effectiveFamily: Family | null;
      readonly composedArchetype: ComposedArchetype | null;
      readonly archetypes: readonly ArchetypeName[];
      readonly archetypesFrom: ArchetypeSelectionSource;
      readonly noteChapterLength: ArchetypeChapterLength | null;
      readonly noteLevel: PrivacyLevel;
    }
  | { readonly ok: false; readonly message: string } {
  const {
    recordId,
    filed,
    section,
    familyTable,
    archetypeTable,
    relationship,
  } = input;
  const resolvedEntry = resolveFiledRecord(filed, recordId);
  const listedFamily =
    resolvedEntry.kind === "one" ? resolvedEntry.record.family : undefined;
  const resolvedFamily = effectiveFamilyOf(familyTable, {
    path: section.note.location.label,
    headerFields: section.note.context.headerFields,
    ...(listedFamily === undefined ? {} : { listedFamily }),
  });
  if (resolvedFamily.kind === "unknown-family") {
    return { ok: false, message: resolvedFamily.detail };
  }
  const effectiveFamily = resolvedFamily.family;
  const archetypeOutcome = composedArchetypeForPlan({
    headerFields: section.note.context.headerFields,
    family: effectiveFamily,
    table: archetypeTable,
    path: section.note.location.label,
    recordId,
    highestLevel: wikiHighestLevelOf(relationship),
  });
  if (!archetypeOutcome.ok) return archetypeOutcome;
  const chapterLengthOutcome = selectRecordChapterLength({
    headerFields: section.note.context.headerFields,
    family: effectiveFamily,
  });
  if (chapterLengthOutcome.kind === "malformed") {
    return { ok: false, message: chapterLengthOutcome.detail };
  }
  return {
    ok: true,
    effectiveFamily,
    composedArchetype: archetypeOutcome.composedArchetype,
    archetypes: archetypeOutcome.archetypes,
    archetypesFrom: archetypeOutcome.archetypesFrom,
    noteChapterLength:
      chapterLengthOutcome.kind === "selected"
        ? chapterLengthOutcome.value
        : null,
    noteLevel: archetypeOutcome.noteLevel,
  };
}
