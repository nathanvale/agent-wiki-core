import type { Family, FamilyTable } from "../family-table/rules.ts";
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
import type {
  NoteRead,
  NoteSurface,
  NoteSurfaceFactory,
  PrivacyLevel,
  RecordId,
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
import {
  readAllSectionStoreState,
  resolveOptionalItemStore,
} from "../shared/item-store/blocks.ts";
import type {
  AllSectionStoreState,
  StoredBlockEntry,
  StoredPendingPublication,
} from "../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import type { StoreRefusalInfo } from "../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import type { Finding } from "./rules.ts";
import { checkSurfaceRecordHeader } from "./surface-header-check.ts";
import {
  type StoreSectionIndex,
  familyNoteSurface,
  relationshipRuntimeOptionsOf,
  sectionKey,
  walkRelationshipOnlyFamilies,
} from "./surface-seal-check.ts";
import { checkRecordSections } from "./surface-section-check.ts";
import { type ViewCheckContext, readViewCheckContext } from "./view-check.ts";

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
  readonly ingestion?: {
    readonly families: readonly string[];
    readonly sources?: Readonly<Record<string, unknown>>;
  };
  readonly relationship?: RelationshipCheckOption;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
  readonly logRowRecords?: WeeklyLogRowRecords;
  readonly weeklyLogRows?: readonly WeeklyLogRow[];
};

type SurfaceRefusal = {
  readonly kind: "refused";
  readonly message: string;
  readonly storeRefusal?: StoreRefusalInfo;
};

type SurfaceCheckOutcome =
  | { readonly kind: "ok"; readonly findings: readonly Finding[] }
  | SurfaceRefusal;

type RemoteSurfaceCheckOutcome =
  | {
      readonly kind: "ok";
      readonly notes: number;
      readonly findings: readonly Finding[];
    }
  | SurfaceRefusal;

function indexStoreState(state: AllSectionStoreState): StoreSectionIndex {
  const entriesBySection = new Map<string, StoredBlockEntry[]>();
  const pendingBySection = new Map<string, StoredPendingPublication>();
  const sectionsByRecord = new Map<RecordId, Set<SectionHeading>>();

  const trackSection = (recordId: RecordId, section: SectionHeading): void => {
    const sections = sectionsByRecord.get(recordId) ?? new Set();
    sections.add(section);
    sectionsByRecord.set(recordId, sections);
  };

  for (const entry of state.entries) {
    const key = sectionKey(entry.recordId, entry.section);
    const list = entriesBySection.get(key) ?? [];
    list.push(entry);
    entriesBySection.set(key, list);
    trackSection(entry.recordId, entry.section);
  }
  for (const pending of state.pendingPublications) {
    pendingBySection.set(
      sectionKey(pending.recordId, pending.section),
      pending,
    );
    trackSection(pending.recordId, pending.section);
  }
  return { entriesBySection, pendingBySection, sectionsByRecord };
}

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
  });
}

function loadStoreIndex(
  cli: string,
  wikiRoot: string,
  options: SurfaceCheckOptions,
):
  | {
      readonly kind: "ok";
      readonly index: StoreSectionIndex;
      readonly selection: ItemStoreSelection | null;
    }
  | SurfaceRefusal {
  const empty: StoreSectionIndex = {
    entriesBySection: new Map(),
    pendingBySection: new Map(),
    sectionsByRecord: new Map(),
  };
  const resolved = resolveFamilyItemStore(cli, wikiRoot, options);
  if (resolved.kind === "refused") {
    return { kind: "refused", message: resolved.message };
  }
  if (resolved.kind === "none") {
    return { kind: "ok", index: empty, selection: null };
  }
  const storeOutcome = readAllSectionStoreState(resolved.selection);
  if (storeOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: storeOutcome.message,
      storeRefusal: storeOutcome,
    };
  }
  if (storeOutcome.kind === "missing") {
    return { kind: "ok", index: empty, selection: resolved.selection };
  }
  return {
    kind: "ok",
    index: indexStoreState(storeOutcome.value),
    selection: resolved.selection,
  };
}

