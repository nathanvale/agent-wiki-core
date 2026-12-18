import {
  contactValues,
  withoutContactValues,
} from "../../../../contact-values/rules.ts";
import { ingestionStringShapes } from "../../../../ingestion/rules.ts";
import type { RecordId } from "../../../../note-surface/rules.ts";
import {
  type LocalDay,
  type LogWeek,
  type WeeklyLogFileKey,
  parseIsoWeekOfLocalDay,
  parseLocalDay,
  parseLogWeek,
} from "../../../../shared/local-day/rules.ts";
import type { ResolvedLogKind } from "../../../archetypes/log-kinds/rules.ts";
import {
  hasNoteLinkReference,
  noteLinkReferenceText,
} from "../../../link-guard/rules.ts";
import { parseEvidenceEntry } from "../../../section/claim-evidence/rules.ts";
import {
  type LogEventDate,
  type LogRowId,
  type LogRowPrivacyLevel,
  type LogRowSummaryText,
  type RawWeeklyLogFields,
  type WeeklyLogEvidenceEntry,
  type WeeklyLogFinding,
  type WeeklyLogFindingKind,
  type WeeklyLogRelativePath,
  logRowNumberOf,
  parseEventDate,
  parseLogRowId,
  parseLogRowSummaryText,
} from "../../rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

const recordIdPattern = new RegExp(ingestionStringShapes.recordId);

export function rowFinding(input: {
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
  readonly kind: WeeklyLogFindingKind;
  readonly message: string;
}): WeeklyLogFinding {
  const { path, line, kind, message } = input;
  return {
    path,
    line,
    kind,
    detail: `${path}:${String(line)}: ${withoutContactValues(message, { mode: "note-body" })}`,
  };
}

export function parseRowEvidenceField(input: {
  readonly raw: string;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}):
  | {
      readonly ok: true;
      readonly entries: readonly [
        WeeklyLogEvidenceEntry,
        ...WeeklyLogEvidenceEntry[],
      ];
    }
  | { readonly ok: false; readonly finding: WeeklyLogFinding } {
  const { raw, path, line } = input;
  if (raw === "" || raw === "-") {
    return {
      ok: false,
      finding: rowFinding({
        path,
        line,
        kind: "log-row-evidence",
        message:
          "Evidence cell is empty; cite at least one source locator or chapter reference.",
      }),
    };
  }
  const parsed: WeeklyLogEvidenceEntry[] = [];
  for (const part of raw.split(", ")) {
    if (part.length === 0 || part.trim() !== part) {
      return {
        ok: false,
        finding: rowFinding({
          path,
          line,
          kind: "log-row-evidence",
          message: "Malformed evidence entry in evidence cell.",
        }),
      };
    }
    if (hasNoteLinkReference(part)) {
      return {
        ok: false,
        finding: rowFinding({
          path,
          line,
          kind: "shape-link-wrapped",
          message: noteLinkReferenceText,
        }),
      };
    }
    const entry = parseEvidenceEntry(part);
    if (
      entry.kind === "locator" ||
      entry.kind === "chapter" ||
      entry.kind === "link"
    ) {
      parsed.push(entry);
    } else if (entry.kind === "link-malformed") {
      return {
        ok: false,
        finding: rowFinding({
          path,
          line,
          kind: "evidence-link-malformed",
          message: refusalLine({
            problem: "Malformed link reference in evidence cell.",
            repair:
              'cite a valid link reference ("link x" followed by 24 lowercase hex digits).',
          }),
        }),
      };
    } else {
      return {
        ok: false,
        finding: rowFinding({
          path,
          line,
          kind: "log-row-evidence",
          message:
            "Malformed evidence entry; expected a source locator, chapter reference, or link reference.",
        }),
      };
    }
  }
  const [first, ...rest] = parsed;
  if (first === undefined) {
    return {
      ok: false,
      finding: rowFinding({
        path,
        line,
        kind: "log-row-evidence",
        message:
          "Evidence cell is empty; cite at least one source locator or chapter reference.",
      }),
    };
  }
  return { ok: true, entries: [first, ...rest] };
}

