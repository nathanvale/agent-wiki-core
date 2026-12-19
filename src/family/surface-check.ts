import type { Family, FamilyTable } from "../family-table/rules.ts";
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
import type {
  NoteRead,
  NoteSurface,
  NoteSurfaceFactory,
  PrivacyLevel,
  RecordListEntry,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import { briefHeadingContextFor } from "../relationship/brief-headings/rules.ts";
import { wikiHighestLevelOf } from "../relationship/privacy/rules.ts";
import type { RelationshipRules } from "../relationship/rules.ts";
import type {
  WeeklyLogRow,
  WeeklyLogRowRecords,
} from "../relationship/weekly-log/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import { resolveOptionalItemStore } from "../shared/item-store/blocks.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import type { StoreRefusalInfo } from "../shared/item-store/store-refusals.ts";
import type { Finding } from "./rules.ts";
import { checkSurfaceRecordHeader } from "./surface-header-check.ts";
import {
  type StoreSectionIndex,
  familyNoteSurface,
  relationshipRuntimeOptionsOf,
} from "./surface-seal-check.ts";
import {
  checkRecordSections,
  findingForRefusedListEntry,
  readStoreIndexForSelection,
  sectionsForRecord,
  walkRelationshipOnlyFamilies,
} from "./surface-section-check.ts";
import { type ViewCheckContext, readViewCheckContext } from "./view-check.ts";
import type { WeeklyLogReadState } from "./weekly-log-check.ts";

type RelationshipCheckOption = {
  readonly sectionHeading: SectionHeading;
  readonly rules: RelationshipRules;
  readonly labelWords?: readonly string[];
  readonly highestLevel?: PrivacyLevel;
  readonly chapterLength?: "monthly" | "quarterly";
  readonly briefHeadings?: Readonly<Record<string, string>>;
  readonly calendar?: WikiCalendar;
};

export type SurfaceCheckOptions = {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly ingestion?: {
    readonly families: readonly string[];
    readonly sources?: Readonly<Record<string, unknown>>;
  };
  readonly relationship?: RelationshipCheckOption;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
  readonly logRowRecords?: WeeklyLogRowRecords;
  readonly weeklyLogRows?: readonly WeeklyLogRow[];
  readonly weeklyLogReadState?: WeeklyLogReadState;
};

type SurfaceRefusal = {
  readonly kind: "refused";
  readonly message: string;
  readonly storeRefusal?: StoreRefusalInfo;
};

type SurfaceCheckOutcome =
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly hasRelationshipSectionSeal: boolean;
    }
  | SurfaceRefusal;

type RemoteSurfaceCheckOutcome =
  | {
      readonly kind: "ok";
      readonly notes: number;
      readonly findings: readonly Finding[];
      readonly hasRelationshipSectionSeal: boolean;
    }
  | SurfaceRefusal;

export function resolveFamilyItemStore(
  cli: string,
  wikiRoot: string,
  options: SurfaceCheckOptions,
): ReturnType<typeof resolveOptionalItemStore> {
  if (options.ingestion === undefined) {
    return { kind: "none" };
  }
  return resolveOptionalItemStore({
    cli,
    environment: options.environment ?? {},
    wikiRoot,
    ...(options.suite === undefined ? {} : { suite: options.suite }),
  });
}

type SurfaceWalkConfig = {
  readonly surface: NoteSurface;
  readonly familiesByName: ReadonlyMap<string, Family>;
  readonly storeIndex: StoreSectionIndex;
  readonly commandOwnedSections: readonly SectionHeading[];
  readonly relationship?: RelationshipCheckOption;
  readonly logRowRecords?: WeeklyLogRowRecords;
  readonly archetypeTable?: ArchetypeTableRead;
  readonly viewContext: ViewCheckContext | null;
  readonly timeZone?: string;
  readonly onRecord?: (
    entry: Extract<RecordListEntry, { readonly kind: "record" }>,
    firstNote: NoteRead | null,
  ) => Promise<
    | { readonly kind: "ok"; readonly findings: readonly Finding[] }
    | { readonly kind: "refused"; readonly message: string }
  >;
};

