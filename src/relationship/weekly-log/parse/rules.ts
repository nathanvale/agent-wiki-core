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
  hasWeeklyLogControlCharacter,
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

export type WeeklyLogParseState = {
  expectedNextIdNumber: number;
  readonly seenRowsById: Map<LogRowId, RecordId>;
  readonly seenIdNumbers: Set<number>;
  readonly rows: WeeklyLogRow[];
  readonly findings: WeeklyLogFinding[];
};

function rawFieldsFromCells(
  cells: readonly string[],
): RawWeeklyLogFields | null {
  if (cells.length !== 12) return null;
  const [
    id,
    date,
    week,
    record,
    kind,
    what,
    event,
    evidence,
    refs,
    archetype,
    level,
    seal,
  ] = cells;
  if (
    id === undefined ||
    date === undefined ||
    week === undefined ||
    record === undefined ||
    kind === undefined ||
    what === undefined ||
    event === undefined ||
    evidence === undefined ||
    refs === undefined ||
    archetype === undefined ||
    level === undefined ||
    seal === undefined
  ) {
    return null;
  }
  return {
    id,
    date,
    week,
    record,
    kind,
    what,
    event,
    evidence,
    refs,
    archetype,
    level,
    seal,
  };
}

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
          message: `Invalid row ID "${rawId}"; expected "${expectedId}".`,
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

function parseDataLine(input: {
  readonly rawLine: string;
  readonly file: WeeklyLogFileInput;
  readonly line: number;
  readonly state: WeeklyLogParseState;
}): void {
  const { rawLine, file, line, state } = input;
  if (rawLine === "") {
    state.findings.push(
      rowFinding({
        path: file.path,
        line,
        kind: "log-row-shape",
        message: "Empty row line.",
      }),
    );
    return;
  }
  if (rawLine.includes("\r")) {
    state.expectedNextIdNumber += 1;
    state.findings.push(
      rowFinding({
        path: file.path,
        line,
        kind: "log-row-shape",
        message:
          "Carriage return characters are not allowed; use LF line endings.",
      }),
    );
    return;
  }
  const cells = rawLine.split("\t");
  const raw = rawFieldsFromCells(cells);
  if (raw === null) {
    state.expectedNextIdNumber += 1;
    state.findings.push(
      rowFinding({
        path: file.path,
        line,
        kind: "log-row-shape",
        message: `Expected 12 tab-separated cells, found ${String(cells.length)}.`,
      }),
    );
    return;
  }
  if (
    cells.some(
      (cell, index) => index !== 5 && hasWeeklyLogControlCharacter(cell),
    )
  ) {
    state.expectedNextIdNumber += 1;
    state.findings.push(
      rowFinding({
        path: file.path,
        line,
        kind: "log-row-shape",
        message: "Row contains a disallowed control character.",
      }),
    );
    return;
  }
  const idResult = parseRowIdCell({
    rawId: raw.id,
    path: file.path,
    line,
    state,
  });
  const dateResult = parseRowDateAndWeek({
    rawDate: raw.date,
    rawWeek: raw.week,
    fileKey: file.fileKey,
    path: file.path,
    line,
  });
  const recordResult = parseRowRecord({
    rawRecord: raw.record,
    path: file.path,
    line,
  });
  const kind = parseLogKind(raw.kind);
  const kindFindings =
    kind === null
      ? [
          rowFinding({
            path: file.path,
            line,
            kind: "log-row-kind",
            message: `Unknown log kind "${raw.kind}".`,
          }),
        ]
      : [];
  const trailing = parseRowTextFields({ raw, path: file.path, line });
  const evidenceResult = parseRowEvidenceField({
    raw: raw.evidence,
    path: file.path,
    line,
  });
  const refsResult = parseRowReferences({
    rawRefs: raw.refs,
    kind,
    record: recordResult.record,
    currentRowNumber: idResult.rowNumber,
    seenRowsById: state.seenRowsById,
    path: file.path,
    line,
  });
  const rowFindings: WeeklyLogFinding[] = [];
  for (const finding of idResult.findings) rowFindings.push(finding);
  for (const finding of dateResult.findings) rowFindings.push(finding);
  for (const finding of recordResult.findings) rowFindings.push(finding);
  for (const finding of kindFindings) rowFindings.push(finding);
  for (const finding of trailing.findings) rowFindings.push(finding);
  if (!evidenceResult.ok) rowFindings.push(evidenceResult.finding);
  for (const finding of refsResult.findings) rowFindings.push(finding);
  if (rowFindings.length > 0) {
    for (const finding of rowFindings) {
      state.findings.push(finding);
    }
    return;
  }
  if (
    idResult.id === null ||
    dateResult.date === null ||
    dateResult.week === null ||
    recordResult.record === null ||
    kind === null ||
    trailing.what === null ||
    trailing.eventDate === null ||
    trailing.level === null ||
    !evidenceResult.ok
  ) {
    return;
  }
  const built = buildWeeklyLogRow({
    id: idResult.id,
    date: dateResult.date,
    week: dateResult.week,
    record: recordResult.record,
    kind,
    what: trailing.what,
    eventDate: trailing.eventDate,
    evidence: evidenceResult.entries,
    refs: refsResult.refs,
    level: trailing.level,
    file: file.path,
    fileKey: file.fileKey,
    line,
  });
  if (built !== null) {
    state.rows.push(built);
    state.seenRowsById.set(built.id, built.record);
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
