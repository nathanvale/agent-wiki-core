import type { FamilyTable } from "../family-table/rules.ts";
import type {
  NoteSurface,
  RecordId,
  RecordListEntry,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import type { ArchetypeTableState } from "../relationship/archetypes/table/rules.ts";
import {
  type ChapterKeySet,
  recordChapterKeysForSection,
} from "../relationship/chapter-keys/rules.ts";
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

type RecordChapterState = {
  readonly records: Set<RecordId>;
  readonly shared: Set<RecordId>;
  readonly refused: Set<RecordId>;
  readonly chapterKeysByRecord: Map<RecordId, ChapterKeySet>;
};

async function readChapterKeysForRecord(
  surface: NoteSurface,
  recordId: RecordId,
  sectionHeading: SectionHeading,
): Promise<
  | { readonly kind: "ok"; readonly keys: ChapterKeySet }
  | { readonly kind: "refused"; readonly message: string }
> {
  const readOutcome = await surface.read(recordId, sectionHeading);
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
  const parsed = parseRelationshipSection(sectionRead, sectionHeading);
  return { kind: "ok", keys: recordChapterKeysForSection(parsed) };
}

function recordRefusedListEntry(
  state: RecordChapterState,
  entry: Extract<RecordListEntry, { readonly kind: "refused" }>,
): string | null {
  if (entry.recordId === null) {
    return surfaceRefusalMessage(entry.fault);
  }
  state.chapterKeysByRecord.delete(entry.recordId);
  if (entry.fault.kind === "ambiguous-record") {
    state.records.delete(entry.recordId);
    state.shared.add(entry.recordId);
    return null;
  }
  state.refused.add(entry.recordId);
  return null;
}

async function listRecordsAndChapterKeys(input: {
  readonly surface: NoteSurface;
  readonly sectionHeading: SectionHeading;
  readonly candidateRecords: ReadonlySet<RecordId>;
}): Promise<
  | {
      readonly kind: "ok";
      readonly resolveRecord: (recordId: RecordId) => "found" | "missing";
      readonly chapterKeysByRecord: ReadonlyMap<RecordId, ChapterKeySet>;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const state: RecordChapterState = {
    records: new Set(),
    shared: new Set(),
    refused: new Set(),
    chapterKeysByRecord: new Map(),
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
      state.chapterKeysByRecord.delete(entry.recordId);
      continue;
    }
    state.records.add(entry.recordId);
    if (
      state.refused.has(entry.recordId) ||
      !input.candidateRecords.has(entry.recordId)
    ) {
      continue;
    }
    const readKeys = await readChapterKeysForRecord(
      input.surface,
      entry.recordId,
      input.sectionHeading,
    );
    if (readKeys.kind === "refused") return readKeys;
    state.chapterKeysByRecord.set(entry.recordId, readKeys.keys);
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
    chapterKeysByRecord: state.chapterKeysByRecord,
  };
}

function candidateChapterRecords(
  rows: readonly WeeklyLogRow[],
): ReadonlySet<RecordId> {
  const needed = new Set<RecordId>();
  for (const row of rows) {
    if (row.evidence.some((entry) => entry.kind === "chapter")) {
      needed.add(row.record);
    }
  }
  return needed;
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
  const listed = await listRecordsAndChapterKeys({
    surface,
    sectionHeading: options.relationship.sectionHeading,
    candidateRecords: candidateChapterRecords(rowsToAudit),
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
      listed.chapterKeysByRecord.get(recordId) ?? null,
    ...(declaredSources === undefined ? {} : { declaredSources }),
    labelWords: options.relationship.labelWords ?? [],
  }).map(toFamilyFinding);
  return {
    kind: "ok",
    findings: [...preAuditFindings, ...auditFindings],
    logRowRecords,
  };
}
