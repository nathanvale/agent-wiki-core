import type {
  HeaderFieldWrite,
  HeaderValue,
} from "../../note-surface/rules.ts";
import {
  headerRenderings,
  isBlockList,
  renderHeaderField,
} from "./renderings/rules.ts";
import type { HeaderRendering } from "./renderings/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

const cyclicYamlAliasText = "cyclic YAML alias";

type ValueWalkFrame = {
  readonly node: object;
  readonly children: readonly unknown[];
  index: number;
};

function childValues(node: object): readonly unknown[] {
  return Array.isArray(node) ? node : Object.values(node);
}

export function headerAliasLoopRefusal(value: unknown): string | null {
  if (value === null || typeof value !== "object") return null;
  const visiting = new Set<object>([value]);
  const visited = new Set<object>();
  const stack: ValueWalkFrame[] = [
    { node: value, children: childValues(value), index: 0 },
  ];
  while (stack.length > 0) {
    const frame = stack.at(-1);
    if (frame === undefined) break;
    if (frame.index >= frame.children.length) {
      stack.pop();
      visiting.delete(frame.node);
      visited.add(frame.node);
      continue;
    }
    const child = frame.children[frame.index];
    frame.index += 1;
    if (child === null || typeof child !== "object") continue;
    if (visiting.has(child)) return cyclicYamlAliasText;
    if (visited.has(child)) continue;
    visiting.add(child);
    stack.push({ node: child, children: childValues(child), index: 0 });
  }
  return null;
}

type TextLine = { readonly text: string; readonly eol: string };

type HeaderLines = {
  readonly lines: readonly TextLine[];
  readonly closing: number;
  readonly eol: "\r\n" | "\n";
  readonly fields: Readonly<Record<string, unknown>>;
};

type HeaderRead =
  | { readonly ok: true; readonly header: HeaderLines }
  | { readonly ok: false; readonly repair: string };

type SpanEdit = {
  readonly end: number;
  readonly lines: readonly string[];
};

type InsertedField = {
  readonly field: string;
  readonly lines: readonly string[];
};

type PlannedEdits = {
  readonly spans: ReadonlyMap<number, SpanEdit>;
  readonly inserts: ReadonlyMap<number, readonly InsertedField[]>;
};

type HeaderTextOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly repair: string };

type HeaderTextFieldsOutcome =
  | {
      readonly ok: true;
      readonly fields: Readonly<Record<string, unknown>>;
      readonly closingLine: number;
      readonly eol: "\r\n" | "\n";
    }
  | { readonly ok: false; readonly repair: string };

function textLines(text: string): readonly TextLine[] {
  const parts = text.split("\n");
  return parts.map((part, index) => {
    const carriage = part.endsWith("\r");
    return {
      text: carriage ? part.slice(0, -1) : part,
      eol: `${carriage ? "\r" : ""}${index === parts.length - 1 ? "" : "\n"}`,
    };
  });
}

function joinLines(lines: readonly TextLine[]): string {
  return lines.map((line) => `${line.text}${line.eol}`).join("");
}

type ParsedFields =
  | { readonly ok: true; readonly fields: Record<string, unknown> }
  | { readonly ok: false; readonly detail: string };

