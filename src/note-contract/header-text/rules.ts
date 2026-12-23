import type {
  HeaderFieldWrite,
  HeaderValue,
} from "../../note-surface/rules.ts";
import {
  keyOfLine,
  keyOfSpanLines,
  parsedHeaderFields,
  spanEndOf,
} from "./keys/rules.ts";
import {
  headerRenderings,
  isBlockList,
  renderHeaderField,
} from "./renderings/rules.ts";
import type { HeaderRendering } from "./renderings/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

type TextLine = { readonly text: string; readonly eol: string };

type HeaderLines = {
  readonly lines: readonly TextLine[];
  readonly headerTexts: readonly string[];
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
  const headerTexts = lines.slice(0, closing).map((line) => line.text);
  const block = headerTexts.slice(1).join("\n");
  const parsed = parsedHeaderFields(block);
  if (!parsed.ok) {
    return {
      ok: false,
      repair: `The note's header fields do not parse (${parsed.detail}); nothing was written. Fix them by hand and run the command again.`,
    };
  }
  const eol = lines[0]?.eol === "\r\n" ? "\r\n" : "\n";
  return {
    ok: true,
    header: { lines, headerTexts, closing, eol, fields: parsed.fields },
  };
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

function spanEnd(header: HeaderLines, start: number): number {
  return spanEndOf(header.headerTexts, start, header.closing);
}

function keyOfSpan(header: HeaderLines, index: number): string | null {
  return keyOfSpanLines(header.headerTexts, index, header.closing);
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
    if (keyOfLine(header.headerTexts[index] ?? "") === key) return index;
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
    !(header.headerTexts[start] ?? "").startsWith(`${field}:`)
  ) {
    return refusalLine({
      problem: `Header field "${field}" has no line of its own starting "${field}:", such as a quoted key; nothing was written.`,
      repair: `write it as ${field}: at the start of a line, or remove it, and run the command again.`,
    });
  }
  const lines = header.headerTexts.slice(start, spanEnd(header, start));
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

function spanEditFor(input: {
  readonly header: HeaderLines;
  readonly field: string;
  readonly start: number;
  readonly target: HeaderValue;
  readonly quoteString: boolean;
}): SpanEdit | null {
  const { header, field, start, target, quoteString } = input;
  const end = spanEnd(header, start);
  if (target === null) return { end, lines: [] };
  if (Bun.deepEquals(header.fields[field], target, true)) return null;
  const old = header.headerTexts.slice(start, end);
  return {
    end,
    lines: renderHeaderField(
      field,
      target,
      isBlockList(field, old),
      quoteString,
    ),
  };
}

function planEdits(input: {
  readonly header: HeaderLines;
  readonly writes: readonly HeaderFieldWrite[];
  readonly planned: Readonly<Record<string, unknown>>;
  readonly renderings: readonly HeaderRendering[];
  readonly quotedFields: ReadonlySet<string>;
}): PlannedEdits | string {
  const { header, writes, planned, renderings, quotedFields } = input;
  const spans = new Map<number, SpanEdit>();
  const inserts = new Map<number, InsertedField[]>();
  for (const field of writtenNames(writes)) {
    const starts = spanStarts(header, field);
    const refusal = spanRefusal(header, field, starts, renderings);
    if (refusal !== null) return refusal;
    const targetOutcome = plannedValue(planned, field);
    if (!targetOutcome.ok) return targetOutcome.repair;
    const target = targetOutcome.value;
    const quoteString = quotedFields.has(field);
    const [start] = starts;
    if (start !== undefined) {
      const edit = spanEditFor({ header, field, start, target, quoteString });
      if (edit !== null) spans.set(start, edit);
      continue;
    }
    if (target === null) continue;
    const at = insertionLine(header, planned, field);
    if (typeof at === "string") return at;
    inserts.set(at, [
      ...(inserts.get(at) ?? []),
      { field, lines: renderHeaderField(field, target, false, quoteString) },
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

const noQuotedFields: ReadonlySet<string> = new Set();

type WriteHeaderFieldOptions = {
  readonly renderings?: readonly HeaderRendering[];
  readonly quotedFields?: ReadonlySet<string>;
};

export function writeHeaderFieldText(
  text: string,
  writes: readonly HeaderFieldWrite[],
  planned: Readonly<Record<string, unknown>>,
  options?: WriteHeaderFieldOptions,
): HeaderTextOutcome {
  if (writes.length === 0) return { ok: true, text };
  const read = readHeaderLines(text);
  if (!read.ok) return read;
  const edits = planEdits({
    header: read.header,
    writes,
    planned,
    renderings: options?.renderings ?? headerRenderings,
    quotedFields: options?.quotedFields ?? noQuotedFields,
  });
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
