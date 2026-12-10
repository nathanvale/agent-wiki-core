import type { Family, FamilyTable } from "../family-table/rules.ts";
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
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
import { briefHeadingContextFor } from "../relationship/brief-headings/rules.ts";
import type { RelationshipRules } from "../relationship/rules.ts";
import type { WeeklyLogRowRecords } from "../relationship/weekly-log/rules.ts";
import {
  type AllSectionStoreState,
  type StoredBlockEntry,
  type StoredPendingPublication,
  readAllSectionStoreState,
} from "../shared/item-store/blocks.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import type { StoreRefusalInfo } from "../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { matchLiveBlocksToEntries } from "../shared/section-seals.ts";
import { entriesAfterSettle, settleFor } from "../shared/section-settle.ts";
import type { Finding } from "./rules.ts";
import {
  type StoreSectionIndex,
  relationshipRuntimeOptionsOf,
  sealFindingsForSection,
  sectionKey,
  surfaceFindingsForSection,
} from "./surface-seal-check.ts";
import { type ViewCheckContext, viewFindingsForRecord } from "./view-check.ts";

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

export function readStoreIndexForSelection(
  resolved:
    | { readonly kind: "none" }
    | { readonly kind: "refused"; readonly message: string }
    | { readonly kind: "store"; readonly selection: ItemStoreSelection },
):
  | {
      readonly kind: "ok";
      readonly index: StoreSectionIndex;
      readonly selection: ItemStoreSelection | null;
    }
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly storeRefusal?: StoreRefusalInfo;
    } {
  const empty: StoreSectionIndex = {
    entriesBySection: new Map(),
    pendingBySection: new Map(),
    sectionsByRecord: new Map(),
  };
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

export function sectionsForRecord(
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

export function findingForRefusedListEntry(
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

type CheckRecordSectionsInput = {
  readonly surface: NoteSurface;
  readonly recordId: RecordId;
  readonly familyName: string;
  readonly family: Family | null;
  readonly sections: readonly SectionHeading[];
  readonly index: StoreSectionIndex;
  readonly commandOwnedSet: ReadonlySet<SectionHeading>;
  readonly relationshipHeading: SectionHeading | undefined;
  readonly briefHeadings?: Readonly<Record<string, string>>;
  readonly archetypeTable?: ArchetypeTableRead;
  readonly viewContext: ViewCheckContext | null;
  readonly timeZone?: string;
};

type SingleSectionOutcome =
  | {
      readonly kind: "ok";
      readonly note: NoteRead;
      readonly findings: readonly Finding[];
      readonly relationshipRead: SectionRead | null;
      readonly hasRelationshipSectionSeal: boolean;
    }
  | { readonly kind: "refused"; readonly message: string };

async function checkSingleRecordSection(
  input: CheckRecordSectionsInput,
  section: SectionHeading,
): Promise<SingleSectionOutcome> {
  const {
    surface,
    recordId,
    familyName,
    family,
    index,
    commandOwnedSet,
    relationshipHeading,
    briefHeadings,
    archetypeTable,
    viewContext,
    timeZone,
  } = input;
  const readOutcome = await surface.read(recordId, section);
  if (readOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: surfaceRefusalMessage(readOutcome.fault),
    };
  }
  const key = sectionKey(recordId, section);
  const decision = await settleFor(
    surface,
    index.pendingBySection.get(key) ?? null,
  );
  const matched = matchLiveBlocksToEntries(
    readOutcome.note.blocks,
    entriesAfterSettle(index.entriesBySection.get(key) ?? [], decision),
  );
  const findings: Finding[] = [];
  const isRelationshipSection =
    relationshipHeading !== undefined && section === relationshipHeading;
  let relationshipRead: SectionRead | null = null;
  let skipGeneratedBlockKeys: ReadonlySet<BlockKey> | undefined;
  if (isRelationshipSection) {
    relationshipRead = {
      note: readOutcome.note,
      entries: matched.entriesByKey,
      leftNote: matched.leftNote,
      pending: null,
    };
    if (viewContext !== null) {
      const { activeHeading } = briefHeadingContextFor({
        familyName,
        briefHeadings,
      });
      const viewOutcome = viewFindingsForRecord({
        sectionRead: relationshipRead,
        sectionHeading: relationshipHeading,
        matched,
        briefHeading: activeHeading,
        family,
        archetypeTable,
        context: viewContext,
      });
      findings.push(...viewOutcome.findings);
      skipGeneratedBlockKeys = viewOutcome.handledGeneratedBlockKeys;
    }
  }
  const sealFindings = sealFindingsForSection(
    readOutcome.note,
    matched.matched,
    matched.missing,
    skipGeneratedBlockKeys === undefined
      ? undefined
      : { skipGeneratedBlockKeys },
  );
  findings.push(...sealFindings);
  if (commandOwnedSet.has(section)) {
    findings.push(
      ...surfaceFindingsForSection(readOutcome.note, matched.matched, timeZone),
    );
  }
  return {
    kind: "ok",
    note: readOutcome.note,
    findings,
    relationshipRead,
    hasRelationshipSectionSeal:
      isRelationshipSection && sealFindings.length > 0,
  };
}

export async function checkRecordSections(
  input: CheckRecordSectionsInput,
): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly firstNote: NoteRead | null;
      readonly relationshipRead: SectionRead | null;
      readonly hasRelationshipSectionSeal: boolean;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const findings: Finding[] = [];
  let firstNote: NoteRead | null = null;
  let relationshipRead: SectionRead | null = null;
  let hasRelationshipSectionSeal = false;
  for (const section of input.sections) {
    const outcome = await checkSingleRecordSection(input, section);
    if (outcome.kind === "refused") return outcome;
    firstNote ??= outcome.note;
    relationshipRead ??= outcome.relationshipRead;
    hasRelationshipSectionSeal ||= outcome.hasRelationshipSectionSeal;
    findings.push(...outcome.findings);
  }
  return {
    kind: "ok",
    findings,
    firstNote,
    relationshipRead,
    hasRelationshipSectionSeal,
  };
}

type WalkRelationshipOnlyFamiliesInput = {
  readonly noteSurface: NoteSurfaceFactory;
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly families: readonly string[];
  readonly sectionHeading: SectionHeading;
  readonly rules: RelationshipRules;
  readonly storeIndex: StoreSectionIndex;
  readonly logRowRecords?: WeeklyLogRowRecords;
  readonly archetypeTable?: ArchetypeTableRead;
  readonly briefHeadings?: Readonly<Record<string, string>>;
  readonly viewContext?: ViewCheckContext | null;
};

async function checkRelationshipOnlyRecord(
  surface: NoteSurface,
  entry: Extract<RecordListEntry, { readonly kind: "record" }>,
  family: Family | null,
  input: WalkRelationshipOnlyFamiliesInput,
): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly hasRelationshipSectionSeal: boolean;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const readOutcome = await surface.read(entry.recordId, input.sectionHeading);
  if (readOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: surfaceRefusalMessage(readOutcome.fault),
    };
  }
  const key = sectionKey(entry.recordId, input.sectionHeading);
  const decision = await settleFor(
    surface,
    input.storeIndex.pendingBySection.get(key) ?? null,
  );
  const matched = matchLiveBlocksToEntries(
    readOutcome.note.blocks,
    entriesAfterSettle(
      input.storeIndex.entriesBySection.get(key) ?? [],
      decision,
    ),
  );
  const { activeHeading } = briefHeadingContextFor({
    briefHeadings: input.briefHeadings,
    familyName: entry.family,
  });
  const sectionRead = {
    note: readOutcome.note,
    entries: matched.entriesByKey,
    leftNote: matched.leftNote,
    pending: null,
  };
  const findings: Finding[] = [];
  let skipGeneratedBlockKeys: ReadonlySet<BlockKey> | undefined;
  if (input.viewContext !== undefined && input.viewContext !== null) {
    const viewOutcome = viewFindingsForRecord({
      sectionRead,
      sectionHeading: input.sectionHeading,
      matched,
      briefHeading: activeHeading,
      family,
      archetypeTable: input.archetypeTable,
      context: input.viewContext,
    });
    findings.push(...viewOutcome.findings);
    skipGeneratedBlockKeys = viewOutcome.handledGeneratedBlockKeys;
  }
  const sealFindings = sealFindingsForSection(
    readOutcome.note,
    matched.matched,
    matched.missing,
    skipGeneratedBlockKeys === undefined
      ? undefined
      : { skipGeneratedBlockKeys },
  );
  findings.push(...sealFindings);
  const runtimeOptions = relationshipRuntimeOptionsOf({
    headerFields: readOutcome.note.context.headerFields,
    logRowRecords: input.logRowRecords,
    archetypeTable: input.archetypeTable,
    family,
    briefHeading: activeHeading,
  });
  findings.push(
    ...input
      .rules(sectionRead, runtimeOptions)
      .map((finding) => ({ ...finding, check: "relationship" as const })),
  );
  return {
    kind: "ok",
    findings,
    hasRelationshipSectionSeal: sealFindings.length > 0,
  };
}

