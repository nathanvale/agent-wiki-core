import type { Family, FamilyTable } from "../family-table/rules.ts";
import type {
  NoteSurface,
  RecordId,
  RecordListEntry,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import { composedArchetypeFor } from "../relationship/archetypes/composed/rules.ts";
import {
  effectiveChapterLengthFor,
  effectiveFamilyOf,
  selectRecordChapterLength,
} from "../relationship/archetypes/selection/rules.ts";
import type {
  ArchetypeName,
  ArchetypeTableState,
} from "../relationship/archetypes/table/rules.ts";
import {
  type ChapterKeySet,
  recordChapterKeysForSection,
} from "../relationship/chapter-keys/rules.ts";
import {
  type ApprovedChapterWindow,
  approvedChaptersOf,
  lastApprovedChapter,
} from "../relationship/chapter-plan/rules.ts";
import { isPatternDecisionLogRow } from "../relationship/pattern/decisions/rules.ts";
import { parseRelationshipSection } from "../relationship/section/rules.ts";
import type { WeeklyLogRow } from "../relationship/weekly-log/rules.ts";
import { readStoredBlockVersions } from "../shared/item-store/block-read.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { matchLiveBlocksToEntries } from "../shared/section-seals.ts";

export type RecordSectionSummary = {
  readonly keys: ChapterKeySet;
  readonly approvedChapters: readonly ApprovedChapterWindow[];
  readonly latestApproved: ApprovedChapterWindow | null;
  readonly chapterLength: "monthly" | "quarterly";
  readonly activeArchetypes: ReadonlySet<ArchetypeName>;
};

export type BlockStoreContext = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly wikiRoot: string;
};

type RecordChapterState = {
  readonly records: Set<RecordId>;
  readonly shared: Set<RecordId>;
  readonly refused: Set<RecordId>;
  readonly sectionByRecord: Map<RecordId, RecordSectionSummary>;
};

function recordArchetypeSummaryOf(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly family: Family | null;
  readonly path: string;
  readonly archetypeTable: ArchetypeTableState;
  readonly defaultChapterLength?: "monthly" | "quarterly" | undefined;
}): {
  readonly chapterLength: "monthly" | "quarterly";
  readonly activeArchetypes: ReadonlySet<ArchetypeName>;
} {
  const override = selectRecordChapterLength(input);
  const composed =
    input.archetypeTable.kind === "valid"
      ? composedArchetypeFor({
          headerFields: input.headerFields,
          family: input.family,
          path: input.path,
          table: input.archetypeTable.table,
        })
      : null;
  const composedOk = composed !== null && composed.kind === "composed";
  return {
    chapterLength: effectiveChapterLengthFor({
      noteChapterLength: override.kind === "selected" ? override.value : null,
      composedChapterLength: composedOk
        ? composed.composed.chapterLength
        : null,
      settingsChapterLength: input.defaultChapterLength,
    }),
    activeArchetypes: new Set(composedOk ? composed.composed.names : []),
  };
}

async function readRecordSectionSummary(input: {
  readonly surface: NoteSurface;
  readonly recordId: RecordId;
  readonly listedFamily: string | null;
  readonly familyTable: FamilyTable;
  readonly sectionHeading: SectionHeading;
  readonly archetypeTable: ArchetypeTableState;
  readonly defaultChapterLength?: "monthly" | "quarterly" | undefined;
  readonly blockStore: BlockStoreContext | null;
}): Promise<
  | { readonly kind: "ok"; readonly summary: RecordSectionSummary }
  | { readonly kind: "refused"; readonly message: string }
