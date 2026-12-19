import type { FamilyTable } from "../family-table/rules.ts";
import type { RecordId } from "../note-surface/rules.ts";
import type {
  ArchetypeName,
  ArchetypeTableState,
} from "../relationship/archetypes/table/rules.ts";
import { planChapterWindow } from "../relationship/chapter-plan/rules.ts";
import {
  type DetectorSpan,
  detectorSpansFor,
  isPatternDecisionLogRow,
} from "../relationship/pattern/decisions/rules.ts";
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
import {
  type BlockStoreContext,
  type RecordSectionSummary,
  candidateSectionRecords,
  listRecordsAndSectionSummaries,
} from "./weekly-log-section-read.ts";

export type WeeklyLogReadState = "ok" | "unreadable" | "invalid";

type WeeklyLogCheckOutcome =
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly logRowRecords: WeeklyLogRowRecords;
      readonly rows: readonly WeeklyLogRow[];
      readonly readState: WeeklyLogReadState;
    }
  | {
      readonly kind: "refused";
      readonly message: string;
    };

function toFamilyFinding(finding: WeeklyLogFinding): Finding {
  return { ...finding, check: "weekly-log" };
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
            ...(options.suite === undefined ? {} : { suite: options.suite }),
            wikiRoot,
          }
        : null,
  };
}

const emptyArchetypeSet: ReadonlySet<ArchetypeName> = new Set();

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
    archetypeTable:
      input.archetypeTable.kind === "valid" ? input.archetypeTable.table : null,
    activeArchetypesForRecord: (recordId) =>
      listed.sectionByRecord.get(recordId)?.activeArchetypes ??
      emptyArchetypeSet,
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
      rows: [],
      readState: "ok",
    };
  }
  const read = readWeeklyLog(wikiRoot, { archetypeTable });
  const logRowRecords = weeklyLogRowRecordsFromOutcome(read);
  if (read.kind === "no-folder")
    return {
      kind: "ok",
      findings: [],
      logRowRecords,
      rows: [],
      readState: "ok",
    };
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
      rows: [],
      readState: "unreadable",
    };
  }
  const readState: WeeklyLogReadState =
    read.kind === "invalid" ? "invalid" : "ok";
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
    return {
      kind: "ok",
      findings: preAuditFindings,
      logRowRecords,
      rows: rowsToAudit,
      readState,
    };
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
    rows: rowsToAudit,
    readState,
  };
}
