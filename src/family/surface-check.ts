import type { Family, FamilyTable } from "../family-table/rules.ts";
import type { ArchetypeExtrasTable } from "../note-contract/archetypes/rules.ts";
import type {
  BlockKey,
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
import { settleFor, entriesAfterSettle } from "../shared/section-settle.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { matchLiveBlocksToEntries } from "../shared/section-seals.ts";
import type { Finding } from "./rules.ts";
import { checkSurfaceRecordHeader } from "./surface-header-check.ts";
import {
  sealFindingsForSection,
  sealedKeysFor,
  surfaceFindingsForSection,
} from "./surface-seal-check.ts";

export type RelationshipCheckOption = {
  readonly sectionHeading: SectionHeading;
  readonly rules: RelationshipRules;
};

export type SurfaceRelationshipRead = {
  readonly section: SectionRead;
  readonly verifiedKeys: ReadonlySet<BlockKey>;
};

export type SurfaceCheckOptions = {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly ingestion?: { readonly families: readonly string[] };
  readonly relationship?: RelationshipCheckOption;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
};

type SurfaceCheckOutcome =
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly relationshipReads: ReadonlyMap<string, SurfaceRelationshipRead>;
    }
  | { readonly kind: "refused"; readonly message: string };

type RemoteSurfaceCheckOutcome =
  | {
      readonly kind: "ok";
      readonly notes: number;
      readonly findings: readonly Finding[];
    }
  | { readonly kind: "refused"; readonly message: string };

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

function loadStoreIndex(
  cli: string,
  wikiRoot: string,
  options: SurfaceCheckOptions,
):
  | { readonly kind: "ok"; readonly index: StoreSectionIndex }
  | { readonly kind: "refused"; readonly message: string } {
  const empty: StoreSectionIndex = {
    entriesBySection: new Map(),
    pendingBySection: new Map(),
    sectionsByRecord: new Map(),
  };
  if (options.ingestion === undefined) {
    return { kind: "ok", index: empty };
  }
  const resolved = resolveOptionalItemStore(
    cli,
    options.environment ?? {},
    wikiRoot,
    false,
  );
  if (resolved.kind === "refused") {
    return { kind: "refused", message: resolved.message };
  }
  if (resolved.kind === "none") {
    return { kind: "ok", index: empty };
  }
  const storeOutcome = readAllSectionStoreState(resolved.selection);
  if (storeOutcome.kind === "refused") {
    return { kind: "refused", message: storeOutcome.message };
  }
  if (storeOutcome.kind === "missing") {
    return { kind: "ok", index: empty };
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
      readonly relationshipRead: SurfaceRelationshipRead | null;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const findings: Finding[] = [];
  let firstNote: NoteRead | null = null;
  let relationshipRead: SurfaceRelationshipRead | null = null;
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
        section: {
          note: readOutcome.note,
          entries: matched.entriesByKey,
          leftNote: matched.leftNote,
          pending: null,
        },
        verifiedKeys: sealedKeysFor(matched.matched),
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
  readonly collectRelationshipReads?: Map<string, SurfaceRelationshipRead>;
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
  relationshipRead: SurfaceRelationshipRead | null,
  findings: Finding[],
): void {
  if (config.relationship === undefined || relationshipRead === null) return;
  if (config.collectRelationshipReads !== undefined) {
    config.collectRelationshipReads.set(
      relationshipRead.section.note.location.label,
      relationshipRead,
    );
    return;
  }
  findings.push(
    ...config.relationship
      .rules(relationshipRead.section, relationshipRead.verifiedKeys)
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

export async function surfaceCheckFindings(
  cli: string,
  wikiRoot: string,
  options: SurfaceCheckOptions,
): Promise<SurfaceCheckOutcome> {
  if (options.ingestion === undefined || options.noteSurface === undefined) {
    return { kind: "ok", findings: [], relationshipReads: new Map() };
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
    return { kind: "ok", findings: [], relationshipReads: new Map() };
  }
  const surface = options.noteSurface({
    wikiRoot,
    families: options.ingestion.families,
  });
  const relationshipReads = new Map<string, SurfaceRelationshipRead>();
  const outcome = await walkSurfaceRecords({
    surface,
    storeIndex: store.index,
    commandOwnedSections,
    ...(options.relationship === undefined
      ? {}
      : {
          relationship: options.relationship,
          collectRelationshipReads: relationshipReads,
        }),
  });
  if (outcome.kind === "refused") {
    return outcome;
  }
  return { kind: "ok", findings: outcome.findings, relationshipReads };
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
  return walkSurfaceRecords({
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
}