> {
  const readOutcome = await input.surface.read(
    input.recordId,
    input.sectionHeading,
  );
  if (readOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: surfaceRefusalMessage(readOutcome.fault),
    };
  }
  let entries: SectionRead["entries"] = new Map();
  let leftNote: SectionRead["leftNote"] = [];
  if (input.blockStore !== null) {
    const stored = readStoredBlockVersions({
      cli: input.blockStore.cli,
      environment: input.blockStore.environment,
      ...(input.blockStore.suite === undefined
        ? {}
        : { suite: input.blockStore.suite }),
      wikiRoot: input.blockStore.wikiRoot,
      recordId: input.recordId,
      section: input.sectionHeading,
    });
    if (stored.kind === "refused")
      return { kind: "refused", message: stored.message };
    if (stored.kind === "ok") {
      const matched = matchLiveBlocksToEntries(
        readOutcome.note.blocks,
        stored.entries,
      );
      entries = matched.entriesByKey;
      leftNote = matched.leftNote;
    }
  }
  const sectionRead: SectionRead = {
    note: readOutcome.note,
    entries,
    leftNote,
    pending: null,
  };
  const parsed = parseRelationshipSection(sectionRead, input.sectionHeading);
  const resolvedFamily = effectiveFamilyOf(input.familyTable, {
    path: readOutcome.note.location.label,
    headerFields: readOutcome.note.context.headerFields,
    ...(input.listedFamily === null
      ? {}
      : { listedFamily: input.listedFamily }),
  });
  const family =
    resolvedFamily.kind === "resolved" ? resolvedFamily.family : null;
  const archetypeSummary = recordArchetypeSummaryOf({
    headerFields: readOutcome.note.context.headerFields,
    family,
    path: readOutcome.note.location.label,
    archetypeTable: input.archetypeTable,
    defaultChapterLength: input.defaultChapterLength,
  });
  return {
    kind: "ok",
    summary: {
      keys: recordChapterKeysForSection(parsed),
      approvedChapters: approvedChaptersOf(parsed, sectionRead.leftNote),
      latestApproved: lastApprovedChapter(parsed, sectionRead.leftNote),
      chapterLength: archetypeSummary.chapterLength,
      activeArchetypes: archetypeSummary.activeArchetypes,
    },
  };
}

function recordRefusedListEntry(
  state: RecordChapterState,
  entry: Extract<RecordListEntry, { readonly kind: "refused" }>,
): string | null {
  if (entry.recordId === null) return surfaceRefusalMessage(entry.fault);
  state.sectionByRecord.delete(entry.recordId);
  if (entry.fault.kind === "ambiguous-record") {
    state.records.delete(entry.recordId);
    state.shared.add(entry.recordId);
    return null;
  }
  state.refused.add(entry.recordId);
  return null;
}

export async function listRecordsAndSectionSummaries(input: {
  readonly surface: NoteSurface;
  readonly familyTable: FamilyTable;
  readonly sectionHeading: SectionHeading;
  readonly candidateRecords: ReadonlySet<RecordId>;
  readonly archetypeTable: ArchetypeTableState;
  readonly defaultChapterLength?: "monthly" | "quarterly" | undefined;
  readonly blockStore: BlockStoreContext | null;
}): Promise<
  | {
      readonly kind: "ok";
      readonly resolveRecord: (recordId: RecordId) => "found" | "missing";
      readonly sectionByRecord: ReadonlyMap<RecordId, RecordSectionSummary>;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const state: RecordChapterState = {
    records: new Set(),
    shared: new Set(),
    refused: new Set(),
    sectionByRecord: new Map(),
  };
  for await (const entry of input.surface.list()) {
    if (entry.kind === "refused") {
      const refusal = recordRefusedListEntry(state, entry);
      if (refusal !== null) return { kind: "refused", message: refusal };
      continue;
    }
    if (state.shared.has(entry.recordId)) continue;
    if (state.records.has(entry.recordId)) {
      state.records.delete(entry.recordId);
      state.shared.add(entry.recordId);
      state.sectionByRecord.delete(entry.recordId);
      continue;
    }
    state.records.add(entry.recordId);
    if (
      state.refused.has(entry.recordId) ||
      !input.candidateRecords.has(entry.recordId)
    ) {
      continue;
    }
    const readSummary = await readRecordSectionSummary({
      surface: input.surface,
      recordId: entry.recordId,
      listedFamily: entry.family,
      familyTable: input.familyTable,
      sectionHeading: input.sectionHeading,
      archetypeTable: input.archetypeTable,
      defaultChapterLength: input.defaultChapterLength,
      blockStore: input.blockStore,
    });
    if (readSummary.kind === "refused") return readSummary;
    state.sectionByRecord.set(entry.recordId, readSummary.summary);
  }
  const resolveRecord = (recordId: RecordId): "found" | "missing" =>
    !state.shared.has(recordId) &&
    !state.refused.has(recordId) &&
    state.records.has(recordId)
      ? "found"
      : "missing";
  return {
    kind: "ok",
    resolveRecord,
    sectionByRecord: state.sectionByRecord,
  };
}

export function candidateSectionRecords(
  rows: readonly WeeklyLogRow[],
): ReadonlySet<RecordId> {
  const needed = new Set<RecordId>();
  for (const row of rows) {
    if (
      row.evidence.some((entry) => entry.kind === "chapter") ||
      isPatternDecisionLogRow({ row }) ||
      (row.kind.kind === "core" && row.kind.name === "suggestion")
    ) {
      needed.add(row.record);
    }
  }
  return needed;
}
