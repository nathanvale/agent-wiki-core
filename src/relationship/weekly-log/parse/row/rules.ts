import type { RecordId } from "../../../../note-surface/rules.ts";
import type {
  LocalDay,
  LogWeek,
  WeeklyLogFileKey,
} from "../../../../shared/local-day/rules.ts";
import {
  type CoreLogKind,
  type LogEventDate,
  type LogRowId,
  type LogRowPrivacyLevel,
  type LogRowSeal,
  type LogRowSummaryText,
  type WeeklyLogEvidenceEntry,
  type WeeklyLogFinding,
  type WeeklyLogRelativePath,
  type WeeklyLogRow,
  logKindEntry,
  parseLogKind,
} from "../../rules.ts";
import { type parseRowEvidenceField, rowFinding } from "../fields/rules.ts";

export function parseRowKindField(input: {
  readonly rawKind: string;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
}): {
  readonly kind: CoreLogKind | null;
  readonly findings: readonly WeeklyLogFinding[];
} {
  const kind = parseLogKind(input.rawKind);
  if (kind !== null) return { kind, findings: [] };
  return {
    kind: null,
    findings: [
      rowFinding({
        path: input.path,
        line: input.line,
        kind: "log-row-kind",
        message: "Unknown log kind.",
      }),
    ],
  };
}

function buildWeeklyLogRow(input: {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly week: LogWeek;
  readonly record: RecordId;
  readonly kind: CoreLogKind;
  readonly what: LogRowSummaryText;
  readonly eventDate: LogEventDate;
  readonly evidence: readonly [
    WeeklyLogEvidenceEntry,
    ...WeeklyLogEvidenceEntry[],
  ];
  readonly refs: readonly LogRowId[];
  readonly level: LogRowPrivacyLevel;
  readonly seal: LogRowSeal;
  readonly file: WeeklyLogRelativePath;
  readonly fileKey: WeeklyLogFileKey;
  readonly line: number;
}): WeeklyLogRow | null {
  const base = {
    id: input.id,
    date: input.date,
    week: input.week,
    record: input.record,
    what: input.what,
    eventDate: input.eventDate,
    evidence: input.evidence,
    archetype: { kind: "core" as const },
    level: input.level,
    seal: input.seal,
    file: input.file,
    fileKey: input.fileKey,
    line: input.line,
  };
  const entry = logKindEntry(input.kind);
  if (entry.requiresRefs) {
    const [firstRef, ...restRefs] = input.refs;
    if (firstRef === undefined) return null;
    return {
      ...base,
      kind: entry.kind,
      refs: [firstRef, ...restRefs],
    };
  }
  return {
    ...base,
    kind: entry.kind,
    refs: input.refs,
  };
}

export function buildWeeklyLogRowFromParsed(input: {
  readonly id: LogRowId | null;
  readonly date: LocalDay | null;
  readonly week: LogWeek | null;
  readonly record: RecordId | null;
  readonly kind: CoreLogKind | null;
  readonly what: LogRowSummaryText | null;
  readonly eventDate: LogEventDate | null;
  readonly evidence: ReturnType<typeof parseRowEvidenceField>;
  readonly refs: readonly LogRowId[];
  readonly level: LogRowPrivacyLevel | null;
  readonly seal: LogRowSeal;
  readonly file: WeeklyLogRelativePath;
  readonly fileKey: WeeklyLogFileKey;
  readonly line: number;
}): WeeklyLogRow | null {
  if (
    input.id === null ||
    input.date === null ||
    input.week === null ||
    input.record === null ||
    input.kind === null ||
    input.what === null ||
    input.eventDate === null ||
    input.level === null ||
    !input.evidence.ok
  ) {
    return null;
  }
  return buildWeeklyLogRow({
    id: input.id,
    date: input.date,
    week: input.week,
    record: input.record,
    kind: input.kind,
    what: input.what,
    eventDate: input.eventDate,
    evidence: input.evidence.entries,
    refs: input.refs,
    level: input.level,
    seal: input.seal,
    file: input.file,
    fileKey: input.fileKey,
    line: input.line,
  });
}