export async function walkRelationshipOnlyFamilies(
  input: WalkRelationshipOnlyFamiliesInput,
): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly hasRelationshipSectionSeal: boolean;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  if (input.families.length === 0) {
    return { kind: "ok", findings: [], hasRelationshipSectionSeal: false };
  }
  const allowedFamilies = new Set(input.families);
  const familiesByName = new Map<string, Family>(
    input.table.families.map((entry) => [entry.family, entry]),
  );
  const surface = input.noteSurface({
    wikiRoot: input.wikiRoot,
    families: input.families,
  });
  const findings: Finding[] = [];
  let hasRelationshipSectionSeal = false;
  for await (const entry of surface.list()) {
    if (entry.kind === "refused") {
      if (entry.recordId !== null && entry.fault.kind === "ambiguous-record") {
        continue;
      }
      return { kind: "refused", message: surfaceRefusalMessage(entry.fault) };
    }
    if (!allowedFamilies.has(entry.family)) continue;
    const outcome = await checkRelationshipOnlyRecord(
      surface,
      entry,
      familiesByName.get(entry.family) ?? null,
      input,
    );
    if (outcome.kind === "refused") return outcome;
    findings.push(...outcome.findings);
    hasRelationshipSectionSeal ||= outcome.hasRelationshipSectionSeal;
  }
  return { kind: "ok", findings, hasRelationshipSectionSeal };
}
