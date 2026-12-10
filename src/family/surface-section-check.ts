import type { Family } from "../family-table/rules.ts";
import type {
  BlockKey,
  NoteRead,
  NoteSurface,
  RecordId,
  RecordListEntry,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
import { briefHeadingContextFor } from "../relationship/brief-headings/rules.ts";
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

export async function checkRecordSections(input: {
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
}): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly firstNote: NoteRead | null;
      readonly relationshipRead: SectionRead | null;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const {
    surface,
    recordId,
    familyName,
    family,
    sections,
    index,
    commandOwnedSet,
    relationshipHeading,
    briefHeadings,
    archetypeTable,
    viewContext,
    timeZone,
  } = input;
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
    let skipGeneratedBlockKeys: ReadonlySet<BlockKey> | undefined;
    if (relationshipHeading !== undefined && section === relationshipHeading) {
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
    findings.push(
      ...sealFindingsForSection(
        readOutcome.note,
        matched.matched,
        matched.missing,
        skipGeneratedBlockKeys === undefined
          ? undefined
          : { skipGeneratedBlockKeys },
      ),
    );
    if (commandOwnedSet.has(section)) {
      findings.push(
        ...surfaceFindingsForSection(
          readOutcome.note,
          matched.matched,
          timeZone,
        ),
      );
    }
  }
  return { kind: "ok", findings, firstNote, relationshipRead };
}
