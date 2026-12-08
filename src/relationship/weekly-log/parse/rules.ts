import type { RecordId } from "../../../note-surface/rules.ts";
import type {
  LocalDay,
  LogWeek,
  WeeklyLogFileKey,
} from "../../../shared/local-day/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import {
  type CoreLogKind,
  type LogEventDate,
  type LogRowCount,
  type LogRowId,
  type LogRowPrivacyLevel,
  type LogRowSummaryText,
  type RawWeeklyLogFields,
  type WeeklyLogEvidenceEntry,
  type WeeklyLogFinding,
  type WeeklyLogRelativePath,
  type WeeklyLogRow,
  logKindEntry,
  logRowNumberOf,
  parseLogKind,
  parseLogRowCount,
  parseLogRowId,
  weeklyLogHeader,
} from "../rules.ts";
import {
  parseRowDateAndWeek,
  parseRowEvidenceField,
  parseRowRecord,
  parseRowReferences,
  parseRowTextFields,
  rowFinding,
} from "./fields/rules.ts";
import { parseRawRowLine } from "./line/rules.ts";

export type ParsedWeeklyLogFile = {
  readonly path: WeeklyLogRelativePath;
  readonly fileKey: WeeklyLogFileKey;
};

export type WeeklyLogFileInput = ParsedWeeklyLogFile & {
  readonly text: string;
};

type WeeklyLogParseOutcome = {
  readonly rows: readonly WeeklyLogRow[];
  readonly findings: readonly WeeklyLogFinding[];
  readonly rowCount: LogRowCount;
};

type WeeklyLogParseState = {
  expectedNextIdNumber: number;
  readonly seenRowsById: Map<LogRowId, RecordId>;
  readonly seenIdNumbers: Set<number>;
  readonly rows: WeeklyLogRow[];
  readonly findings: WeeklyLogFinding[];
};

