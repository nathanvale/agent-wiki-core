import { readHeaderFieldSpans } from "../note-contract/header-text/keys/rules.ts";
import { isRecordId } from "../note-name/rules.ts";
import {
  bodyStartLineAfterHeader,
  headerPattern,
  markdownSectionSpans,
  nextFence,
  headerStartPattern,
} from "./rules.ts";
import type { baseFields, Note, RecordIdReading } from "./rules.ts";
import {
  dateProperty,
  fieldsOf,
  headerAliasLoopRefusal,
  nonBlank,
  texts,
  unixLineEndings,
} from "./values.ts";

export {
  bodyOf,
  folderOf,
  rawSectionsOf,
  splitMarkdownSections,
} from "./rules.ts";
export type { MarkdownFile, MarkdownSection, Note } from "./rules.ts";

type BaseFieldName = keyof typeof baseFields;

function headerField(
  headerFields: Readonly<Record<string, unknown>>,
  field: BaseFieldName,
): unknown {
  return headerFields[field];
}

export function parseNote(path: string, text: string): Note {
  const content = unixLineEndings(text.replace(/^\uFEFF/, ""));
  const outcome = parseHeaderOutcome(content);
  const properties = outcome.kind === "ok" ? outcome.properties : {};
  const recordIdReading = recordIdReadingOf(outcome);
  return {
    path,
    text: content,
    family: nonBlank(headerField(properties, "family")),
    tags: texts(headerField(properties, "tags")),
    title: nonBlank(headerField(properties, "title")),
    summary: nonBlank(headerField(properties, "summary")),
    created: dateProperty(headerField(properties, "created")),
    replacedBy: nonBlank(headerField(properties, "replaced_by")),
    aliases: texts(headerField(properties, "aliases")),
    recordId: recordIdReading.kind === "id" ? recordIdReading.recordId : null,
    recordIdReading,
    variant: nonBlank(headerField(properties, "variant")),
    headerFields: properties,
  };
}

type HeaderParseOutcome =
  | { readonly kind: "none"; readonly body: string }
  | {
      readonly kind: "ok";
      readonly block: string;
      readonly properties: Record<string, unknown>;
      readonly body: string;
    }
  | {
      readonly kind: "invalid";
      readonly block: string;
      readonly detail: string;
      readonly body: string;
    };

export function parseHeaderOutcome(text: string): HeaderParseOutcome {
  const content = unixLineEndings(text.replace(/^\uFEFF/, ""));
  const matched = headerPattern.exec(content);
  if (matched === null) {
    const opening = headerStartPattern.exec(content);
    if (opening !== null) {
      return {
        kind: "invalid",
        block: content.slice(opening[0].length),
        detail: "front matter starts with --- without a closing --- line",
        body: "",
      };
    }
    return { kind: "none", body: content };
  }
  const block = matched[1] ?? "";
  const body = content.slice(matched[0].length);
  if (block.trim() === "") {
    return { kind: "ok", block, properties: {}, body };
  }
  try {
    const parsed: unknown = Bun.YAML.parse(block);
    const loopRefusal = headerAliasLoopRefusal(parsed);
    if (loopRefusal !== null) {
      return {
        kind: "invalid",
        block,
        detail: loopRefusal,
        body,
      };
    }
    const properties = fieldsOf(parsed);
    if (properties === null) {
      return {
        kind: "invalid",
        block,
        detail: "front matter must be a YAML mapping of key-value fields",
        body,
      };
    }
    return { kind: "ok", block, properties, body };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { kind: "invalid", block, detail, body };
  }
}

function stringValuesFrom(value: unknown): readonly string[] {
  if (typeof value === "string") {
    return value === "" ? [] : [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      typeof item === "string" && item !== "" ? [item] : [],
    );
  }
  return [];
}

function unclearRecordIdReading(values: readonly unknown[]): RecordIdReading {
  const seenCandidates = new Set<string>();
  const candidates: string[] = [];
  const seenMalformed = new Set<string>();
  const malformedValues: string[] = [];
  for (const value of values) {
    for (const item of stringValuesFrom(value)) {
      if (isRecordId(item)) {
        if (seenCandidates.has(item)) continue;
        seenCandidates.add(item);
        candidates.push(item);
        continue;
      }
      if (seenMalformed.has(item)) continue;
      seenMalformed.add(item);
      malformedValues.push(item);
    }
  }
  return { kind: "unclear", candidates, malformedValues };
}