function sectionsForRecord(
  recordId: RecordId,
  index: StoreSectionIndex,
  commandOwnedSections: readonly SectionHeading[],
): readonly SectionHeading[] {
  const sections = new Set<SectionHeading>();
  for (const section of index.sectionsByRecord.get(recordId) ?? []) {
    sections.add(section);
  }
  for (const section of commandOwnedSections) {
    sections.add(section);
  }
  return [...sections];
}

function findingForRefusedListEntry(
  entry: Extract<RecordListEntry, { readonly kind: "refused" }>,
):
  | { readonly kind: "finding"; readonly finding: Finding }
  | { readonly kind: "refused"; readonly message: string } {
  if (entry.recordId !== null && entry.fault.kind === "ambiguous-record") {
    return {
      kind: "finding",
      finding: {
        path: entry.recordId,
        check: "surface",
        kind: "record-shared",
        detail: entry.fault.repair,
      },
    };
  }
  return {
    kind: "refused",
    message: surfaceRefusalMessage(entry.fault),
  };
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
  | { readonly kind: "ok"; readonly findings: readonly Finding[] }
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
  return { kind: "ok", findings };
}

async function walkSurfaceRecords(
  config: SurfaceWalkConfig,
): Promise<RemoteSurfaceCheckOutcome> {
  const commandOwnedSet = new Set<SectionHeading>(config.commandOwnedSections);
  const findings: Finding[] = [];
  let notes = 0;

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
  }

  return { kind: "ok", notes, findings };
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
  });
}

async function runSurfaceCheck(
  input: RunSurfaceCheckInput,
): Promise<RemoteSurfaceCheckOutcome> {
  const { cli, wikiRoot, table, options } = input;
  if (options.noteSurface === undefined) {
    return { kind: "ok", notes: 0, findings: [] };
  }
  const store = loadStoreIndex(cli, wikiRoot, options);
  if (store.kind === "refused") {
    return store;
  }
  const commandOwnedSections = options.commandOwnedSections ?? [];
  if (
    input.skipWhenEmptyStore &&
    store.index.sectionsByRecord.size === 0 &&
    commandOwnedSections.length === 0
  ) {
    return { kind: "ok", notes: 0, findings: [] };
  }
  const surface = familyNoteSurface({
    noteSurface: options.noteSurface,
    wikiRoot,
    table,
    ...(options.ingestion === undefined
      ? {}
      : { enabledFamilies: options.ingestion.families }),
  });
  const familiesByName = new Map<string, Family>(
    table.families.map((entry) => [entry.family, entry]),
  );
  const onRecord = input.buildOnRecord?.(surface);
  const shared = {
    ...(options.logRowRecords === undefined
      ? {}
      : { logRowRecords: options.logRowRecords }),
    ...(input.archetypeTable === undefined
      ? {}
      : { archetypeTable: input.archetypeTable }),
  };
  const viewContext = viewContextForCheck(store.selection, wikiRoot, options);
  const timeZone =
    options.relationship?.calendar?.kind === "declared"
      ? options.relationship.calendar.timeZone
      : undefined;
  const outcome = await walkSurfaceRecords({
    surface,
    familiesByName,
    storeIndex: store.index,
    commandOwnedSections,
    viewContext,
    ...(timeZone === undefined ? {} : { timeZone }),
    ...shared,
    ...(options.relationship === undefined
      ? {}
      : { relationship: options.relationship }),
    ...(onRecord === undefined ? {} : { onRecord }),
  });
  if (outcome.kind === "refused" || options.relationship === undefined) {
    return outcome;
  }
  const extraOutcome = await walkRelationshipOnlyFamilies({
    noteSurface: options.noteSurface,
    wikiRoot,
    table,
    families: extraRelationshipFamiliesFor(table, options),
    sectionHeading: options.relationship.sectionHeading,
    rules: options.relationship.rules,
    storeIndex: store.index,
    ...shared,
    ...(options.relationship.briefHeadings === undefined
      ? {}
      : { briefHeadings: options.relationship.briefHeadings }),
  });
  if (extraOutcome.kind === "refused") {
    return extraOutcome;
  }
  return {
    kind: "ok",
    notes: outcome.notes,
    findings: [...outcome.findings, ...extraOutcome.findings],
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
    return { kind: "ok", findings: [] };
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
    : { kind: "ok", findings: outcome.findings };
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
