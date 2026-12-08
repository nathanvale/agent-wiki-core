import type { FamilyTable } from "../family-table/rules.ts";
import type {
  NoteSurface,
  RecordId,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import { parseRelationshipSection } from "../relationship/section/rules.ts";
import { auditWeeklyLog } from "../relationship/weekly-log/audit/rules.ts";
import type {
  LogRowId,
  WeeklyLogFinding,
  WeeklyLogRow,
} from "../relationship/weekly-log/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";
import {
  logRowRecordMapFromOutcome,
  readWeeklyLog,
  weeklyLogReadFailureText,
} from "../shared/weekly-log.ts";
import type { Finding } from "./rules.ts";
import type { SurfaceCheckOptions } from "./surface-check.ts";
import { familyNoteSurface } from "./surface-seal-check.ts";

type WeeklyLogCheckOutcome =
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly logRowRecords: ReadonlyMap<LogRowId, RecordId>;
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

async function readChapterKeysByRecord(input: {
  readonly surface: NoteSurface;
  readonly sectionHeading: SectionHeading;
  readonly recordIds: ReadonlySet<RecordId>;
}): Promise<
  | {
      readonly kind: "ok";
      readonly chapterKeysByRecord: ReadonlyMap<RecordId, ReadonlySet<string>>;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const chapterKeysByRecord = new Map<RecordId, ReadonlySet<string>>();
  for (const recordId of input.recordIds) {
    const readOutcome = await input.surface.read(
      recordId,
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
    const keys = new Set<string>();
    for (const block of parsed.blocks) {
      if (block.kind === "chapter" && block.title.key !== null) {
        keys.add(block.title.key);
      }
    }
    chapterKeysByRecord.set(recordId, keys);
  }
  return { kind: "ok", chapterKeysByRecord };
}

function recordIdsNeedingChapters(
  rows: readonly WeeklyLogRow[],
  resolveRecord: (recordId: RecordId) => "found" | "missing",
): ReadonlySet<RecordId> {
  const needed = new Set<RecordId>();
  for (const row of rows) {
    if (resolveRecord(row.record) !== "found") continue;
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
): Promise<WeeklyLogCheckOutcome> {
  if (options.relationship === undefined) {
    return { kind: "ok", findings: [], logRowRecords: new Map() };
  }
  const read = readWeeklyLog(wikiRoot);
  const logRowRecords = logRowRecordMapFromOutcome(read);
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
  const rowsToAudit = read.kind === "valid" ? read.rows : read.validRows;
  if (rowsToAudit.length === 0 || options.noteSurface === undefined) {
    return { kind: "ok", findings: parseFindings, logRowRecords };
  }
  const surface = familyNoteSurface({
    noteSurface: options.noteSurface,
    wikiRoot,
    table,
    ...(options.ingestion === undefined
      ? {}
      : { enabledFamilies: options.ingestion.families }),
  });
  const listed = await filedRecords(surface);
  if (!listed.ok) {
    return { kind: "refused", message: surfaceRefusalMessage(listed.fault) };
  }
  const resolveRecord = (recordId: RecordId): "found" | "missing" =>
    resolveFiledRecord(listed.filed, recordId).kind === "one"
      ? "found"
      : "missing";
  const chaptersOutcome = await readChapterKeysByRecord({
    surface,
    sectionHeading: options.relationship.sectionHeading,
    recordIds: recordIdsNeedingChapters(rowsToAudit, resolveRecord),
  });
  if (chaptersOutcome.kind === "refused") {
    return chaptersOutcome;
  }
  const declaredSources =
    options.ingestion?.sources === undefined
      ? undefined
      : new Set(Object.keys(options.ingestion.sources));
  const auditFindings = auditWeeklyLog({
    rows: rowsToAudit,
    resolveRecord,
    chapterKeysForRecord: (recordId) =>
      chaptersOutcome.chapterKeysByRecord.get(recordId) ?? null,
    ...(declaredSources === undefined ? {} : { declaredSources }),
    labelWords: options.relationship.labelWords ?? [],
  }).map(toFamilyFinding);
  return {
    kind: "ok",
    findings: [...parseFindings, ...auditFindings],
    logRowRecords,
  };
}
