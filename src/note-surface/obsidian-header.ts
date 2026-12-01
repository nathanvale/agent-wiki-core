import {
  headerEntryValuesEqual,
  headerFieldsEqual,
} from "../note-contract/header-values/rules.ts";
import { headerPattern, unixLineEndings } from "../shared/rules.ts";
import { fieldsOf } from "../shared/values.ts";
import { joinRawLines, splitRawLines } from "./obsidian-section-edit.ts";
import type { RawLine } from "./obsidian-section-edit.ts";
import type { SurfaceFault } from "./rules.ts";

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
const nonKeyLineStartPattern = /^[ \t#]/;
const listItemLinePattern = /^-(?:[ \t]|$)/;
const colonSeparatorPattern = /:(?:[ \t]|$)/;
const quotedKeyColonPattern = /^[ \t]*:(?:[ \t]|$)/;

function findDoubleQuotedKeyEnd(text: string): number {
  for (let index = 1; index < text.length; index += 1) {
    if (text[index] === "\\") {
      index += 1;
      continue;
    }
    if (text[index] === '"') return index;
  }
  return -1;
}

function findSingleQuotedKeyEnd(text: string): number {
  for (let index = 1; index < text.length; index += 1) {
    if (text[index] !== "'") continue;
    if (text[index + 1] === "'") {
      index += 1;
      continue;
    }
    return index;
  }
  return -1;
}

function parseSingleYamlKey(keyToken: string): string | null {
  try {
    const parsed = fieldsOf(Bun.YAML.parse(`${keyToken}: null`));
    if (parsed === null) return null;
    const keys = Object.keys(parsed);
    return keys.length === 1 ? (keys[0] ?? null) : null;
  } catch {
    return null;
  }
}

function parseQuotedTopLevelKey(lineText: string): string | null {
  const end = lineText.startsWith('"')
    ? findDoubleQuotedKeyEnd(lineText)
    : findSingleQuotedKeyEnd(lineText);
  if (end === -1) return null;
  if (!quotedKeyColonPattern.test(lineText.slice(end + 1))) return null;
  return parseSingleYamlKey(lineText.slice(0, end + 1));
}

function parseTopLevelKey(lineText: string): string | null {
  if (
    lineText.length === 0 ||
    nonKeyLineStartPattern.test(lineText) ||
    listItemLinePattern.test(lineText)
  ) {
    return null;
  }
  if (lineText.startsWith('"') || lineText.startsWith("'")) {
    return parseQuotedTopLevelKey(lineText);
  }
  const colonMatch = colonSeparatorPattern.exec(lineText);
  if (colonMatch === null) return null;
  const rawKey = lineText.slice(0, colonMatch.index).trimEnd();
  if (rawKey.length === 0) return null;
  return parseSingleYamlKey(rawKey);
}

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
    const trimmed = (rawLines[endLine - 1]?.text ?? "").trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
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
    const key = parseTopLevelKey(rawLines[index]?.text ?? "");
    if (key === null) {
      index += 1;
      continue;
    }
    let scan = index + 1;
    while (
      scan < closingLine &&
      parseTopLevelKey(rawLines[scan]?.text ?? "") === null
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

type StrictFrontMatterParse =
  | { readonly kind: "ok"; readonly headerFields: Record<string, unknown> }
  | { readonly kind: "missing" }
  | { readonly kind: "invalid"; readonly detail: string };

function parseFrontMatterStrict(noteText: string): StrictFrontMatterParse {
  const content = unixLineEndings(noteText.replace(/^\uFEFF/, ""));
  const matched = headerPattern.exec(content);
  if (matched === null) return { kind: "missing" };
  const block = matched[1] ?? "";
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(block);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      kind: "invalid",
      detail: `front matter YAML cannot be parsed (${detail})`,
    };
  }
  if (parsed === null || parsed === undefined) {
    return { kind: "ok", headerFields: {} };
  }
  const fields = fieldsOf(parsed);
  if (fields === null) {
    return {
      kind: "invalid",
      detail: "front matter YAML is not a key-value mapping",
    };
  }
  return { kind: "ok", headerFields: fields };
}

function findUnintendedKeyChange(
  baseHeaderFields: Readonly<Record<string, unknown>>,
  producedHeaderFields: Readonly<Record<string, unknown>>,
  writtenKeys: ReadonlySet<string>,
): string | null {
  for (const [key, value] of Object.entries(baseHeaderFields)) {
    if (writtenKeys.has(key)) continue;
    if (
      !Object.hasOwn(producedHeaderFields, key) ||
      !headerEntryValuesEqual(value, producedHeaderFields[key])
    ) {
      return key;
    }
  }
  for (const key of Object.keys(producedHeaderFields)) {
    if (writtenKeys.has(key)) continue;
    if (!Object.hasOwn(baseHeaderFields, key)) {
      return key;
    }
  }
  return null;
}

export function checkBaseFrontMatterParseable(
  rawText: string,
): SurfaceFault | null {
  const parsed = parseFrontMatterStrict(rawText);
  if (parsed.kind !== "invalid") return null;
  return {
    kind: "invalid-edit",
    repair: `Fix the note's front matter before writing header fields: ${parsed.detail}.`,
  };
}

export function verifyProducedFrontMatter(
  nextText: string,
  baseHeaderFields: Readonly<Record<string, unknown>>,
  plannedHeaderFields: Readonly<Record<string, unknown>>,
  writtenKeys: ReadonlySet<string>,
): SurfaceFault | null {
  const parsed = parseFrontMatterStrict(nextText);
  if (parsed.kind === "missing") {
    return {
      kind: "invalid-edit",
      repair:
        "Produced note has no valid YAML front matter block after applying header field edits.",
    };
  }
  if (parsed.kind === "invalid") {
    return {
      kind: "invalid-edit",
      repair: `Produced note has invalid front matter after applying header field edits: ${parsed.detail}.`,
    };
  }
  const unintendedKey = findUnintendedKeyChange(
    baseHeaderFields,
    parsed.headerFields,
    writtenKeys,
  );
  if (unintendedKey !== null) {
    return {
      kind: "invalid-edit",
      repair: `Header field edit would alter unnamed key "${unintendedKey}"; fix the note's front matter formatting before retrying.`,
    };
  }
  if (!headerFieldsEqual(parsed.headerFields, plannedHeaderFields)) {
    return {
      kind: "invalid-edit",
      repair:
        "Produced front matter does not match the planned header fields; fix the note's front matter formatting before retrying.",
    };
  }
  return null;
}
