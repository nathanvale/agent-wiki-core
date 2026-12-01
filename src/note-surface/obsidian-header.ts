import { headerEntryValuesEqual } from "../note-contract/header-values/rules.ts";
import { joinRawLines, splitRawLines } from "./obsidian-section-edit.ts";
import type { RawLine } from "./obsidian-section-edit.ts";

const alwaysQuotedHeaderKeys: ReadonlySet<string> = new Set([
  "summary",
  "next_time",
  "last_chapter",
  "quiet_on_record",
]);

const yamlReservedScalars: ReadonlySet<string> = new Set([
  "true",
  "false",
  "null",
  "yes",
  "no",
  "on",
  "off",
  "y",
  "n",
]);

const plainLowercaseWordPattern = /^[a-z][a-z0-9_-]*$/;
const topLevelKeyPattern = /^([A-Za-z0-9_][A-Za-z0-9_.-]*):(?:[ \t]|$)/;

type HeaderKeySpan = {
  readonly key: string;
  readonly startLine: number;
  readonly endLine: number;
};

type HeaderFieldDiff = {
  readonly removedKeys: ReadonlySet<string>;
  readonly updatedKeys: ReadonlySet<string>;
  readonly insertedKeys: ReadonlySet<string>;
};

function isPlainLowercaseWord(value: string): boolean {
  return (
    plainLowercaseWordPattern.test(value) && !yamlReservedScalars.has(value)
  );
}

function formatScalarValue(key: string, value: string): string {
  if (alwaysQuotedHeaderKeys.has(key)) {
    return JSON.stringify(value);
  }
  return isPlainLowercaseWord(value) ? value : JSON.stringify(value);
}

function formatListItem(item: string): string {
  return isPlainLowercaseWord(item) ? item : JSON.stringify(item);
}

function formatHeaderFieldLine(key: string, value: unknown): string {
  if (typeof value === "string") {
    return `${key}: ${formatScalarValue(key, value)}`;
  }
  if (Array.isArray(value)) {
    const items = value.map((item) =>
      typeof item === "string" ? formatListItem(item) : JSON.stringify(item),
    );
    return `${key}: [${items.join(", ")}]`;
  }
  return `${key}: ${JSON.stringify(value)}`;
}

function computeHeaderFieldDiff(
  baseHeaderFields: Readonly<Record<string, unknown>>,
  targetHeaderFields: Readonly<Record<string, unknown>>,
): HeaderFieldDiff {
  const removedKeys = new Set<string>();
  const updatedKeys = new Set<string>();
  const insertedKeys = new Set<string>();

  for (const key of Object.keys(baseHeaderFields)) {
    if (!Object.hasOwn(targetHeaderFields, key)) {
      removedKeys.add(key);
    }
  }
  for (const [key, value] of Object.entries(targetHeaderFields)) {
    if (!Object.hasOwn(baseHeaderFields, key)) {
      insertedKeys.add(key);
    } else if (!headerEntryValuesEqual(baseHeaderFields[key], value)) {
      updatedKeys.add(key);
    }
  }
  return { removedKeys, updatedKeys, insertedKeys };
}

function findClosingDelimiterLine(rawLines: readonly RawLine[]): number | null {
  const first = rawLines[0];
  if (first === undefined || first.text.replace(/^\uFEFF/, "") !== "---") {
    return null;
  }
  for (let index = 1; index < rawLines.length; index += 1) {
    if (rawLines[index]?.text === "---") {
      return index;
    }
  }
  return null;
}

function trimSpanTrailingTrivia(
  rawLines: readonly RawLine[],
  startLine: number,
  scanEnd: number,
): number {
  let endLine = scanEnd;
  while (endLine > startLine + 1) {
    const text = rawLines[endLine - 1]?.text ?? "";
    if (text.trim() === "" || text.startsWith("#")) {
      endLine -= 1;
    } else {
      break;
    }
  }
  return endLine;
}

function parseHeaderKeySpans(
  rawLines: readonly RawLine[],
  closingLine: number,
): readonly HeaderKeySpan[] {
  const spans: HeaderKeySpan[] = [];
  let index = 1;
  while (index < closingLine) {
    const match = topLevelKeyPattern.exec(rawLines[index]?.text ?? "");
    const key = match?.[1];
    if (key === undefined) {
      index += 1;
      continue;
    }
    let scan = index + 1;
    while (
      scan < closingLine &&
      !topLevelKeyPattern.test(rawLines[scan]?.text ?? "")
    ) {
      scan += 1;
    }
    const endLine = trimSpanTrailingTrivia(rawLines, index, scan);
    spans.push({ key, startLine: index, endLine });
    index = scan;
  }
  return spans;
}

type PlannedHeaderInsertions = {
  readonly insertBeforeFirstKey: readonly RawLine[];
  readonly insertAfterSpanStart: ReadonlyMap<number, readonly RawLine[]>;
};