function recordRelationshipRead(
  config: SurfaceWalkConfig,
  familyName: string,
  relationshipRead: SectionRead | null,
  findings: Finding[],
): void {
  if (config.relationship === undefined || relationshipRead === null) return;
  const { activeHeading } = briefHeadingContextFor({
    familyName,
    briefHeadings: config.relationship.briefHeadings,
  });
  const runtimeOptions = relationshipRuntimeOptionsOf({
    headerFields: relationshipRead.note.context.headerFields,
    logRowRecords: config.logRowRecords,
    archetypeTable: config.archetypeTable,
    family: config.familiesByName.get(familyName) ?? null,
    briefHeading: activeHeading,
  });
  findings.push(
    ...config.relationship
      .rules(relationshipRead, runtimeOptions)
      .map((finding) => ({ ...finding, check: "relationship" as const })),
  );
}

async function walkSurfaceRecord(
  config: SurfaceWalkConfig,
  commandOwnedSet: ReadonlySet<SectionHeading>,
  entry: Extract<RecordListEntry, { readonly kind: "record" }>,
): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly hasRelationshipSectionSeal: boolean;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const sections = sectionsForRecord(
    entry.recordId,
    config.storeIndex,
    config.commandOwnedSections,
  );
  const sectionOutcome = await checkRecordSections({
    surface: config.surface,
    recordId: entry.recordId,
    familyName: entry.family,
    family: config.familiesByName.get(entry.family) ?? null,
    sections,
    index: config.storeIndex,
    commandOwnedSet,
    relationshipHeading: config.relationship?.sectionHeading,
    ...(config.relationship?.briefHeadings === undefined
      ? {}
      : { briefHeadings: config.relationship.briefHeadings }),
    ...(config.archetypeTable === undefined
      ? {}
      : { archetypeTable: config.archetypeTable }),
    viewContext: config.viewContext,
    ...(config.timeZone === undefined ? {} : { timeZone: config.timeZone }),
  });
  if (sectionOutcome.kind === "refused") return sectionOutcome;
  const findings = [...sectionOutcome.findings];
  recordRelationshipRead(
    config,
    entry.family,
    sectionOutcome.relationshipRead,
    findings,
  );
  if (config.onRecord !== undefined) {
    const extraOutcome = await config.onRecord(entry, sectionOutcome.firstNote);
    if (extraOutcome.kind === "refused") return extraOutcome;
    findings.push(...extraOutcome.findings);
  }
  return {
    kind: "ok",
    findings,
    hasRelationshipSectionSeal: sectionOutcome.hasRelationshipSectionSeal,
  };
}

async function walkSurfaceRecords(
  config: SurfaceWalkConfig,
): Promise<RemoteSurfaceCheckOutcome> {
  const commandOwnedSet = new Set<SectionHeading>(config.commandOwnedSections);
  const findings: Finding[] = [];
  let notes = 0;
  let hasRelationshipSectionSeal = false;

  for await (const entry of config.surface.list()) {
    if (entry.kind === "refused") {
      const outcome = findingForRefusedListEntry(entry);
      if (outcome.kind === "refused") return outcome;
      findings.push(outcome.finding);
      continue;
    }
    notes += 1;
    const recordOutcome = await walkSurfaceRecord(
      config,
      commandOwnedSet,
      entry,
    );
    if (recordOutcome.kind === "refused") return recordOutcome;
    findings.push(...recordOutcome.findings);
    hasRelationshipSectionSeal ||= recordOutcome.hasRelationshipSectionSeal;
  }

  return { kind: "ok", notes, findings, hasRelationshipSectionSeal };
}

function extraRelationshipFamiliesFor(
  table: FamilyTable,
  options: SurfaceCheckOptions,
): readonly string[] {
  if (options.relationship === undefined || options.ingestion === undefined) {
    return [];
  }
  const covered = new Set(options.ingestion.families);
  return table.families
    .map((entry) => entry.family)
    .filter((family) => !covered.has(family));
}