function parsedFields(block: string): ParsedFields {
  try {
    const parsed: unknown = Bun.YAML.parse(block);
    if (parsed === null || parsed === undefined) {
      return { ok: true, fields: {} };
    }
    const loopRefusal = headerAliasLoopRefusal(parsed);
    if (loopRefusal !== null) {
      return { ok: false, detail: loopRefusal };
    }
    if (typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, detail: "they are not a list of named values" };
    }
    return { ok: true, fields: Object.fromEntries(Object.entries(parsed)) };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

function readHeaderLines(text: string): HeaderRead {
  const lines = textLines(text);
  const first = (lines[0]?.text ?? "").replace(/^\uFEFF/, "");
  const closing = lines.findIndex(
    (line, index) => index > 0 && line.text === "---",
  );
  if (first !== "---" || closing === -1) {
    return {
      ok: false,
      repair:
        "The note has no header fields between two --- lines; nothing was written. Add them and run the command again.",
    };
  }
  const block = lines
    .slice(1, closing)
    .map((line) => line.text)
    .join("\n");
  const parsed = parsedFields(block);
  if (!parsed.ok) {
    return {
      ok: false,
      repair: `The note's header fields do not parse (${parsed.detail}); nothing was written. Fix them by hand and run the command again.`,
    };
  }
  const eol = lines[0]?.eol === "\r\n" ? "\r\n" : "\n";
  return { ok: true, header: { lines, closing, eol, fields: parsed.fields } };
}

export function readHeaderTextFields(text: string): HeaderTextFieldsOutcome {
  const read = readHeaderLines(text);
  if (!read.ok) return read;
  return {
    ok: true,
    fields: read.header.fields,
    closingLine: read.header.closing,
    eol: read.header.eol,
  };
}

export function headerParseRefusal(text: string): string | null {
  const read = readHeaderLines(text);
  return read.ok ? null : read.repair;
}

function spanEnd(lines: readonly TextLine[], start: number, closing: number) {
  let end = start + 1;
  while (end < closing) {
    const text = lines[end]?.text ?? "";
    if (!text.startsWith(" ") && !text.startsWith("- ")) break;
    end += 1;
  }
  return end;
}

function isTopLevelLine(text: string): boolean {
  return text !== "" && !/^[ \t#]/.test(text) && !text.startsWith("- ");
}

function keyOfBlock(text: string): string | null {
  const parsed = parsedFields(text);
  const keys = parsed.ok ? Object.keys(parsed.fields) : [];
  return keys.length === 1 ? (keys[0] ?? null) : null;
}

function keyOfLine(text: string): string | null {
  return isTopLevelLine(text) ? keyOfBlock(text) : null;
}

function keyOfSpan(header: HeaderLines, index: number): string | null {
  const text = header.lines[index]?.text ?? "";
  if (!isTopLevelLine(text)) return null;
  const direct = keyOfBlock(text);
  if (direct !== null) return direct;
  const end = spanEnd(header.lines, index, header.closing);
  if (end === index + 1) return null;
  return keyOfBlock(
    header.lines
      .slice(index, end)
      .map((line) => line.text)
      .join("\n"),
  );
}

function spanStarts(header: HeaderLines, field: string): readonly number[] {
  const starts: number[] = [];
  for (let index = 1; index < header.closing; index += 1) {
    if (keyOfSpan(header, index) === field) {
      starts.push(index);
    }
  }
  return starts;
}

function lineOfKey(header: HeaderLines, key: string): number | null {
  for (let index = 1; index < header.closing; index += 1) {
    if (keyOfLine(header.lines[index]?.text ?? "") === key) return index;
  }
  return null;
}

const formsWritten =
  "a plain or double-quoted value, a boolean or number value, a flow list or a two-space block list";

function spanRefusal(
  header: HeaderLines,
  field: string,
  starts: readonly number[],
  renderings: readonly HeaderRendering[],
): string | null {
  const held = Object.hasOwn(header.fields, field);
  if (starts.length > 1) {
    return refusalLine({
      problem: `Header field "${field}" appears ${String(starts.length)} times in the header fields; nothing was written.`,
      repair: "keep one line for it and run the command again.",
    });
  }
  const [start] = starts;
  if (start === undefined && !held) return null;
  if (
    start === undefined ||
    !(header.lines[start]?.text ?? "").startsWith(`${field}:`)
  ) {
    return refusalLine({
      problem: `Header field "${field}" has no line of its own starting "${field}:", such as a quoted key; nothing was written.`,
      repair: `write it as ${field}: at the start of a line, or remove it, and run the command again.`,
    });
  }
  const lines = header.lines
    .slice(start, spanEnd(header.lines, start, header.closing))
    .map((line) => line.text);
  const value = held ? header.fields[field] : undefined;
  if (
    held &&
    renderings.some((rendering) => rendering.holds(field, lines, value))
  ) {
    return null;
  }
  return refusalLine({
    problem: `Header field "${field}" is not in a form this surface writes (${formsWritten}); the owner's form is kept and nothing was written.`,
    repair:
      "put it in one of those forms, or remove it, and run the command again.",
  });
}

function writtenNames(writes: readonly HeaderFieldWrite[]): readonly string[] {
  return [...new Set(writes.map((write) => write.name))];
}

function insertionLine(
  header: HeaderLines,
  planned: Readonly<Record<string, unknown>>,
  field: string,
): number | string {
  const order = Object.keys(planned);
  const anchor = order
    .slice(order.indexOf(field) + 1)
    .find((key) => Object.hasOwn(header.fields, key));
  if (anchor === undefined) return header.closing;
  return (
    lineOfKey(header, anchor) ??
    `Header field "${anchor}" has no line of its own, so "${field}" cannot be placed before it; nothing was written. Write ${anchor}: at the start of a line and run the command again.`
  );
}

type PlannedValueOutcome =
  | { readonly ok: true; readonly value: HeaderValue }
  | { readonly ok: false; readonly repair: string };

function plannedValue(
  planned: Readonly<Record<string, unknown>>,
  field: string,
): PlannedValueOutcome {
  if (!Object.hasOwn(planned, field)) return { ok: true, value: null };
  const value = planned[field];
  if (value === null) return { ok: true, value: null };
  if (typeof value === "string" || typeof value === "boolean") {
    return { ok: true, value };
  }
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    !Object.is(value, -0)
  ) {
    return { ok: true, value };
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
    return { ok: true, value: value.map(String) };
  }
  return {
    ok: false,
    repair: `Header field "${field}" has a value that cannot be serialized as YAML (${formsWritten}); nothing was written. Provide a string, boolean, finite number, string list, or null and run the command again.`,
  };
}

function spanEditFor(
  header: HeaderLines,
  field: string,
  start: number,
  target: HeaderValue,
): SpanEdit | null {
  const end = spanEnd(header.lines, start, header.closing);
  if (target === null) return { end, lines: [] };
  if (Bun.deepEquals(header.fields[field], target, true)) return null;
  const old = header.lines.slice(start, end).map((line) => line.text);
  return {
    end,
    lines: renderHeaderField(field, target, isBlockList(field, old)),
  };
}

function planEdits(
  header: HeaderLines,
  writes: readonly HeaderFieldWrite[],
  planned: Readonly<Record<string, unknown>>,
  renderings: readonly HeaderRendering[],
): PlannedEdits | string {
  const spans = new Map<number, SpanEdit>();
  const inserts = new Map<number, InsertedField[]>();
  for (const field of writtenNames(writes)) {
    const starts = spanStarts(header, field);
    const refusal = spanRefusal(header, field, starts, renderings);
    if (refusal !== null) return refusal;
    const targetOutcome = plannedValue(planned, field);
    if (!targetOutcome.ok) return targetOutcome.repair;
    const target = targetOutcome.value;
    const [start] = starts;
    if (start !== undefined) {
      const edit = spanEditFor(header, field, start, target);
      if (edit !== null) spans.set(start, edit);
      continue;
    }
    if (target === null) continue;
    const at = insertionLine(header, planned, field);
    if (typeof at === "string") return at;
    inserts.set(at, [
      ...(inserts.get(at) ?? []),
      { field, lines: renderHeaderField(field, target, false) },
    ]);
  }
  return { spans, inserts };
}

function orderedInserts(
  inserts: ReadonlyMap<number, readonly InsertedField[]>,
  planned: Readonly<Record<string, unknown>>,
): ReadonlyMap<number, readonly string[]> {
  const order = Object.keys(planned);
  return new Map(
    [...inserts].map(([at, fields]) => [
      at,
      fields
        .toSorted(
          (left, right) =>
            order.indexOf(left.field) - order.indexOf(right.field),
        )
        .flatMap((inserted) => inserted.lines),
    ]),
  );
}

function applyEdits(
  header: HeaderLines,
  edits: {
    readonly spans: ReadonlyMap<number, SpanEdit>;
    readonly inserts: ReadonlyMap<number, readonly string[]>;
  },
): string {
  const fresh = (text: string): TextLine => ({ text, eol: header.eol });
  const output: TextLine[] = [];
  let index = 0;
  while (index < header.lines.length) {
    const line = header.lines[index];
    if (line === undefined) break;
    output.push(...(edits.inserts.get(index) ?? []).map(fresh));
    const span = edits.spans.get(index);
    if (span !== undefined) {
      output.push(...span.lines.map(fresh));
      index = span.end;
      continue;
    }
    output.push(line);
    index += 1;
  }
  return joinLines(output);
}

function sameHeader(
  after: Readonly<Record<string, unknown>>,
  planned: Readonly<Record<string, unknown>>,
): boolean {
  const keys = Object.keys(planned);
  const afterKeys = Object.keys(after);
  return (
    keys.length === afterKeys.length &&
    keys.every(
      (key, index) =>
        afterKeys[index] === key &&
        Bun.deepEquals(after[key], planned[key], true),
    )
  );
}

export function writeHeaderFieldText(
  text: string,
  writes: readonly HeaderFieldWrite[],
  planned: Readonly<Record<string, unknown>>,
  renderings: readonly HeaderRendering[] = headerRenderings,
): HeaderTextOutcome {
  if (writes.length === 0) return { ok: true, text };
  const read = readHeaderLines(text);
  if (!read.ok) return read;
  const edits = planEdits(read.header, writes, planned, renderings);
  if (typeof edits === "string") return { ok: false, repair: edits };
  const next = applyEdits(read.header, {
    spans: edits.spans,
    inserts: orderedInserts(edits.inserts, planned),
  });
  const reread = readHeaderLines(next);
  if (reread.ok && sameHeader(reread.header.fields, planned)) {
    return { ok: true, text: next };
  }
  const names = writtenNames(writes)
    .map((name) => `"${name}"`)
    .join(", ");
  return {
    ok: false,
    repair: `Writing header field ${names} would change how the rest of the header fields read; nothing was written. Check the lines around it and run the command again.`,
  };
}