function checkDateAgainstWeekAndFile(input: {
  readonly date: LocalDay;
  readonly week: LogWeek | null;
  readonly fileKey: WeeklyLogFileKey;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): readonly WeeklyLogFinding[] {
  const { date, week, fileKey, path, line } = input;
  const expected = parseIsoWeekOfLocalDay(date);
  if (expected === null) {
    return [
      rowFinding({
        path,
        line,
        kind: "log-row-date",
        message:
          "Date falls outside the representable four-digit ISO week-year range.",
      }),
    ];
  }
  const findings: WeeklyLogFinding[] = [];
  if (week !== null && week !== expected.week) {
    findings.push(
      rowFinding({
        path,
        line,
        kind: "log-row-week",
        message: `Week "${week}" does not match date "${date}" (expected "${expected.week}").`,
      }),
    );
  }
  if (expected.fileKey > fileKey) {
    findings.push(
      rowFinding({
        path,
        line,
        kind: "log-row-date",
        message: `Date "${date}" falls in ISO week-year ${expected.fileKey}, which is later than file year ${fileKey}.`,
      }),
    );
  }
  return findings;
}

export function parseRowDateAndWeek(input: {
  readonly rawDate: string;
  readonly rawWeek: string;
  readonly fileKey: WeeklyLogFileKey;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): {
  readonly date: LocalDay | null;
  readonly week: LogWeek | null;
  readonly findings: readonly WeeklyLogFinding[];
} {
  const { rawDate, rawWeek, fileKey, path, line } = input;
  const findings: WeeklyLogFinding[] = [];
  const date = parseLocalDay(rawDate);
  if (date === null) {
    findings.push(
      rowFinding({
        path,
        line,
        kind: "log-row-date",
        message: "Invalid local date; expected YYYY-MM-DD.",
      }),
    );
  }
  const week = parseLogWeek(rawWeek);
  if (week === null) {
    findings.push(
      rowFinding({
        path,
        line,
        kind: "log-row-week",
        message: "Invalid ISO week; expected YYYY-Www.",
      }),
    );
  }
  if (date !== null) {
    findings.push(
      ...checkDateAgainstWeekAndFile({ date, week, fileKey, path, line }),
    );
  }
  return { date, week, findings };
}

function parseSingleRefPart(input: {
  readonly part: string;
  readonly isDone: boolean;
  readonly record: RecordId | null;
  readonly currentRowNumber: number | null;
  readonly seenRowsById: ReadonlyMap<LogRowId, RecordId>;
  readonly seenInRow: Set<LogRowId>;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}):
  | { readonly ok: true; readonly id: LogRowId }
  | { readonly ok: false; readonly finding: WeeklyLogFinding } {
  const {
    part,
    isDone,
    record,
    currentRowNumber,
    seenRowsById,
    seenInRow,
    path,
    line,
  } = input;
  const refId = parseLogRowId(part);
  if (refId === null) {
    return {
      ok: false,
      finding: rowFinding({
        path,
        line,
        kind: "log-row-refs",
        message: "Invalid row ID in refs.",
      }),
    };
  }
  if (seenInRow.has(refId)) {
    return {
      ok: false,
      finding: rowFinding({
        path,
        line,
        kind: "log-row-refs",
        message: `Duplicate row ID "${refId}" in refs.`,
      }),
    };
  }
  seenInRow.add(refId);
  const targetRecord = seenRowsById.get(refId);
  if (targetRecord === undefined) {
    const refNum = logRowNumberOf(refId);
    const message =
      currentRowNumber !== null &&
      (refNum === null || refNum >= currentRowNumber)
        ? `Ref "${refId}" does not name an earlier row.`
        : `Ref "${refId}" names a missing row.`;
    return {
      ok: false,
      finding: rowFinding({ path, line, kind: "log-row-refs", message }),
    };
  }
  if (record !== null && targetRecord !== record) {
    return {
      ok: false,
      finding: rowFinding({
        path,
        line,
        kind: isDone ? "done-refs" : "log-row-refs",
        message: isDone
          ? refusalLine({
              problem: `Done row ref "${refId}" belongs to record "${targetRecord}", not "${record}".`,
              repair: `cite an earlier open row ID for record "${record}".`,
            })
          : `Ref "${refId}" belongs to record "${targetRecord}", not "${record}".`,
      }),
    };
  }
  return { ok: true, id: refId };
}

export function parseRowReferences(input: {
  readonly rawRefs: string;
  readonly kind: Extract<ResolvedLogKind, { readonly ok: true }> | null;
  readonly record: RecordId | null;
  readonly currentRowNumber: number | null;
  readonly seenRowsById: ReadonlyMap<LogRowId, RecordId>;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): {
  readonly refs: readonly LogRowId[];
  readonly findings: readonly WeeklyLogFinding[];
} {
  const { rawRefs, kind, record, currentRowNumber, seenRowsById, path, line } =
    input;
  const isDone =
    kind !== null && kind.kind.kind === "core" && kind.kind.name === "done";
  if (rawRefs === "-") {
    if (kind !== null && kind.requiresRefs) {
      return {
        refs: [],
        findings: [
          rowFinding({
            path,
            line,
            kind: isDone ? "done-refs" : "log-row-refs",
            message: isDone
              ? refusalLine({
                  problem:
                    'Log kind "done" requires at least one earlier open row ID in refs.',
                  repair:
                    "cite an earlier row ID of kind next-time, commitment, plan, booking, or care for this record.",
                })
              : `Log kind "${kind.kind.name}" requires at least one earlier row ID in refs.`,
          }),
        ],
      };
    }
    return { refs: [], findings: [] };
  }
  const findings: WeeklyLogFinding[] = [];
  const refs: LogRowId[] = [];
  const seenInRow = new Set<LogRowId>();
  for (const part of rawRefs.split(", ")) {
    const single = parseSingleRefPart({
      part,
      isDone,
      record,
      currentRowNumber,
      seenRowsById,
      seenInRow,
      path,
      line,
    });
    if (single.ok) {
      refs.push(single.id);
    } else {
      findings.push(single.finding);
    }
  }
  return { refs, findings };
}

export function parseRowRecord(input: {
  readonly rawRecord: string;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): {
  readonly record: RecordId | null;
  readonly findings: readonly WeeklyLogFinding[];
} {
  const { rawRecord, path, line } = input;
  if (contactValues(rawRecord, { mode: "strict" }).length > 0) {
    return {
      record: null,
      findings: [
        rowFinding({
          path,
          line,
          kind: "log-row-record",
          message: "Record ID contains a contact value.",
        }),
      ],
    };
  }
  if (rawRecord === "-" || !recordIdPattern.test(rawRecord)) {
    return {
      record: null,
      findings: [
        rowFinding({
          path,
          line,
          kind: "log-row-record",
          message: "Invalid record ID; expected a valid record ID.",
        }),
      ],
    };
  }
  return { record: rawRecord, findings: [] };
}

export function parseRowTextFields(input: {
  readonly raw: RawWeeklyLogFields;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
  readonly sealCell: "stored" | "draft";
}): {
  readonly what: LogRowSummaryText | null;
  readonly eventDate: LogEventDate | null;
  readonly level: LogRowPrivacyLevel | null;
  readonly findings: readonly WeeklyLogFinding[];
} {
  const { raw, path, line, sealCell } = input;
  const findings: WeeklyLogFinding[] = [];
  const what = parseLogRowSummaryText(raw.what);
  if (what === null) {
    findings.push(
      rowFinding({
        path,
        line,
        kind: "log-row-what",
        message: "Row summary must be 1 to 200 visible characters and not '-'.",
      }),
    );
  }
  const eventDate = parseEventDate(raw.event);
  if (eventDate === null) {
    findings.push(
      rowFinding({
        path,
        line,
        kind: "log-row-event-date",
        message:
          "Invalid event date; expected '-', a date (YYYY, YYYY-MM, YYYY-MM-DD), or an ascending span.",
      }),
    );
  }
  const level: LogRowPrivacyLevel | null =
    raw.level === "normal" || raw.level === "high" || raw.level === "strictest"
      ? raw.level
      : null;
  if (level === null) {
    findings.push(
      rowFinding({
        path,
        line,
        kind: "log-row-level",
        message:
          'Invalid privacy level; expected "normal", "high" or "strictest".',
      }),
    );
  }
  if (sealCell === "draft" && raw.seal !== "-") {
    findings.push(
      rowFinding({
        path,
        line,
        kind: "log-row-seal",
        message: "Seal cell must be '-'.",
      }),
    );
  }
  return { what, eventDate, level, findings };
}