type RunSurfaceCheckInput = {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly archetypeTable?: ArchetypeTableRead;
  readonly options: SurfaceCheckOptions;
  readonly skipWhenEmptyStore: boolean;
  readonly buildOnRecord?: (
    surface: NoteSurface,
  ) => SurfaceWalkConfig["onRecord"];
};

function viewContextForCheck(
  selection: ItemStoreSelection | null,
  wikiRoot: string,
  options: SurfaceCheckOptions,
): ViewCheckContext | null {
  if (options.ingestion === undefined || options.relationship === undefined) {
    return null;
  }
  return readViewCheckContext({
    selection,
    wikiRoot,
    ...(options.ingestion.sources === undefined
      ? {}
      : { ingestionSources: options.ingestion.sources }),
    ...(options.relationship.calendar === undefined
      ? {}
      : { calendar: options.relationship.calendar }),
    ...(options.weeklyLogRows === undefined
      ? {}
      : { weeklyLogRows: options.weeklyLogRows }),
    ...(options.weeklyLogReadState === undefined
      ? {}
      : { weeklyLogReadState: options.weeklyLogReadState }),
  });
}

function declaredTimeZoneOf(
  relationship: RelationshipCheckOption | undefined,
): string | undefined {
  return relationship?.calendar?.kind === "declared"
    ? relationship.calendar.timeZone
    : undefined;
}

function buildWalkConfig(input: {
  readonly surface: NoteSurface;
  readonly table: FamilyTable;
  readonly storeIndex: StoreSectionIndex;
  readonly selection: ItemStoreSelection | null;
  readonly wikiRoot: string;
  readonly options: SurfaceCheckOptions;
  readonly archetypeTable?: ArchetypeTableRead;
  readonly onRecord?: SurfaceWalkConfig["onRecord"];
}): SurfaceWalkConfig {
  const { options, archetypeTable, onRecord } = input;
  const timeZone = declaredTimeZoneOf(options.relationship);
  return {
    surface: input.surface,
    familiesByName: new Map<string, Family>(
      input.table.families.map((entry) => [entry.family, entry]),
    ),
    storeIndex: input.storeIndex,
    commandOwnedSections: options.commandOwnedSections ?? [],
    viewContext: viewContextForCheck(input.selection, input.wikiRoot, options),
    ...(timeZone === undefined ? {} : { timeZone }),
    ...(options.logRowRecords === undefined
      ? {}
      : { logRowRecords: options.logRowRecords }),
    ...(archetypeTable === undefined ? {} : { archetypeTable }),
    ...(options.relationship === undefined
      ? {}
      : { relationship: options.relationship }),
    ...(onRecord === undefined ? {} : { onRecord }),
  };
}

async function runExtraRelationshipFamilies(input: {
  readonly noteSurface: NoteSurfaceFactory;
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly options: SurfaceCheckOptions;
  readonly relationship: RelationshipCheckOption;
  readonly storeIndex: StoreSectionIndex;
  readonly archetypeTable?: ArchetypeTableRead;
  readonly viewContext: ViewCheckContext | null;
}): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly hasRelationshipSectionSeal: boolean;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  return walkRelationshipOnlyFamilies({
    noteSurface: input.noteSurface,
    wikiRoot: input.wikiRoot,
    table: input.table,
    families: extraRelationshipFamiliesFor(input.table, input.options),
    sectionHeading: input.relationship.sectionHeading,
    rules: input.relationship.rules,
    storeIndex: input.storeIndex,
    viewContext: input.viewContext,
    ...(input.options.logRowRecords === undefined
      ? {}
      : { logRowRecords: input.options.logRowRecords }),
    ...(input.archetypeTable === undefined
      ? {}
      : { archetypeTable: input.archetypeTable }),
    ...(input.relationship.briefHeadings === undefined
      ? {}
      : { briefHeadings: input.relationship.briefHeadings }),
  });
}