function parseRowIdCell(input: {
  readonly rawId: string;
  readonly path: WeeklyLogRelativePath;
  readonly line: number;
  readonly state: WeeklyLogParseState;
}): {
  readonly id: LogRowId | null;
  readonly rowNumber: number | null;
  readonly findings: readonly WeeklyLogFinding[];
} {
  const { rawId, path, line, state } = input;
  const parsedId = parseLogRowId(rawId);
  const expectedId = `L${String(state.expectedNextIdNumber)}`;
  if (parsedId === null) {
    state.expectedNextIdNumber += 1;
    return {
      id: null,
      rowNumber: null,
      findings: [
        rowFinding({
          path,
          line,
          kind: "log-row-id",
          message: `Invalid row ID; expected "${expectedId}".`,
        }),
      ],
    };
  }
  const rowNumber = logRowNumberOf(parsedId);
  if (state.seenIdNumbers.has(rowNumber)) {
    return {
      id: parsedId,
      rowNumber,
      findings: [
        rowFinding({
          path,
          line,
          kind: "log-row-id",
          message: `Repeated row ID "${parsedId}"; expected "${expectedId}".`,
        }),
      ],
    };
  }
  state.seenIdNumbers.add(rowNumber);
  if (rowNumber === state.expectedNextIdNumber) {
    state.expectedNextIdNumber += 1;
    return { id: parsedId, rowNumber, findings: [] };
  }
  if (rowNumber > state.expectedNextIdNumber) {
    state.expectedNextIdNumber = rowNumber + 1;
    return {
      id: parsedId,
      rowNumber,
      findings: [
        rowFinding({
          path,
          line,
          kind: "log-row-id",
          message: `Skipped row ID: got "${parsedId}", expected "${expectedId}".`,
        }),
      ],
    };
  }
  return {
    id: parsedId,
    rowNumber,
    findings: [
      rowFinding({
        path,
        line,
        kind: "log-row-id",
        message: `Backwards row ID "${parsedId}"; expected "${expectedId}".`,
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
    seal: { kind: "unsealed" as const },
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

function parseRowKindCell(input: {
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

function buildWeeklyLogRowFromParsed(input: {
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
    file: input.file,
    fileKey: input.fileKey,
    line: input.line,
  });
}

function parseRowCells(input: {
  readonly raw: RawWeeklyLogFields;
  readonly file: WeeklyLogFileInput;
  readonly line: number;
  readonly state: WeeklyLogParseState;
}):
  | { readonly ok: true; readonly row: WeeklyLogRow | null }
  | { readonly ok: false; readonly findings: readonly WeeklyLogFinding[] } {
  const { raw, file, line, state } = input;
  const { path } = file;
  const idResult = parseRowIdCell({ rawId: raw.id, path, line, state });
  const dateResult = parseRowDateAndWeek({
    rawDate: raw.date,
    rawWeek: raw.week,
    fileKey: file.fileKey,
    path,
    line,
  });
  const recordResult = parseRowRecord({ rawRecord: raw.record, path, line });
  const kindResult = parseRowKindCell({ rawKind: raw.kind, path, line });
  const trailing = parseRowTextFields({ raw, path, line });
  const evidence = parseRowEvidenceField({ raw: raw.evidence, path, line });
  const refsResult = parseRowReferences({
    rawRefs: raw.refs,
    kind: kindResult.kind,
    record: recordResult.record,
    currentRowNumber: idResult.rowNumber,
    seenRowsById: state.seenRowsById,
    path,
    line,
  });
  const findings: readonly WeeklyLogFinding[] = [
    ...idResult.findings,
    ...dateResult.findings,
    ...recordResult.findings,
    ...kindResult.findings,
    ...trailing.findings,
    ...(evidence.ok ? [] : [evidence.finding]),
    ...refsResult.findings,
  ];
  if (findings.length > 0) return { ok: false, findings };
  const row = buildWeeklyLogRowFromParsed({
    id: idResult.id,
    date: dateResult.date,
    week: dateResult.week,
    record: recordResult.record,
    kind: kindResult.kind,
    what: trailing.what,
    eventDate: trailing.eventDate,
    evidence,
    refs: refsResult.refs,
    level: trailing.level,
    file: path,
    fileKey: file.fileKey,
    line,
  });
  return { ok: true, row };
}

function parseDataLine(input: {
  readonly rawLine: string;
  readonly file: WeeklyLogFileInput;
  readonly line: number;
  readonly state: WeeklyLogParseState;
}): void {
  const { rawLine, file, line, state } = input;
  const rawLineResult = parseRawRowLine({ rawLine, path: file.path, line });
  if (!rawLineResult.ok) {
    if (rawLineResult.incrementExpectedId) state.expectedNextIdNumber += 1;
    state.findings.push(rawLineResult.finding);
    return;
  }
  const parsed = parseRowCells({
    raw: rawLineResult.raw,
    file,
    line,
    state,
  });
  if (!parsed.ok) {
    for (const finding of parsed.findings) {
      state.findings.push(finding);
    }
    return;
  }
  if (parsed.row !== null) {
    state.rows.push(parsed.row);
    state.seenRowsById.set(parsed.row.id, parsed.row.record);
  }
}

export function createWeeklyLogParseState(): WeeklyLogParseState {
  return {
    expectedNextIdNumber: 1,
    seenRowsById: new Map(),
    seenIdNumbers: new Set(),
    rows: [],
    findings: [],
  };
}

export function seedWeeklyLogParseState(
  existingRows: readonly WeeklyLogRow[],
): WeeklyLogParseState {
  const seenRowsById = new Map<LogRowId, RecordId>();
  const seenIdNumbers = new Set<number>();
  let highestIdNumber = 0;
  for (const row of existingRows) {
    const rowNumber = logRowNumberOf(row.id);
    if (rowNumber > highestIdNumber) highestIdNumber = rowNumber;
    seenRowsById.set(row.id, row.record);
    seenIdNumbers.add(rowNumber);
  }
  return {
    expectedNextIdNumber: highestIdNumber + 1,
    seenRowsById,
    seenIdNumbers,
    rows: [],
    findings: [],
  };
}

export function parseWeeklyLogDataLine(input: {
  readonly rawLine: string;
  readonly file: WeeklyLogFileInput;
  readonly line: number;
  readonly state: WeeklyLogParseState;
}): void {
  parseDataLine(input);
}

export function parseWeeklyLogFile(
  file: WeeklyLogFileInput,
  state: WeeklyLogParseState,
): void {
  if (file.text.startsWith("\uFEFF")) {
    state.findings.push(
      rowFinding({
        path: file.path,
        line: 1,
        kind: "log-file-shape",
        message: "Weekly log file starts with a UTF-8 BOM.",
      }),
    );
    return;
  }
  const hasTrailingNewline = file.text.endsWith("\n");
  if (file.text.length === 0 || !hasTrailingNewline) {
    const lastLine = Math.max(1, file.text.split("\n").length);
    state.findings.push(
      rowFinding({
        path: file.path,
        line: lastLine,
        kind: "log-file-shape",
        message: "Weekly log file must end with a single LF newline.",
      }),
    );
  }
  const trimmedEnd = hasTrailingNewline ? file.text.slice(0, -1) : file.text;
  const lines = trimmedEnd === "" ? [] : trimmedEnd.split("\n");
  const header = lines[0];
  if (header !== undefined && header.includes("\r")) {
    state.findings.push(
      rowFinding({
        path: file.path,
        line: 1,
        kind: "log-row-shape",
        message:
          "Carriage return characters are not allowed; use LF line endings.",
      }),
    );
  }
  const cleanedHeader =
    header === undefined ? undefined : header.replaceAll("\r", "");
  if (cleanedHeader !== weeklyLogHeader) {
    state.findings.push(
      rowFinding({
        path: file.path,
        line: 1,
        kind: "log-header-invalid",
        message: `Invalid weekly log header; expected "${weeklyLogHeader}".`,
      }),
    );
    return;
  }
  const dataLineEnd = hasTrailingNewline ? lines.length : lines.length - 1;
  for (let index = 1; index < dataLineEnd; index += 1) {
    const rawLine = lines[index];
    if (rawLine === undefined) continue;
    parseDataLine({ rawLine, file, line: index + 1, state });
  }
}

export function weeklyLogParseOutcome(
  state: WeeklyLogParseState,
): WeeklyLogParseOutcome {
  const rowCount = parseLogRowCount(state.rows.length);
  if (rowCount === null) {
    throw new Error("Row count must be a non-negative integer.");
  }
  return {
    rows: state.rows,
    findings: state.findings,
    rowCount,
  };
}

export function parseWeeklyLogFiles(
  files: readonly WeeklyLogFileInput[],
): WeeklyLogParseOutcome {
  const ordered = files.toSorted((left, right) =>
    textOrder(left.fileKey, right.fileKey),
  );
  const state = createWeeklyLogParseState();
  for (const file of ordered) {
    parseWeeklyLogFile(file, state);
  }
  return weeklyLogParseOutcome(state);
}
