import type { Family, FamilyTable } from "../family-table/rules.ts";
import type { ArchetypeExtrasTable } from "../note-contract/archetypes/rules.ts";
import type {
  NoteRead,
  NoteSurface,
  NoteSurfaceFactory,
  RecordId,
  RecordListEntry,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import type { RelationshipRules } from "../relationship/rules.ts";
import {
  readAllSectionStoreState,
  resolveOptionalItemStore,
} from "../shared/item-store/blocks.ts";
import type {
  AllSectionStoreState,
  StoredBlockEntry,
  StoredPendingPublication,
} from "../shared/item-store/blocks.ts";
import type { StoreRefusalInfo } from "../shared/item-store/store-refusals.ts";
import { settleFor, entriesAfterSettle } from "../shared/section-settle.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { matchLiveBlocksToEntries } from "../shared/section-seals.ts";
import type { Finding } from "./rules.ts";
import { checkSurfaceRecordHeader } from "./surface-header-check.ts";
import {
  sealFindingsForSection,
  surfaceFindingsForSection,
} from "./surface-seal-check.ts";

type RelationshipCheckOption = {
  readonly sectionHeading: SectionHeading;
  readonly rules: RelationshipRules;
};

export type SurfaceCheckOptions = {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly ingestion?: { readonly families: readonly string[] };
  readonly relationship?: RelationshipCheckOption;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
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

type StoreSectionIndex = {
  readonly entriesBySection: ReadonlyMap<string, readonly StoredBlockEntry[]>;
  readonly pendingBySection: ReadonlyMap<string, StoredPendingPublication>;
  readonly sectionsByRecord: ReadonlyMap<RecordId, ReadonlySet<SectionHeading>>;
};

function sectionKey(recordId: RecordId, section: SectionHeading): string {
  return `${recordId}\0${section}`;
}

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
  return resolveOptionalItemStore(
    cli,
    options.environment ?? {},
    wikiRoot,
    false,
  );
}

function loadStoreIndex(
  cli: string,
  wikiRoot: string,
  options: SurfaceCheckOptions,
): { readonly kind: "ok"; readonly index: StoreSectionIndex } | SurfaceRefusal {
  const empty: StoreSectionIndex = {
    entriesBySection: new Map(),
    pendingBySection: new Map(),
    sectionsByRecord: new Map(),
  };
  const resolved = resolveFamilyItemStore(cli, wikiRoot, options);
  if (resolved.kind === "refused") {
    return { kind: "refused", message: resolved.message };
  }
  if (resolved.kind === "none") return { kind: "ok", index: empty };
  const storeOutcome = readAllSectionStoreState(resolved.selection);
  if (storeOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: storeOutcome.message,
      storeRefusal: storeOutcome,
    };
  }
  if (storeOutcome.kind === "missing") return { kind: "ok", index: empty };
  if (storeOutcome.kind === "epoch-stale") {
    return {
      kind: "refused",
      message: `The item store epoch is ${String(storeOutcome.storeEpoch)}.`,
    };
  }
  return { kind: "ok", index: indexStoreState(storeOutcome.value) };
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

async function checkRecordSections(
  surface: NoteSurface,
  recordId: RecordId,
  sections: readonly SectionHeading[],
  index: StoreSectionIndex,
  commandOwnedSet: ReadonlySet<SectionHeading>,
  relationshipHeading: SectionHeading | undefined,
): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly firstNote: NoteRead | null;
      readonly relationshipRead: SectionRead | null;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const findings: Finding[] = [];
  let firstNote: NoteRead | null = null;
  let relationshipRead: SectionRead | null = null;
  for (const section of sections) {
    const readOutcome = await surface.read(recordId, section);
    if (readOutcome.kind === "refused") {
      return {
        kind: "refused",
        message: surfaceRefusalMessage(readOutcome.fault),
      };
    }
    firstNote ??= readOutcome.note;
    const key = sectionKey(recordId, section);
    const decision = await settleFor(
      surface,
      index.pendingBySection.get(key) ?? null,
    );
    const matched = matchLiveBlocksToEntries(
      readOutcome.note.blocks,
      entriesAfterSettle(index.entriesBySection.get(key) ?? [], decision),
    );
    findings.push(
      ...sealFindingsForSection(
        readOutcome.note,
        matched.matched,
        matched.missing,
      ),
    );
    if (commandOwnedSet.has(section)) {
      findings.push(
        ...surfaceFindingsForSection(readOutcome.note, matched.matched),
      );
    }
    if (relationshipHeading !== undefined && section === relationshipHeading) {
      relationshipRead = {
        note: readOutcome.note,
        entries: matched.entriesByKey,
        leftNote: matched.leftNote,
        pending: null,
      };
    }
  }
  return { kind: "ok", findings, firstNote, relationshipRead };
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
  readonly storeIndex: StoreSectionIndex;
  readonly commandOwnedSections: readonly SectionHeading[];
  readonly relationship?: RelationshipCheckOption;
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
  relationshipRead: SectionRead | null,
  findings: Finding[],
): void {
  if (config.relationship === undefined || relationshipRead === null) return;
  findings.push(
    ...config.relationship
      .rules(relationshipRead)
      .map((finding) => ({ ...finding, check: "relationship" as const })),
  );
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
    const sections = sectionsForRecord(
      entry.recordId,
      config.storeIndex,
      config.commandOwnedSections,
    );
    const sectionOutcome = await checkRecordSections(
      config.surface,
      entry.recordId,
      sections,
      config.storeIndex,
      commandOwnedSet,
      config.relationship?.sectionHeading,
    );
    if (sectionOutcome.kind === "refused") return sectionOutcome;
    findings.push(...sectionOutcome.findings);
    recordRelationshipRead(config, sectionOutcome.relationshipRead, findings);
    if (config.onRecord !== undefined) {
      const extraOutcome = await config.onRecord(
        entry,
        sectionOutcome.firstNote,
      );
      if (extraOutcome.kind === "refused") return extraOutcome;
      findings.push(...extraOutcome.findings);
    }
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

async function walkRelationshipOnlyFamilies(
  noteSurface: NoteSurfaceFactory,
  wikiRoot: string,
  families: readonly string[],
  relationship: RelationshipCheckOption,
): Promise<SurfaceCheckOutcome> {
  if (families.length === 0) return { kind: "ok", findings: [] };
  const allowedFamilies = new Set(families);
  const surface = noteSurface({ wikiRoot, families });
  const findings: Finding[] = [];
  for await (const entry of surface.list()) {
    if (entry.kind === "refused") {
      if (entry.recordId !== null && entry.fault.kind === "ambiguous-record") {
        continue;
      }
      return { kind: "refused", message: surfaceRefusalMessage(entry.fault) };
    }
    if (!allowedFamilies.has(entry.family)) continue;
    const readOutcome = await surface.read(
      entry.recordId,
      relationship.sectionHeading,
    );
    if (readOutcome.kind === "refused") {
      return {
        kind: "refused",
        message: surfaceRefusalMessage(readOutcome.fault),
      };
    }
    const sectionRead: SectionRead = {
      note: readOutcome.note,
      entries: new Map(),
      leftNote: [],
      pending: null,
    };
    findings.push(
      ...relationship
        .rules(sectionRead)
        .map((finding) => ({ ...finding, check: "relationship" as const })),
    );
  }
  return { kind: "ok", findings };
}

export async function surfaceCheckFindings(
  cli: string,
  wikiRoot: string,
  table: FamilyTable,
  options: SurfaceCheckOptions,
): Promise<SurfaceCheckOutcome> {
  if (
    options.noteSurface === undefined ||
    (options.ingestion === undefined && options.relationship === undefined)
  ) {
    return { kind: "ok", findings: [] };
  }
  const store = loadStoreIndex(cli, wikiRoot, options);
  if (store.kind === "refused") {
    return store;
  }
  const commandOwnedSections = options.commandOwnedSections ?? [];
  if (
    store.index.sectionsByRecord.size === 0 &&
    commandOwnedSections.length === 0
  ) {
    return { kind: "ok", findings: [] };
  }
  const families =
    options.ingestion !== undefined
      ? options.ingestion.families
      : table.families.map((entry) => entry.family);
  const surface = options.noteSurface({
    wikiRoot,
    families,
  });
  const outcome = await walkSurfaceRecords({
    surface,
    storeIndex: store.index,
    commandOwnedSections,
    ...(options.relationship === undefined
      ? {}
      : { relationship: options.relationship }),
  });
  if (outcome.kind === "refused") {
    return outcome;
  }
  if (options.relationship === undefined) {
    return { kind: "ok", findings: outcome.findings };
  }
  const extraOutcome = await walkRelationshipOnlyFamilies(
    options.noteSurface,
    wikiRoot,
    extraRelationshipFamiliesFor(table, options),
    options.relationship,
  );
  if (extraOutcome.kind === "refused") {
    return extraOutcome;
  }
  return {
    kind: "ok",
    findings: [...outcome.findings, ...extraOutcome.findings],
  };
}

export async function surfaceRecordsCheckFindings(
  cli: string,
  wikiRoot: string,
  table: FamilyTable,
  archetypeTable: ArchetypeExtrasTable | null,
  options: SurfaceCheckOptions,
): Promise<RemoteSurfaceCheckOutcome> {
  if (options.noteSurface === undefined) {
    return { kind: "ok", notes: 0, findings: [] };
  }
  const store = loadStoreIndex(cli, wikiRoot, options);
  if (store.kind === "refused") {
    return store;
  }
  const families =
    options.ingestion !== undefined
      ? options.ingestion.families
      : table.families.map((entry) => entry.family);
  const familiesByName = new Map<string, Family>(
    table.families.map((entry) => [entry.family, entry]),
  );
  const reservedFamilies = new Set<string>(
    Object.values(table.reservedFamilies),
  );
  const surface = options.noteSurface({ wikiRoot, families });
  const outcome = await walkSurfaceRecords({
    surface,
    storeIndex: store.index,
    commandOwnedSections: options.commandOwnedSections ?? [],
    ...(options.relationship === undefined
      ? {}
      : { relationship: options.relationship }),
    onRecord: (entry, firstNote) =>
      checkSurfaceRecordHeader({
        surface,
        entry,
        familiesByName,
        reservedFamilies,
        archetypeTable,
        firstNote,
      }),
  });
  if (outcome.kind === "refused" || options.relationship === undefined) {
    return outcome;
  }
  const extraOutcome = await walkRelationshipOnlyFamilies(
    options.noteSurface,
    wikiRoot,
    extraRelationshipFamiliesFor(table, options),
    options.relationship,
  );
  if (extraOutcome.kind === "refused") {
    return extraOutcome;
  }
  return {
    kind: "ok",
    notes: outcome.notes,
    findings: [...outcome.findings, ...extraOutcome.findings],
  };
}
