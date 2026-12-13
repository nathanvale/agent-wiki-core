import type { RecordId } from "../../../note-surface/rules.ts";
import type { WeeklyLogFileKey } from "../../../shared/local-day/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import type { ArchetypeTableState } from "../../archetypes/table/rules.ts";
import {
  type LogRowCount,
  type LogRowId,
  type LogRowSeal,
  type RawWeeklyLogFields,
  type WeeklyLogFinding,
  type WeeklyLogRelativePath,
  type WeeklyLogRow,
  logRowNumberOf,
  parseLogRowCount,
  parseLogRowId,
  parseLogRowSeal,
  weeklyLogHeader,
} from "../rules.ts";
import type { ChainLogRow } from "../seal/rules.ts";
import {
  parseRowDateAndWeek,
  parseRowEvidenceField,
  parseRowRecord,
  parseRowReferences,
  parseRowTextFields,
  rowFinding,
} from "./fields/rules.ts";
import { parseRawRowLine } from "./line/rules.ts";
import {
  buildWeeklyLogRowFromParsed,
  parseRowArchetypeField,
  parseRowKindField,
} from "./row/rules.ts";

export type ParsedWeeklyLogFile = {
  readonly path: WeeklyLogRelativePath;
  readonly fileKey: WeeklyLogFileKey;
};

export type WeeklyLogFileInput = ParsedWeeklyLogFile & {
  readonly text: string;
};

type WeeklyLogParseOutcome = {
  readonly rows: readonly WeeklyLogRow[];
  readonly chainRows: readonly ChainLogRow[];
  readonly findings: readonly WeeklyLogFinding[];
  readonly rowCount: LogRowCount;
};

