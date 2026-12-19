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
  const parsed = parsedHeaderFields(text);
  const keys = parsed.ok ? Object.keys(parsed.fields) : [];
  return keys.length === 1 ? (keys[0] ?? null) : null;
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
  if (end === index + 1) return null;
  return keyOfBlock(lines.slice(index, end).join("\n"));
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

function keyOfBrokenLine(text: string): string | null {
  const colonIndex = text.indexOf(":");
  if (colonIndex <= 0) return null;
  return keyOfBlock(text.slice(0, colonIndex + 1));
}

function spanMatchFor(
  text: string,
  spanText: string,
  field: string,
): { readonly matched: boolean; readonly span: HeaderFieldSpan | null } {
  const entry = singleFieldOf(spanText) ?? singleFieldOf(text);
  if (entry !== null) {
    return {
      matched: true,
      span: entry.key === field ? { ok: true, value: entry.value } : null,
    };
  }
  if (keyOfBrokenLine(text) === field) {
    return { matched: true, span: { ok: false } };
  }
  return { matched: false, span: null };
}

export function readHeaderFieldSpans(
  block: string,
  field: string,
): readonly HeaderFieldSpan[] {
  const lines = block.split("\n");
  const spans: HeaderFieldSpan[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index] ?? "";
    if (!isTopLevelLine(text)) continue;
    const end = spanEndOf(lines, index, lines.length);
    const result = spanMatchFor(
      text,
      lines.slice(index, end).join("\n"),
      field,
    );
    if (result.span !== null) {
      spans.push(result.span);
    }
    if (result.matched) {
      index = end - 1;
    }
  }
  return spans;
}
