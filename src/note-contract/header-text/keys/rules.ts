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

type ParsedFields =
  | { readonly ok: true; readonly fields: Record<string, unknown> }
  | { readonly ok: false; readonly detail: string };

export function parsedHeaderFields(block: string): ParsedFields {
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

export function spanEndOf(
  lines: readonly string[],
  start: number,
  closing: number,
): number {
  let end = start + 1;
  while (end < closing) {
    const text = lines[end] ?? "";
    if (!text.startsWith(" ") && !text.startsWith("- ")) break;
    end += 1;
  }
  return end;
}

function isTopLevelLine(text: string): boolean {
  return text !== "" && !/^[ \t#]/.test(text) && !text.startsWith("- ");
}

function keyOfBlock(text: string): string | null {
  return singleFieldOf(text)?.key ?? null;
}

function keyOfColonPrefix(text: string): string | null {
  const colonIndex = text.indexOf(":");
  if (colonIndex <= 0) return null;
  const after = text[colonIndex + 1];
  const before = text[colonIndex - 1];
  const isQuotedKey = before === '"' || before === "'";
  if (!isQuotedKey && after !== undefined && after !== " " && after !== "\t") {
    return null;
  }
  return keyOfBlock(text.slice(0, colonIndex + 1));
}

export function keyOfLine(text: string): string | null {
  return isTopLevelLine(text) ? keyOfBlock(text) : null;
}

export function keyOfSpanLines(
  lines: readonly string[],
  index: number,
  closing: number,
): string | null {
  const text = lines[index] ?? "";
  if (!isTopLevelLine(text)) return null;
  const direct = keyOfBlock(text);
  if (direct !== null) return direct;
  const end = spanEndOf(lines, index, closing);
  if (end > index + 1) {
    const spanKey = keyOfBlock(lines.slice(index, end).join("\n"));
    if (spanKey !== null) return spanKey;
  }
  return keyOfColonPrefix(text);
}

type HeaderFieldSpan =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false };

type SingleFieldEntry = {
  readonly key: string;
  readonly value: unknown;
};

function singleFieldOf(text: string): SingleFieldEntry | null {
  const parsed = parsedHeaderFields(text);
  if (!parsed.ok) return null;
  const keys = Object.keys(parsed.fields);
  const key = keys.length === 1 ? keys[0] : undefined;
  return key === undefined ? null : { key, value: parsed.fields[key] };
}

type IndexedHeaderFieldSpan = {
  readonly start: number;
  readonly end: number;
  readonly span: HeaderFieldSpan;
};

function resolveSpanInBlock(
  lines: readonly string[],
  matched: readonly IndexedHeaderFieldSpan[],
  targetIndex: number,
  field: string,
): HeaderFieldSpan {
  const droppedLines = new Set<number>();
  for (let index = targetIndex + 1; index < matched.length; index += 1) {
    const later = matched[index];
    if (later === undefined) continue;
    for (let line = later.start; line < later.end; line += 1) {
      droppedLines.add(line);
    }
  }
  const filtered = lines
    .filter((_, lineIndex) => !droppedLines.has(lineIndex))
    .join("\n");
  const parsed = parsedHeaderFields(filtered);
  if (!parsed.ok || !Object.hasOwn(parsed.fields, field)) {
    return { ok: false };
  }
  return { ok: true, value: parsed.fields[field] };
}

const leadingFlowOpenPattern = /^(?:(?:&[^\s,[\]{}]+|![^\s,[\]{}]+)\s+)*\{/;

function flowOpenIndex(block: string): number {
  let offset = 0;
  for (const line of block.split("\n")) {
    const leadingSpaces = line.length - line.trimStart().length;
    const trimmed = line.slice(leadingSpaces);
    if (trimmed !== "" && !trimmed.startsWith("#")) {
      const matched = leadingFlowOpenPattern.exec(trimmed);
      return matched === null
        ? -1
        : offset + leadingSpaces + matched[0].length - 1;
    }
    offset += line.length + 1;
  }
  return -1;
}

function flowSequenceFieldSpans(
  entries: readonly unknown[],
  field: string,
): readonly HeaderFieldSpan[] {
  const spans: HeaderFieldSpan[] = [];
  for (const entry of entries) {
    if (entry === field) {
      spans.push({ ok: true, value: null });
      continue;
    }
    if (
      entry !== null &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      Object.hasOwn(entry, field)
    ) {
      const value: unknown = Reflect.get(entry, field);
      spans.push(
        headerAliasLoopRefusal(value) === null
          ? { ok: true, value }
          : { ok: false },
      );
    }
  }
  return spans;
}

type ParsedFlowSequence =
  | { readonly ok: true; readonly entries: readonly unknown[] }
  | { readonly ok: false; readonly detail: string };

function parsedFlowSequence(text: string): ParsedFlowSequence {
  try {
    const parsed: unknown = Bun.YAML.parse(text);
    if (!Array.isArray(parsed)) {
      return { ok: false, detail: "not a YAML sequence" };
    }
    return { ok: true, entries: parsed };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

function readFlowHeaderFieldSpans(
  block: string,
  field: string,
): readonly HeaderFieldSpan[] | null {
  const openIndex = flowOpenIndex(block);
  if (openIndex === -1) return null;
  let searchEnd = block.length;
  while (searchEnd > openIndex) {
    const closeIndex = block.lastIndexOf("}", searchEnd - 1);
    if (closeIndex <= openIndex) return null;
    const candidate = `${block.slice(0, openIndex)}[${block.slice(openIndex + 1, closeIndex)}]${block.slice(closeIndex + 1)}`;
    const parsed = parsedFlowSequence(candidate);
    if (parsed.ok) {
      return flowSequenceFieldSpans(parsed.entries, field);
    }
    searchEnd = closeIndex;
  }
  return null;
}

export function readHeaderFieldSpans(
  block: string,
  field: string,
): readonly HeaderFieldSpan[] {
  const flowSpans = readFlowHeaderFieldSpans(block, field);
  if (flowSpans !== null) return flowSpans;
  const lines = block.split("\n");
  const matched: IndexedHeaderFieldSpan[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const key = keyOfSpanLines(lines, index, lines.length);
    if (key === null) continue;
    const end = spanEndOf(lines, index, lines.length);
    if (key === field) {
      const spanText = lines.slice(index, end).join("\n");
      const entry =
        singleFieldOf(spanText) ?? singleFieldOf(lines[index] ?? "");
      matched.push({
        start: index,
        end,
        span:
          entry !== null && entry.key === field
            ? { ok: true, value: entry.value }
            : { ok: false },
      });
    }
    index = end - 1;
  }
  return matched.map((item, targetIndex) =>
    item.span.ok || matched.length <= 1
      ? item.span
      : resolveSpanInBlock(lines, matched, targetIndex, field),
  );
}