function spanValuesOf(
  spans: readonly { readonly ok: boolean; readonly value?: unknown }[],
): readonly unknown[] {
  return spans.flatMap((span) => (span.ok ? [span.value] : []));
}

function recordIdReadingOf(outcome: HeaderParseOutcome): RecordIdReading {
  const key = "record_id" satisfies BaseFieldName;
  switch (outcome.kind) {
    case "none":
      return { kind: "absent" };
    case "invalid": {
      const spans = readHeaderFieldSpans(outcome.block, key);
      if (spans.length === 0) return { kind: "absent" };
      return unclearRecordIdReading(spanValuesOf(spans));
    }
    case "ok": {
      if (!Object.hasOwn(outcome.properties, key)) {
        return { kind: "absent" };
      }
      const value = outcome.properties[key];
      const spans = readHeaderFieldSpans(outcome.block, key);
      if (spans.length > 1) {
        return unclearRecordIdReading([...spanValuesOf(spans), value]);
      }
      if (value === null || value === "") {
        return { kind: "blank" };
      }
      if (typeof value === "string" && isRecordId(value)) {
        return { kind: "id", recordId: value };
      }
      return unclearRecordIdReading([value]);
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function parseHeader(text: string): {
  readonly block: string;
  readonly properties: Record<string, unknown>;
  readonly body: string;
} {
  const outcome = parseHeaderOutcome(text);
  switch (outcome.kind) {
    case "none":
      return { block: "", properties: {}, body: outcome.body };
    case "ok":
      return {
        block: outcome.block,
        properties: outcome.properties,
        body: outcome.body,
      };
    case "invalid":
      return { block: outcome.block, properties: {}, body: outcome.body };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function normalized(name: string): string {
  return name.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

function inlineCodeSpanStep(
  line: string,
  start: number,
): { readonly nextCursor: number; readonly literal: string } {
  let openEnd = start;
  while (openEnd < line.length && line[openEnd] === "`") {
    openEnd += 1;
  }
  const tickCount = openEnd - start;
  let cursor = openEnd;
  while (cursor < line.length) {
    if (line[cursor] !== "`") {
      cursor += 1;
      continue;
    }
    let closeEnd = cursor;
    while (closeEnd < line.length && line[closeEnd] === "`") {
      closeEnd += 1;
    }
    if (closeEnd - cursor === tickCount) {
      return { nextCursor: closeEnd, literal: "" };
    }
    cursor = closeEnd;
  }
  return { nextCursor: openEnd, literal: line.slice(start, openEnd) };
}

const asciiPunctuationPattern = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;
const lineStartCommentPattern = /^ {0,3}<!--/;

function isEscapedPunctuation(line: string, cursor: number): boolean {
  return (
    line[cursor] === "\\" &&
    cursor + 1 < line.length &&
    asciiPunctuationPattern.test(line[cursor + 1] ?? "")
  );
}

function stepEscapedOrCodeSpan(
  line: string,
  cursor: number,
  preserveCodeWidth: boolean,
): { readonly nextCursor: number; readonly text: string } | null {
  if (isEscapedPunctuation(line, cursor)) {
    return { nextCursor: cursor + 2, text: line.slice(cursor, cursor + 2) };
  }
  if (line[cursor] === "`") {
    const step = inlineCodeSpanStep(line, cursor);
    const text =
      preserveCodeWidth && step.literal === ""
        ? " ".repeat(step.nextCursor - cursor)
        : step.literal;
    return { nextCursor: step.nextCursor, text };
  }
  return null;
}

function stripInlineCodeAndComments(
  line: string,
  initiallyInComment: boolean,
): { readonly text: string; readonly inComment: boolean } {
  let inComment = initiallyInComment;
  let cursor = 0;
  let output = "";
  while (cursor < line.length) {
    if (inComment) {
      const close = line.indexOf("-->", cursor);
      if (close === -1) {
        return { text: output, inComment: true };
      }
      cursor = close + 3;
      inComment = false;
      continue;
    }
    const token = stepEscapedOrCodeSpan(line, cursor, false);
    if (token !== null) {
      output += token.text;
      cursor = token.nextCursor;
      continue;
    }
    if (line.startsWith("<!--", cursor)) {
      inComment = true;
      cursor += 2;
      continue;
    }
    output += line[cursor] ?? "";
    cursor += 1;
  }
  return { text: output, inComment };
}

function lineStartCommentStates(lines: readonly string[]): readonly boolean[] {
  const states: boolean[] = [];
  let fence: string | null = null;
  let inComment = false;
  for (const rawLine of lines) {
    states.push(inComment);
    const clean = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (inComment) {
      if (clean.includes("-->")) {
        inComment = false;
      }
      continue;
    }
    const updatedFence = nextFence(fence, clean);
    if (fence !== null || updatedFence !== null) {
      fence = updatedFence;
      continue;
    }
    const matched = lineStartCommentPattern.exec(clean);
    if (matched !== null) {
      const openIndex = matched[0].length - 4;
      inComment = clean.indexOf("-->", openIndex + 2) === -1;
    }
  }
  return states;
}

function stripCodeFromSectionLines(
  lines: readonly string[],
  initialInComment = false,
): string {
  const output: string[] = [];
  let fence: string | null = null;
  let inComment = initialInComment;
  for (const rawLine of lines) {
    const hasCr = rawLine.endsWith("\r");
    const clean = hasCr ? rawLine.slice(0, -1) : rawLine;
    if (!inComment) {
      const updatedFence = nextFence(fence, clean);
      if (fence === null && updatedFence !== null) {
        fence = updatedFence;
        output.push("");
        continue;
      }
      if (fence !== null) {
        fence = updatedFence;
        continue;
      }
    }
    const stripped = stripInlineCodeAndComments(clean, inComment);
    inComment = stripped.inComment;
    output.push(hasCr ? `${stripped.text}\r` : stripped.text);
  }
  return output.join("\n");
}

function splitSectionBodies(
  text: string,
  transformHeading: (heading: string) => string,
): Map<string, string> {
  const body = text.replace(headerPattern, "");
  const lines = body.split("\n");
  const commentStates = lineStartCommentStates(lines);
  const spans = markdownSectionSpans(lines, 0, 2);
  const sections = new Map<string, string>();
  for (const span of spans) {
    const headingLine = lines[span.headingLine] ?? "";
    const headingEol = headingLine.endsWith("\r") ? "\r\n" : "\n";
    const bodyLines = lines.slice(span.bodyStartLine, span.bodyEndLine);
    const hasTrailingNewline = span.bodyEndLine < lines.length;
    const initialInComment = commentStates[span.bodyStartLine] ?? false;
    const sectionText =
      span.headingLine === lines.length - 1
        ? ""
        : bodyLines.length === 0
          ? headingEol
          : `${headingEol}${stripCodeFromSectionLines(bodyLines, initialInComment)}${hasTrailingNewline ? "\n" : ""}`;
    const name = transformHeading(span.name);
    sections.set(name, `${sections.get(name) ?? ""}${sectionText}`);
  }
  return sections;
}

export function sectionBodies(text: string): Map<string, string> {
  return splitSectionBodies(unixLineEndings(text), (heading) => heading);
}

export function sectionsOf(note: {
  readonly text: string;
}): Map<string, string> {
  return splitSectionBodies(note.text, (heading) => heading.toLowerCase());
}

type BodyLine = {
  readonly line: number;
  readonly text: string;
};

function maskInlineCodeSpans(line: string): string {
  let cursor = 0;
  let output = "";
  while (cursor < line.length) {
    const token = stepEscapedOrCodeSpan(line, cursor, true);
    if (token !== null) {
      output += token.text;
      cursor = token.nextCursor;
      continue;
    }
    output += line[cursor] ?? "";
    cursor += 1;
  }
  return output;
}

export function bodyLinesWithoutCode(text: string): readonly BodyLine[] {
  const normalizedText = unixLineEndings(text.replace(/^\uFEFF/, ""));
  const startLine = bodyStartLineAfterHeader(normalizedText);
  const lines = normalizedText.split("\n");
  const result: BodyLine[] = [];
  let fence: string | null = null;
  for (let index = startLine; index < lines.length; index += 1) {
    const current = lines[index] ?? "";
    const updatedFence = nextFence(fence, current);
    if (fence !== null || updatedFence !== null) {
      fence = updatedFence;
      continue;
    }
    result.push({
      line: index + 1,
      text: maskInlineCodeSpans(current),
    });
  }
  return result;
}