function planHeaderInsertions(
  targetHeaderFields: Readonly<Record<string, unknown>>,
  spans: readonly HeaderKeySpan[],
  diff: HeaderFieldDiff,
  eol: string,
): PlannedHeaderInsertions {
  const spanByKey = new Map<string, HeaderKeySpan>(
    spans.map((span) => [span.key, span]),
  );
  const insertBeforeFirstKey: RawLine[] = [];
  const insertAfterSpanStart = new Map<number, RawLine[]>();
  let lastSurvivingStart: number | null = null;

  for (const [key, value] of Object.entries(targetHeaderFields)) {
    const existing = spanByKey.get(key);
    if (existing !== undefined && !diff.removedKeys.has(key)) {
      lastSurvivingStart = existing.startLine;
      continue;
    }
    if (!diff.insertedKeys.has(key) && !diff.updatedKeys.has(key)) {
      continue;
    }
    const line: RawLine = { text: formatHeaderFieldLine(key, value), eol };
    if (lastSurvivingStart === null) {
      insertBeforeFirstKey.push(line);
    } else {
      const bucket = insertAfterSpanStart.get(lastSurvivingStart);
      if (bucket === undefined) {
        insertAfterSpanStart.set(lastSurvivingStart, [line]);
      } else {
        bucket.push(line);
      }
    }
  }

  return { insertBeforeFirstKey, insertAfterSpanStart };
}

function prependFrontMatter(
  rawText: string,
  eol: string,
  targetHeaderFields: Readonly<Record<string, unknown>>,
): string {
  const headerLines = [
    "---",
    ...Object.entries(targetHeaderFields).map(([key, value]) =>
      formatHeaderFieldLine(key, value),
    ),
    "---",
  ].join(eol);
  if (rawText.length === 0) {
    return `${headerLines}${eol}`;
  }
  return `${headerLines}${eol}${eol}${rawText}`;
}

function emitHeaderSpan(
  output: RawLine[],
  rawLines: readonly RawLine[],
  span: HeaderKeySpan,
  diff: HeaderFieldDiff,
  targetHeaderFields: Readonly<Record<string, unknown>>,
  insertions: PlannedHeaderInsertions,
  eol: string,
): void {
  if (diff.removedKeys.has(span.key)) return;
  if (diff.updatedKeys.has(span.key)) {
    output.push({
      text: formatHeaderFieldLine(span.key, targetHeaderFields[span.key]),
      eol,
    });
  } else {
    output.push(...rawLines.slice(span.startLine, span.endLine));
  }
  const trailing = insertions.insertAfterSpanStart.get(span.startLine);
  if (trailing !== undefined) {
    output.push(...trailing);
  }
}

export function applyHeaderFieldEditsToNote(
  rawText: string,
  eol: "\r\n" | "\n",
  baseHeaderFields: Readonly<Record<string, unknown>>,
  targetHeaderFields: Readonly<Record<string, unknown>>,
): string {
  const diff = computeHeaderFieldDiff(baseHeaderFields, targetHeaderFields);
  if (
    diff.removedKeys.size === 0 &&
    diff.updatedKeys.size === 0 &&
    diff.insertedKeys.size === 0
  ) {
    return rawText;
  }

  const rawLines = splitRawLines(rawText);
  const closingLine = findClosingDelimiterLine(rawLines);
  if (closingLine === null) {
    return prependFrontMatter(rawText, eol, targetHeaderFields);
  }

  const spans = parseHeaderKeySpans(rawLines, closingLine);
  const insertions = planHeaderInsertions(targetHeaderFields, spans, diff, eol);
  const spanByStart = new Map<number, HeaderKeySpan>(
    spans.map((span) => [span.startLine, span]),
  );
  const firstSurvivingStart =
    spans.find((span) => !diff.removedKeys.has(span.key))?.startLine ??
    closingLine;

  const output: RawLine[] = rawLines[0] === undefined ? [] : [rawLines[0]];
  let index = 1;
  let emittedLeading = insertions.insertBeforeFirstKey.length === 0;

  while (index < closingLine) {
    if (!emittedLeading && index === firstSurvivingStart) {
      output.push(...insertions.insertBeforeFirstKey);
      emittedLeading = true;
    }
    const span = spanByStart.get(index);
    if (span !== undefined) {
      emitHeaderSpan(
        output,
        rawLines,
        span,
        diff,
        targetHeaderFields,
        insertions,
        eol,
      );
      index = span.endLine;
      continue;
    }
    const line = rawLines[index];
    if (line !== undefined) output.push(line);
    index += 1;
  }

  if (!emittedLeading) output.push(...insertions.insertBeforeFirstKey);
  output.push(...rawLines.slice(closingLine));
  return joinRawLines(output);
}
