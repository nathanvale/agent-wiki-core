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
import type { ArchetypeTableState } from "../relationship/archetypes/table/rules.ts";
import {
  type ChapterKeySet,
  recordChapterKeysForSection,
} from "../relationship/chapter-keys/rules.ts";
import {
  type ApprovedChapterWindow,
  approvedChaptersOf,
  lastApprovedChapter,
  planChapterWindow,
} from "../relationship/chapter-plan/rules.ts";
import {
  type DetectorSpan,
  detectorSpansFor,
  isPatternDecisionLogRow,
} from "../relationship/pattern/decisions/rules.ts";
import { parseRelationshipSection } from "../relationship/section/rules.ts";
import {
  weeklyLogLevelFindings,
  wikiHighestLevelOf,
} from "../relationship/privacy/rules.ts";
import { auditWeeklyLog } from "../relationship/weekly-log/audit/rules.ts";
import type {
  WeeklyLogFinding,
  WeeklyLogRow,
  WeeklyLogRowRecords,
} from "../relationship/weekly-log/rules.ts";
import {
  type WikiCalendar,
  defaultUtcCalendar,
} from "../shared/calendar/rules.ts";
import { readStoredBlockVersions } from "../shared/item-store/block-read.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { matchLiveBlocksToEntries } from "../shared/section-seals.ts";
import {
  readWeeklyLog,
  readWikiGitHistory,
  weeklyLogReadFailureText,
  weeklyLogRowRecordsFromOutcome,
} from "../shared/weekly-log.ts";
import type { Finding } from "./rules.ts";
import {
  type SurfaceCheckOptions,
  resolveFamilyItemStore,
} from "./surface-check.ts";
import { familyNoteSurface } from "./surface-seal-check.ts";
import { weeklyLogSealFindings } from "./weekly-log-seal-check.ts";

type WeeklyLogCheckOutcome =
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly logRowRecords: WeeklyLogRowRecords;
    }
  | {
      readonly kind: "refused";
      readonly message: string;
    };

function toFamilyFinding(finding: WeeklyLogFinding): Finding {
  return { ...finding, check: "weekly-log" };
}

type RecordSectionSummary = {
  readonly keys: ChapterKeySet;
  readonly approvedChapters: readonly ApprovedChapterWindow[];
  readonly latestApproved: ApprovedChapterWindow | null;
  readonly chapterLength: "monthly" | "quarterly";
};

type RecordChapterState = {
  readonly records: Set<RecordId>;
  readonly shared: Set<RecordId>;
  readonly refused: Set<RecordId>;
  readonly sectionByRecord: Map<RecordId, RecordSectionSummary>;
};

function recordChapterLengthOf(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly family: Family | null;
  readonly path: string;
  readonly archetypeTable: ArchetypeTableState;
  readonly defaultChapterLength?: "monthly" | "quarterly" | undefined;
}): "monthly" | "quarterly" {
  const override = selectRecordChapterLength(input);
  const composed =
    override.kind === "selected" || input.archetypeTable.kind !== "valid"
      ? null
      : composedArchetypeFor({
          headerFields: input.headerFields,
          family: input.family,
          path: input.path,
          table: input.archetypeTable.table,
        });
  return effectiveChapterLengthFor({
    noteChapterLength: override.kind === "selected" ? override.value : null,
    composedChapterLength:
      composed !== null && composed.kind === "composed"
        ? composed.composed.chapterLength
        : null,
    settingsChapterLength: input.defaultChapterLength,
  });
}