type WeeklyLogParseState = {
  readonly sealCell: "stored" | "draft";
  readonly archetypeTable: ArchetypeTableState;
  expectedNextIdNumber: number;
  readonly seenRowsById: Map<LogRowId, RecordId>;
  readonly seenIdNumbers: Set<number>;
  readonly rows: WeeklyLogRow[];
  readonly chainRows: ChainLogRow[];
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
  const rowNumber = parsedId === null ? null : logRowNumberOf(parsedId);
  const expectedId = `L${String(state.expectedNextIdNumber)}`;
  if (parsedId === null || rowNumber === null) {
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

function parseRowCells(input: {
  readonly raw: RawWeeklyLogFields;
  readonly seal: LogRowSeal;
  readonly file: WeeklyLogFileInput;
  readonly line: number;
  readonly state: WeeklyLogParseState;
}):
  | { readonly ok: true; readonly row: WeeklyLogRow | null }
  | { readonly ok: false; readonly findings: readonly WeeklyLogFinding[] } {
  const { raw, seal, file, line, state } = input;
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
  const archetypeResult = parseRowArchetypeField({
    rawArchetype: raw.archetype,
    tableState: state.archetypeTable,
    path,
    line,
  });
  const kindResult = parseRowKindField({
    rawKind: raw.kind,
    archetype: archetypeResult.archetype,
    tableState: state.archetypeTable,
    path,
    line,
  });
  const trailing = parseRowTextFields({
    raw,
    path,
    line,
    sealCell: state.sealCell,
  });
  const evidence = parseRowEvidenceField({ raw: raw.evidence, path, line });
  const refsResult = parseRowReferences({
    rawRefs: raw.refs,
    kind: kindResult.resolved,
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
    ...archetypeResult.findings,
    ...(evidence.ok ? [] : [evidence.finding]),
    ...refsResult.findings,
  ];
  if (findings.length > 0) return { ok: false, findings };
  const row = buildWeeklyLogRowFromParsed({
    id: idResult.id,
    date: dateResult.date,
    week: dateResult.week,
    record: recordResult.record,
    resolvedKind: kindResult.resolved,
    what: trailing.what,
    eventDate: trailing.eventDate,
    evidence,
    refs: refsResult.refs,
    archetype: archetypeResult.archetype,
    level: trailing.level,
    seal,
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
  const seal = parseLogRowSeal(rawLineResult.raw.seal);
  state.chainRows.push({
    path: file.path,
    line,
    sealedRowText: rawLineResult.sealedRowText,
    seal,
  });
  const parsed = parseRowCells({
    raw: rawLineResult.raw,
    seal,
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

export function createWeeklyLogParseState(
  sealCell: "stored" | "draft",
  archetypeTable: ArchetypeTableState = { kind: "absent" },
): WeeklyLogParseState {
  return {
    sealCell,
    archetypeTable,
    expectedNextIdNumber: 1,
    seenRowsById: new Map(),
    seenIdNumbers: new Set(),
    rows: [],
    chainRows: [],
    findings: [],
  };
}

export function seedWeeklyLogParseState(
  existingRows: readonly WeeklyLogRow[],
  sealCell: "stored" | "draft",
  archetypeTable: ArchetypeTableState = { kind: "absent" },
): WeeklyLogParseState {
  const seenRowsById = new Map<LogRowId, RecordId>();
  const seenIdNumbers = new Set<number>();
  let highestIdNumber = 0;
  for (const row of existingRows) {
    const rowNumber = logRowNumberOf(row.id);
    if (rowNumber !== null) {
      if (rowNumber > highestIdNumber) highestIdNumber = rowNumber;
      seenIdNumbers.add(rowNumber);
    }
    seenRowsById.set(row.id, row.record);
  }
  return {
    sealCell,
    archetypeTable,
    expectedNextIdNumber: highestIdNumber + 1,
    seenRowsById,
    seenIdNumbers,
    rows: [],
    chainRows: [],
    findings: [],
  };
}

function collectChainRowsOnly(
  lines: readonly string[],
  dataLineEnd: number,
  file: WeeklyLogFileInput,
  state: WeeklyLogParseState,
): void {
  for (let index = 1; index < dataLineEnd; index += 1) {
    const rawLine = lines[index];
    if (rawLine === undefined) continue;
    const rawLineResult = parseRawRowLine({
      rawLine,
      path: file.path,
      line: index + 1,
    });
    if (!rawLineResult.ok) continue;
    state.chainRows.push({
      path: file.path,
      line: index + 1,
      sealedRowText: rawLineResult.sealedRowText,
      seal: parseLogRowSeal(rawLineResult.raw.seal),
    });
  }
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
  const hasTrailingNewline = file.text.endsWith("\n");
  const trimmedEnd = hasTrailingNewline ? file.text.slice(0, -1) : file.text;
  const lines = trimmedEnd === "" ? [] : trimmedEnd.split("\n");
  const dataLineEnd = hasTrailingNewline ? lines.length : lines.length - 1;
  if (file.text.startsWith("\uFEFF")) {
    state.findings.push(
      rowFinding({
        path: file.path,
        line: 1,
        kind: "log-file-shape",
        message: "Weekly log file starts with a UTF-8 BOM.",
      }),
    );
    collectChainRowsOnly(lines, dataLineEnd, file, state);
    return;
  }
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
    collectChainRowsOnly(lines, dataLineEnd, file, state);
    return;
  }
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
    chainRows: state.chainRows,
    findings: state.findings,
    rowCount,
  };
}

export function parseWeeklyLogFiles(
  files: readonly WeeklyLogFileInput[],
  options?: {
    readonly sealCell?: "stored" | "draft";
    readonly archetypeTable?: ArchetypeTableState;
  },
): WeeklyLogParseOutcome {
  const ordered = files.toSorted((left, right) =>
    textOrder(left.fileKey, right.fileKey),
  );
  const state = createWeeklyLogParseState(
    options?.sealCell ?? "stored",
    options?.archetypeTable ?? { kind: "absent" },
  );
  for (const file of ordered) {
    parseWeeklyLogFile(file, state);
  }
  return weeklyLogParseOutcome(state);
}