async function runSurfaceCheck(
  input: RunSurfaceCheckInput,
): Promise<RemoteSurfaceCheckOutcome> {
  const { cli, wikiRoot, table, options } = input;
  const noteSurface = options.noteSurface;
  if (noteSurface === undefined) {
    return {
      kind: "ok",
      notes: 0,
      findings: [],
      hasRelationshipSectionSeal: false,
    };
  }
  const store = readStoreIndexForSelection(
    resolveFamilyItemStore(cli, wikiRoot, options),
  );
  if (store.kind === "refused") return store;
  const commandOwnedSections = options.commandOwnedSections ?? [];
  if (
    input.skipWhenEmptyStore &&
    store.index.sectionsByRecord.size === 0 &&
    commandOwnedSections.length === 0
  ) {
    return {
      kind: "ok",
      notes: 0,
      findings: [],
      hasRelationshipSectionSeal: false,
    };
  }
  const surface = familyNoteSurface({
    noteSurface,
    wikiRoot,
    table,
    ...(options.ingestion === undefined
      ? {}
      : { enabledFamilies: options.ingestion.families }),
  });
  const onRecord = input.buildOnRecord?.(surface);
  const walkConfig = buildWalkConfig({
    surface,
    table,
    storeIndex: store.index,
    selection: store.selection,
    wikiRoot,
    options,
    ...(input.archetypeTable === undefined
      ? {}
      : { archetypeTable: input.archetypeTable }),
    ...(onRecord === undefined ? {} : { onRecord }),
  });
  const outcome = await walkSurfaceRecords(walkConfig);
  if (outcome.kind === "refused" || options.relationship === undefined) {
    return outcome;
  }
  const extraOutcome = await runExtraRelationshipFamilies({
    noteSurface,
    wikiRoot,
    table,
    options,
    relationship: options.relationship,
    storeIndex: store.index,
    viewContext: walkConfig.viewContext,
    ...(input.archetypeTable === undefined
      ? {}
      : { archetypeTable: input.archetypeTable }),
  });
  if (extraOutcome.kind === "refused") return extraOutcome;
  return {
    kind: "ok",
    notes: outcome.notes,
    findings: [...outcome.findings, ...extraOutcome.findings],
    hasRelationshipSectionSeal:
      outcome.hasRelationshipSectionSeal ||
      extraOutcome.hasRelationshipSectionSeal,
  };
}

export async function surfaceCheckFindings(
  cli: string,
  wikiRoot: string,
  table: FamilyTable,
  options: SurfaceCheckOptions,
  archetypeTable?: ArchetypeTableRead,
): Promise<SurfaceCheckOutcome> {
  if (options.ingestion === undefined && options.relationship === undefined) {
    return { kind: "ok", findings: [], hasRelationshipSectionSeal: false };
  }
  const outcome = await runSurfaceCheck({
    cli,
    wikiRoot,
    table,
    ...(archetypeTable === undefined ? {} : { archetypeTable }),
    options,
    skipWhenEmptyStore: true,
  });
  return outcome.kind === "refused"
    ? outcome
    : {
        kind: "ok",
        findings: outcome.findings,
        hasRelationshipSectionSeal: outcome.hasRelationshipSectionSeal,
      };
}

export async function surfaceRecordsCheckFindings(
  cli: string,
  wikiRoot: string,
  table: FamilyTable,
  archetypeTable: ArchetypeTableRead,
  options: SurfaceCheckOptions,
): Promise<RemoteSurfaceCheckOutcome> {
  const familiesByName = new Map<string, Family>(
    table.families.map((entry) => [entry.family, entry]),
  );
  const reservedFamilies = new Set<string>(
    Object.values(table.reservedFamilies),
  );
  return runSurfaceCheck({
    cli,
    wikiRoot,
    table,
    archetypeTable,
    options,
    skipWhenEmptyStore: false,
    buildOnRecord: (surface) => (entry, firstNote) =>
      checkSurfaceRecordHeader({
        surface,
        entry,
        familiesByName,
        reservedFamilies,
        archetypeTable,
        highestLevel: wikiHighestLevelOf(options.relationship),
        firstNote,
      }),
  });
}