type BlockStoreContext = {
  readonly cli: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly wikiRoot: string;
};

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
  return {
    kind: "ok",
    summary: {
      keys: recordChapterKeysForSection(parsed),
      approvedChapters: approvedChaptersOf(parsed, sectionRead.leftNote),
      latestApproved: lastApprovedChapter(parsed, sectionRead.leftNote),
      chapterLength: recordChapterLengthOf({
        headerFields: readOutcome.note.context.headerFields,
        family,
        path: readOutcome.note.location.label,
        archetypeTable: input.archetypeTable,
        defaultChapterLength: input.defaultChapterLength,
      }),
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

async function listRecordsAndSectionSummaries(input: {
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

function candidateSectionRecords(
  rows: readonly WeeklyLogRow[],
): ReadonlySet<RecordId> {
  const needed = new Set<RecordId>();
  for (const row of rows) {
    if (
      row.evidence.some((entry) => entry.kind === "chapter") ||
      isPatternDecisionLogRow({ row })
    ) {
      needed.add(row.record);
    }
  }
  return needed;
}

type DetectorSpansLookup =
  | {
      readonly kind: "ok";
      readonly detectorSpansForRecord?: (
        recordId: RecordId,
      ) => readonly DetectorSpan[] | null;
    }
  | { readonly kind: "refused"; readonly message: string };

function resolveDetectorSpansLookup(
  rowsToAudit: readonly WeeklyLogRow[],
  sectionByRecord: ReadonlyMap<RecordId, RecordSectionSummary>,
  calendarOption: WikiCalendar | undefined,
): DetectorSpansLookup {
  if (!rowsToAudit.some((row) => isPatternDecisionLogRow({ row }))) {
    return { kind: "ok" };
  }
  const calendar = calendarOption ?? defaultUtcCalendar("relationship.clock");
  const clockOutcome = calendar.read();
  if (!clockOutcome.ok)
    return { kind: "refused", message: clockOutcome.message };
  const timeZone = calendar.kind === "declared" ? calendar.timeZone : "UTC";
  const spansByRecord = new Map<RecordId, readonly DetectorSpan[]>();
  return {
    kind: "ok",
    detectorSpansForRecord: (recordId) => {
      const cached = spansByRecord.get(recordId);
      if (cached !== undefined) return cached;
      const summary = sectionByRecord.get(recordId);
      if (summary === undefined) return null;
      const plan = planChapterWindow({
        today: clockOutcome.day,
        timeZone,
        chapterLength: summary.chapterLength,
        latestApprovedWindow: summary.latestApproved?.window ?? null,
      });
      const spans = detectorSpansFor({
        approvedChapters: summary.approvedChapters,
        openWindow: plan.window,
      });
      spansByRecord.set(recordId, spans);
      return spans;
    },
  };
}

type WeeklyLogCheckOptions = SurfaceCheckOptions & {
  readonly cli?: string;
};

function resolveWeeklyLogBlockStore(
  wikiRoot: string,
  options: WeeklyLogCheckOptions,
):
  | { readonly kind: "ok"; readonly blockStore: BlockStoreContext | null }
  | { readonly kind: "refused"; readonly message: string } {
  if (options.cli === undefined) return { kind: "ok", blockStore: null };
  const storeResolved = resolveFamilyItemStore(options.cli, wikiRoot, options);
  if (storeResolved.kind === "refused") {
    return { kind: "refused", message: storeResolved.message };
  }
  return {
    kind: "ok",
    blockStore:
      storeResolved.kind === "store"
        ? {
            cli: options.cli,
            environment: options.environment ?? {},
            wikiRoot,
          }
        : null,
  };
}

async function auditRowsAgainstSurface(input: {
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly options: WeeklyLogCheckOptions;
  readonly relationship: NonNullable<WeeklyLogCheckOptions["relationship"]>;
  readonly noteSurface: NonNullable<WeeklyLogCheckOptions["noteSurface"]>;
  readonly archetypeTable: ArchetypeTableState;
  readonly rowsToAudit: readonly WeeklyLogRow[];
}): Promise<
  | { readonly kind: "ok"; readonly findings: readonly Finding[] }
  | { readonly kind: "refused"; readonly message: string }
> {
  const storeContext = resolveWeeklyLogBlockStore(
    input.wikiRoot,
    input.options,
  );
  if (storeContext.kind === "refused") return storeContext;
  const surface = familyNoteSurface({
    noteSurface: input.noteSurface,
    wikiRoot: input.wikiRoot,
    table: input.table,
    ...(input.options.ingestion === undefined
      ? {}
      : { enabledFamilies: input.options.ingestion.families }),
  });
  const listed = await listRecordsAndSectionSummaries({
    surface,
    familyTable: input.table,
    sectionHeading: input.relationship.sectionHeading,
    candidateRecords: candidateSectionRecords(input.rowsToAudit),
    archetypeTable: input.archetypeTable,
    defaultChapterLength: input.relationship.chapterLength,
    blockStore: storeContext.blockStore,
  });
  if (listed.kind === "refused") return listed;
  const declaredSources =
    input.options.ingestion?.sources === undefined
      ? undefined
      : new Set(Object.keys(input.options.ingestion.sources));
  const spansLookup = resolveDetectorSpansLookup(
    input.rowsToAudit,
    listed.sectionByRecord,
    input.relationship.calendar,
  );
  if (spansLookup.kind === "refused") return spansLookup;
  const auditFindings = auditWeeklyLog({
    rows: input.rowsToAudit,
    resolveRecord: listed.resolveRecord,
    chapterKeysForRecord: (recordId) =>
      listed.sectionByRecord.get(recordId)?.keys ?? null,
    ...(spansLookup.detectorSpansForRecord === undefined
      ? {}
      : { detectorSpansForRecord: spansLookup.detectorSpansForRecord }),
    ...(declaredSources === undefined ? {} : { declaredSources }),
    labelWords: input.relationship.labelWords ?? [],
  }).map(toFamilyFinding);
  return { kind: "ok", findings: auditFindings };
}

export async function weeklyLogCheckFindings(
  wikiRoot: string,
  table: FamilyTable,
  options: WeeklyLogCheckOptions,
  archetypeTable: ArchetypeTableState = { kind: "absent" },
): Promise<WeeklyLogCheckOutcome> {
  if (options.relationship === undefined) {
    return {
      kind: "ok",
      findings: [],
      logRowRecords: { kind: "available", records: new Map() },
    };
  }
  const read = readWeeklyLog(wikiRoot, { archetypeTable });
  const logRowRecords = weeklyLogRowRecordsFromOutcome(read);
  if (read.kind === "no-folder")
    return { kind: "ok", findings: [], logRowRecords };
  if (read.kind === "unreadable") {
    return {
      kind: "ok",
      findings: [
        {
          path: read.failure.path,
          check: "weekly-log",
          kind: "log-unreadable",
          detail: weeklyLogReadFailureText(read.failure),
        },
      ],
      logRowRecords,
    };
  }
  const parseFindings =
    read.kind === "invalid" ? read.findings.map(toFamilyFinding) : [];
  const sealFindings =
    read.kind === "invalid" && read.sealFindings.length > 0
      ? weeklyLogSealFindings(read.sealFindings, readWikiGitHistory(wikiRoot))
      : [];
  const rowsToAudit = read.kind === "valid" ? read.rows : read.validRows;
  const levelFindings = weeklyLogLevelFindings(
    rowsToAudit,
    wikiHighestLevelOf(options.relationship),
  );
  const preAuditFindings = [
    ...parseFindings,
    ...sealFindings,
    ...levelFindings,
  ];
  if (rowsToAudit.length === 0 || options.noteSurface === undefined) {
    return { kind: "ok", findings: preAuditFindings, logRowRecords };
  }
  const surfaceAudit = await auditRowsAgainstSurface({
    wikiRoot,
    table,
    options,
    relationship: options.relationship,
    noteSurface: options.noteSurface,
    archetypeTable,
    rowsToAudit,
  });
  if (surfaceAudit.kind === "refused") return surfaceAudit;
  return {
    kind: "ok",
    findings: [...preAuditFindings, ...surfaceAudit.findings],
    logRowRecords,
  };
}
