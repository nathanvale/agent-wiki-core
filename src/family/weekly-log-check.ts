import type { FamilyTable } from "../family-table/rules.ts";
import type {
  NoteSurface,
  RecordId,
  RecordListEntry,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import type { ArchetypeTableState } from "../relationship/archetypes/table/rules.ts";
import { composedArchetypeFor } from "../relationship/archetypes/composed/rules.ts";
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
import type { LocalDay } from "../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  readWeeklyLog,
  readWikiGitHistory,
  weeklyLogReadFailureText,
  weeklyLogRowRecordsFromOutcome,
} from "../shared/weekly-log.ts";
import type { Finding } from "./rules.ts";
import type { SurfaceCheckOptions } from "./surface-check.ts";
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
  return {
    path: finding.path,
    check: "weekly-log",
    kind: finding.kind,
    detail: finding.detail,
  };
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
  readonly archetypeTable: ArchetypeTableState;
  readonly defaultChapterLength: "monthly" | "quarterly";
}): "monthly" | "quarterly" {
  if (input.archetypeTable.kind !== "valid") {
    return input.defaultChapterLength;
  }
  const composed = composedArchetypeFor({
    headerFields: input.headerFields,
    table: input.archetypeTable.table,
  });
  if (
    composed.kind === "composed" &&
    composed.composed.chapterLength !== undefined
  ) {
    return composed.composed.chapterLength;
  }
  return input.defaultChapterLength;
}

async function readRecordSectionSummary(input: {
  readonly surface: NoteSurface;
  readonly recordId: RecordId;
  readonly sectionHeading: SectionHeading;
  readonly archetypeTable: ArchetypeTableState;
  readonly defaultChapterLength: "monthly" | "quarterly";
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
  const sectionRead: SectionRead = {
    note: readOutcome.note,
    entries: new Map(),
    leftNote: [],
    pending: null,
  };
  const parsed = parseRelationshipSection(sectionRead, input.sectionHeading);
  return {
    kind: "ok",
    summary: {
      keys: recordChapterKeysForSection(parsed),
      approvedChapters: approvedChaptersOf(parsed, sectionRead.leftNote),
      latestApproved: lastApprovedChapter(parsed, sectionRead.leftNote),
      chapterLength: recordChapterLengthOf({
        headerFields: readOutcome.note.context.headerFields,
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
  if (entry.recordId === null) {
    return surfaceRefusalMessage(entry.fault);
  }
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
  readonly sectionHeading: SectionHeading;
  readonly candidateRecords: ReadonlySet<RecordId>;
  readonly archetypeTable: ArchetypeTableState;
  readonly defaultChapterLength: "monthly" | "quarterly";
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
      sectionHeading: input.sectionHeading,
      archetypeTable: input.archetypeTable,
      defaultChapterLength: input.defaultChapterLength,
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

function detectorSpansForSummary(
  summary: RecordSectionSummary,
  referenceDate: LocalDay,
): readonly DetectorSpan[] {
  const plan = planChapterWindow({
    today: referenceDate,
    timeZone: "UTC",
    chapterLength: summary.chapterLength,
    latestApprovedWindow: summary.latestApproved?.window ?? null,
  });
  return detectorSpansFor({
    approvedChapters: summary.approvedChapters,
    openWindow: plan.window,
  });
}

export async function weeklyLogCheckFindings(
  wikiRoot: string,
  table: FamilyTable,
  options: SurfaceCheckOptions,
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
  if (read.kind === "no-folder") {
    return { kind: "ok", findings: [], logRowRecords };
  }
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
  const surface = familyNoteSurface({
    noteSurface: options.noteSurface,
    wikiRoot,
    table,
    ...(options.ingestion === undefined
      ? {}
      : { enabledFamilies: options.ingestion.families }),
  });
  const listed = await listRecordsAndSectionSummaries({
    surface,
    sectionHeading: options.relationship.sectionHeading,
    candidateRecords: candidateSectionRecords(rowsToAudit),
    archetypeTable,
    defaultChapterLength: options.relationship.chapterLength ?? "quarterly",
  });
  if (listed.kind === "refused") {
    return listed;
  }
  const declaredSources =
    options.ingestion?.sources === undefined
      ? undefined
      : new Set(Object.keys(options.ingestion.sources));
  const auditFindings = auditWeeklyLog({
    rows: rowsToAudit,
    resolveRecord: listed.resolveRecord,
    chapterKeysForRecord: (recordId) =>
      listed.sectionByRecord.get(recordId)?.keys ?? null,
    detectorSpansForRecord: (recordId, referenceDate) => {
      const summary = listed.sectionByRecord.get(recordId);
      return summary === undefined
        ? null
        : detectorSpansForSummary(summary, referenceDate);
    },
    ...(declaredSources === undefined ? {} : { declaredSources }),
    labelWords: options.relationship.labelWords ?? [],
  }).map(toFamilyFinding);
  return {
    kind: "ok",
    findings: [...preAuditFindings, ...auditFindings],
    logRowRecords,
  };
}
