import { headerEntryValuesEqual } from "../note-contract/header-values/rules.ts";
import { fieldsOf } from "../shared/values.ts";
import { joinRawLines, splitRawLines } from "./obsidian-section-edit.ts";
import type { RawLine } from "./obsidian-section-edit.ts";

const nonKeyLineStartPattern = /^[ \t#]/;
const listItemLinePattern = /^-(?:[ \t]|$)/;
const colonSeparatorPattern = /:(?:[ \t]|$)/;
const quotedKeyColonPattern = /^[ \t]*:(?:[ \t]|$)/;

export type HeaderKeySpan = {
  readonly key: string;
  readonly startLine: number;
  readonly endLine: number;
};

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

export function closingHeaderLine(rawLines: readonly RawLine[]): number | null {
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

function parseKeySpanValue(
  rawLines: readonly RawLine[],
  startLine: number,
  endLine: number,
  key: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  const snippet = rawLines
    .slice(startLine, endLine)
    .map((line) => line.text)
    .join("\n");
  try {
    const parsed = fieldsOf(Bun.YAML.parse(snippet));
    if (parsed === null || !Object.hasOwn(parsed, key)) {
      return { ok: false };
    }
    return { ok: true, value: parsed[key] };
  } catch {
    return { ok: false };
  }
}

function trimSpanTrailingTrivia(
  rawLines: readonly RawLine[],
  startLine: number,
  scanEnd: number,
  key: string,
): number {
  const full = parseKeySpanValue(rawLines, startLine, scanEnd, key);
  if (!full.ok) return scanEnd;
  let endLine = scanEnd;
  while (endLine > startLine + 1) {
    const trimmed = (rawLines[endLine - 1]?.text ?? "").trim();
    if (trimmed !== "" && !trimmed.startsWith("#")) {
      break;
    }
    const candidate = parseKeySpanValue(rawLines, startLine, endLine - 1, key);
    if (!candidate.ok || !headerEntryValuesEqual(candidate.value, full.value)) {
      break;
    }
    endLine -= 1;
  }
  return endLine;
}

export function parseHeaderKeySpans(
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
    const endLine = trimSpanTrailingTrivia(rawLines, index, scan, key);
    spans.push({ key, startLine: index, endLine });
    index = scan;
  }
  return spans;
}

export function frontMatterOutsideWrittenKeys(
  noteText: string,
  writtenKeys: ReadonlySet<string>,
): string | null {
  const rawLines = splitRawLines(noteText);
  const closingLine = closingHeaderLine(rawLines);
  if (closingLine === null) return null;
  const spans = parseHeaderKeySpans(rawLines, closingLine);
  const excludedLines = new Set<number>();
  for (const span of spans) {
    if (!writtenKeys.has(span.key)) continue;
    for (let line = span.startLine; line < span.endLine; line += 1) {
      excludedLines.add(line);
    }
  }
  const kept: RawLine[] = [];
  for (let index = 0; index <= closingLine; index += 1) {
    if (!excludedLines.has(index)) {
      const line = rawLines[index];
      if (line !== undefined) kept.push(line);
    }
  }
  return joinRawLines(kept);
}

export function isEmptyFrontMatterBlock(text: string): boolean {
  const lines = splitRawLines(text);
  return (
    lines.length === 2 &&
    lines[0]?.text.replace(/^\uFEFF/, "") === "---" &&
    lines[1]?.text === "---"
  );
}
