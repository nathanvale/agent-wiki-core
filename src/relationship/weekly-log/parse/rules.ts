import type { RecordId } from "../../../note-surface/rules.ts";
import type {
  LocalDay,
  LogWeek,
  WeeklyLogFileKey,
} from "../../../shared/local-day/rules.ts";
import { hasControlCharacter, textOrder } from "../../../shared/text/rules.ts";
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

export type WeeklyLogFileInput = {
  readonly path: WeeklyLogRelativePath;
  readonly fileKey: WeeklyLogFileKey;
  readonly text: string;
};

type WeeklyLogParseOutcome = {
  readonly rows: readonly WeeklyLogRow[];
  readonly findings: readonly WeeklyLogFinding[];
  readonly rowCount: LogRowCount;
};

type ParseState = {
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
  readonly state: ParseState;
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
        rowFinding(
          path,
          line,
          "log-row-id",
          `Invalid row ID "${rawId}"; expected "${expectedId}".`,
        ),
      ],
    };
  }
  const rowNumber = logRowNumberOf(parsedId);
  if (state.seenIdNumbers.has(rowNumber)) {
    return {
      id: parsedId,
      rowNumber,
      findings: [
        rowFinding(
          path,
          line,
          "log-row-id",
          `Repeated row ID "${parsedId}"; expected "${expectedId}".`,
        ),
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
        rowFinding(
          path,
          line,
          "log-row-id",
          `Skipped row ID: got "${parsedId}", expected "${expectedId}".`,
        ),
      ],
    };
  }
  return {
    id: parsedId,
    rowNumber,
    findings: [
      rowFinding(
        path,
        line,
        "log-row-id",
        `Backwards row ID "${parsedId}"; expected "${expectedId}".`,
      ),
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

function parseDataLine(
  rawLine: string,
  file: WeeklyLogFileInput,
  line: number,
  state: ParseState,
): void {
  if (rawLine === "") {
    state.findings.push(
      rowFinding(file.path, line, "log-row-shape", "Empty row line."),
    );
    return;
  }
  const cells = rawLine.split("\t");
  const raw = rawFieldsFromCells(cells);
  if (raw === null) {
    state.expectedNextIdNumber += 1;
    state.findings.push(
      rowFinding(
        file.path,
        line,
        "log-row-shape",
        `Expected 12 tab-separated cells, found ${String(cells.length)}.`,
      ),
    );
    return;
  }
  if (cells.some((cell) => hasControlCharacter(cell))) {
    state.expectedNextIdNumber += 1;
    state.findings.push(
      rowFinding(
        file.path,
        line,
        "log-row-shape",
        "Row contains a disallowed control character.",
      ),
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
  const recordResult = parseRowRecord(raw.record, file.path, line);
  const kind = parseLogKind(raw.kind);
  const kindFindings =
    kind === null
      ? [
          rowFinding(
            file.path,
            line,
            "log-row-kind",
            `Unknown log kind "${raw.kind}".`,
          ),
        ]
      : [];
  const trailing = parseRowTextFields({ raw, path: file.path, line });
  const evidenceResult = parseRowEvidenceField(raw.evidence, file.path, line);
  const refsResult = parseRowReferences({
    rawRefs: raw.refs,
    kind,
    record: recordResult.record,
    currentRowNumber: idResult.rowNumber,
    seenRowsById: state.seenRowsById,
    path: file.path,
    line,
  });
  const rowFindings: readonly WeeklyLogFinding[] = [
    ...idResult.findings,
    ...dateResult.findings,
    ...recordResult.findings,
    ...kindFindings,
    ...trailing.findings,
    ...(evidenceResult.ok ? [] : [evidenceResult.finding]),
    ...refsResult.findings,
  ];
  if (idResult.id !== null && recordResult.record !== null) {
    if (!state.seenRowsById.has(idResult.id)) {
      state.seenRowsById.set(idResult.id, recordResult.record);
    }
  }
  if (rowFindings.length > 0) {
    state.findings.push(...rowFindings);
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
  }
}

function parseSingleFile(file: WeeklyLogFileInput, state: ParseState): void {
  if (file.text.startsWith("\uFEFF")) {
    state.findings.push(
      rowFinding(
        file.path,
        1,
        "log-file-shape",
        "Weekly log file starts with a UTF-8 BOM.",
      ),
    );
    return;
  }
  if (file.text.includes("\r")) {
    state.findings.push(
      rowFinding(
        file.path,
        1,
        "log-file-shape",
        "Weekly log file contains a carriage return; use LF line endings only.",
      ),
    );
    return;
  }
  if (file.text.length === 0 || !file.text.endsWith("\n")) {
    const lastLine = Math.max(1, file.text.split("\n").length);
    state.findings.push(
      rowFinding(
        file.path,
        lastLine,
        "log-file-shape",
        "Weekly log file must end with a single LF newline.",
      ),
    );
  }
  const trimmedEnd = file.text.endsWith("\n")
    ? file.text.slice(0, -1)
    : file.text;
  const lines = trimmedEnd === "" ? [] : trimmedEnd.split("\n");
  const header = lines[0];
  if (header !== weeklyLogHeader) {
    state.findings.push(
      rowFinding(
        file.path,
        1,
        "log-header-invalid",
        `Invalid weekly log header; expected "${weeklyLogHeader}".`,
      ),
    );
    return;
  }
  for (let index = 1; index < lines.length; index += 1) {
    const rawLine = lines[index];
    if (rawLine === undefined) continue;
    parseDataLine(rawLine, file, index + 1, state);
  }
}

export function parseWeeklyLogFiles(
  files: readonly WeeklyLogFileInput[],
): WeeklyLogParseOutcome {
  const ordered = files.toSorted((left, right) =>
    textOrder(left.fileKey, right.fileKey),
  );
  const state: ParseState = {
    expectedNextIdNumber: 1,
    seenRowsById: new Map(),
    seenIdNumbers: new Set(),
    rows: [],
    findings: [],
  };
  for (const file of ordered) {
    parseSingleFile(file, state);
  }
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
