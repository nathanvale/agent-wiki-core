type SummaryHeaderSpan = {
  readonly summaryLine: number | null;
  readonly summarySpansMultipleLines: boolean;
};

type ParsedBlockKey = {
  readonly key: string;
  readonly rest: string;
};

type FlowCursor = {
  index: number;
  line: number;
};

const blockScalarHeaderPattern =
  /^([|>])(?:([+-])([1-9])?|([1-9])([+-])?)?(?:[ \t]+#.*)?[ \t]*$/;

function leadingIndent(line: string): number {
  let count = 0;
  while (count < line.length && (line[count] === " " || line[count] === "\t")) {
    count += 1;
  }
  return count;
}

function keyAfterClosingQuote(
  trimmed: string,
  closeIndex: number,
  raw: string,
): ParsedBlockKey | null {
  const after = trimmed.slice(closeIndex + 1).replace(/^[ \t]*/, "");
  if (!after.startsWith(":")) return null;
  const tail = after.slice(1);
  if (tail !== "" && tail[0] !== " " && tail[0] !== "\t") return null;
  return { key: raw, rest: tail.trim() };
}

function escapedQuoteChar(
  text: string,
  index: number,
  quote: '"' | "'",
): { readonly char: string; readonly step: number } | null {
  if (quote === '"' && text[index] === "\\" && index + 1 < text.length) {
    return { char: text[index + 1] ?? "", step: 2 };
  }
  if (quote === "'" && text[index] === "'" && text[index + 1] === "'") {
    return { char: "'", step: 2 };
  }
  return null;
}

function parseQuotedKey(
  trimmed: string,
  quote: '"' | "'",
): ParsedBlockKey | null {
  let raw = "";
  let index = 1;
  while (index < trimmed.length) {
    const escaped = escapedQuoteChar(trimmed, index, quote);
    if (escaped !== null) {
      raw += escaped.char;
      index += escaped.step;
      continue;
    }
    if (trimmed[index] === quote) {
      return keyAfterClosingQuote(trimmed, index, raw);
    }
    raw += trimmed[index] ?? "";
    index += 1;
  }
  return null;
}

function parsePlainKey(trimmed: string): ParsedBlockKey | null {
  for (let index = 0; index < trimmed.length; index += 1) {
    if (trimmed[index] !== ":") continue;
    const next = trimmed[index + 1];
    if (next === undefined || next === " " || next === "\t") {
      return {
        key: trimmed.slice(0, index).trim(),
        rest: trimmed.slice(index + 1).trim(),
      };
    }
  }
  return null;
}

function parseBlockMappingKey(trimmed: string): ParsedBlockKey | null {
  if (trimmed.startsWith('"')) return parseQuotedKey(trimmed, '"');
  if (trimmed.startsWith("'")) return parseQuotedKey(trimmed, "'");
  return parsePlainKey(trimmed);
}

function openQuoteAfterText(
  text: string,
  initialQuote: '"' | "'" | null,
): '"' | "'" | null {
  let quote = initialQuote;
  let index = 0;
  if (quote === null) {
    if (text.startsWith('"')) {
      quote = '"';
      index = 1;
    } else if (text.startsWith("'")) {
      quote = "'";
      index = 1;
    } else {
      return null;
    }
  }
  while (index < text.length) {
    const escaped = escapedQuoteChar(text, index, quote);
    if (escaped !== null) {
      index += escaped.step;
      continue;
    }
    if (text[index] === quote) return null;
    index += 1;
  }
  return quote;
}

function blockScalarContentLines(
  lines: readonly string[],
  startIndex: number,
  baseIndent: number,
  explicitIndent: number | null,
): number {
  let contentIndent =
    explicitIndent === null ? null : baseIndent + explicitIndent;
  let count = 0;
  for (let next = startIndex + 1; next < lines.length; next += 1) {
    const line = lines[next] ?? "";
    if (line.trim() === "") continue;
    const indent = leadingIndent(line);
    if (indent <= baseIndent) break;
    if (contentIndent === null) {
      contentIndent = indent;
    }
    if (indent < contentIndent) break;
    count += 1;
  }
  return count;
}

function inlineScalarContentLines(
  lines: readonly string[],
  startIndex: number,
  baseIndent: number,
  rest: string,
): number {
  const hasInitialContent = rest !== "" && !rest.startsWith("#");
  let count = hasInitialContent ? 1 : 0;
  let openQuote = hasInitialContent ? openQuoteAfterText(rest, null) : null;
  for (let next = startIndex + 1; next < lines.length; next += 1) {
    const line = lines[next] ?? "";
    const trimmed = line.trim();
    if (trimmed === "") continue;
    if (openQuote !== null) {
      count += 1;
      openQuote = openQuoteAfterText(line, openQuote);
      continue;
    }
    if (leadingIndent(line) <= baseIndent) break;
    if (trimmed.startsWith("#")) continue;
    count += 1;
    if (count === 1) {
      openQuote = openQuoteAfterText(trimmed, null);
    }
  }
  return count;
}

function scalarContentLines(
  lines: readonly string[],
  startIndex: number,
  baseIndent: number,
  rest: string,
): number {
  const blockMatch = blockScalarHeaderPattern.exec(rest);
  if (blockMatch !== null) {
    const rawIndent = blockMatch[3] ?? blockMatch[4];
    const explicitIndent =
      rawIndent === undefined ? null : Number.parseInt(rawIndent, 10);
    return blockScalarContentLines(
      lines,
      startIndex,
      baseIndent,
      explicitIndent,
    );
  }
  return inlineScalarContentLines(lines, startIndex, baseIndent, rest);
}

function skipFlowWhitespaceAndComments(
  block: string,
  cursor: FlowCursor,
): void {
  while (cursor.index < block.length) {
    const ch = block[cursor.index];
    if (ch === " " || ch === "\t" || ch === "\r") {
      cursor.index += 1;
      continue;
    }
    if (ch === "\n") {
      cursor.index += 1;
      cursor.line += 1;
      continue;
    }
    if (ch === "#") {
      while (cursor.index < block.length && block[cursor.index] !== "\n") {
        cursor.index += 1;
      }
      continue;
    }
    break;
  }
}

function readFlowQuotedString(
  block: string,
  cursor: FlowCursor,
  quote: '"' | "'",
): string {
  cursor.index += 1;
  let value = "";
  while (cursor.index < block.length) {
    const ch = block[cursor.index];
    if (ch === "\n") {
      cursor.line += 1;
      value += ch;
      cursor.index += 1;
      continue;
    }
    const escaped = escapedQuoteChar(block, cursor.index, quote);
    if (escaped !== null) {
      value += escaped.char;
      cursor.index += escaped.step;
      continue;
    }
    if (ch === quote) {
      cursor.index += 1;
      break;
    }
    value += ch ?? "";
    cursor.index += 1;
  }
  return value;
}

function readFlowKey(block: string, cursor: FlowCursor): string {
  const ch = block[cursor.index];
  if (ch === '"' || ch === "'") {
    return readFlowQuotedString(block, cursor, ch);
  }
  const start = cursor.index;
  while (cursor.index < block.length) {
    const current = block[cursor.index];
    if (
      current === ":" ||
      current === "," ||
      current === "}" ||
      current === "\n"
    ) {
      break;
    }
    cursor.index += 1;
  }
  return block.slice(start, cursor.index).trim();
}

function flowNestingDelta(ch: string | undefined): number {
  if (ch === "{" || ch === "[") return 1;
  if (ch === "}" || ch === "]") return -1;
  return 0;
}

function scanFlowValueSpan(
  block: string,
  cursor: FlowCursor,
): { readonly spansMultipleLines: boolean } {
  let depth = 0;
  let firstLine: number | null = null;
  let lastLine: number | null = null;
  while (cursor.index < block.length) {
    skipFlowWhitespaceAndComments(block, cursor);
    const ch = block[cursor.index];
    if (ch === undefined || (depth === 0 && (ch === "," || ch === "}"))) {
      break;
    }
    firstLine ??= cursor.line;
    if (ch === '"' || ch === "'") {
      readFlowQuotedString(block, cursor, ch);
    } else {
      depth = Math.max(0, depth + flowNestingDelta(ch));
      cursor.index += 1;
    }
    lastLine = cursor.line;
  }
  return {
    spansMultipleLines:
      firstLine !== null && lastLine !== null && lastLine > firstLine,
  };
}

function flowSummaryHeaderSpan(block: string): SummaryHeaderSpan {
  const cursor: FlowCursor = { index: 0, line: 2 };
  skipFlowWhitespaceAndComments(block, cursor);
  if (block[cursor.index] !== "{") {
    return { summaryLine: null, summarySpansMultipleLines: false };
  }
  cursor.index += 1;
  while (cursor.index < block.length) {
    skipFlowWhitespaceAndComments(block, cursor);
    const ch = block[cursor.index];
    if (ch === undefined || ch === "}") break;
    if (ch === ",") {
      cursor.index += 1;
      continue;
    }
    const keyLine = cursor.line;
    const key = readFlowKey(block, cursor);
    skipFlowWhitespaceAndComments(block, cursor);
    if (block[cursor.index] !== ":") {
      scanFlowValueSpan(block, cursor);
      continue;
    }
    cursor.index += 1;
    const valueSpan = scanFlowValueSpan(block, cursor);
    if (key === "summary") {
      return {
        summaryLine: keyLine,
        summarySpansMultipleLines: valueSpan.spansMultipleLines,
      };
    }
  }
  return { summaryLine: null, summarySpansMultipleLines: false };
}

function blockSummaryHeaderSpan(
  lines: readonly string[],
  firstContentIndex: number,
): SummaryHeaderSpan {
  const baseIndent = leadingIndent(lines[firstContentIndex] ?? "");
  for (let index = firstContentIndex; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    if (leadingIndent(line) !== baseIndent) continue;
    const parsed = parseBlockMappingKey(trimmed);
    if (parsed === null || parsed.key !== "summary") continue;
    return {
      summaryLine: index + 2,
      summarySpansMultipleLines:
        scalarContentLines(lines, index, baseIndent, parsed.rest) > 1,
    };
  }
  return { summaryLine: null, summarySpansMultipleLines: false };
}

export function readSummaryHeaderSpan(block: string): SummaryHeaderSpan {
  const lines = block.split("\n");
  const firstContentIndex = lines.findIndex((line) => {
    const trimmed = line.trim();
    return trimmed !== "" && !trimmed.startsWith("#");
  });
  if (firstContentIndex === -1) {
    return { summaryLine: null, summarySpansMultipleLines: false };
  }
  const firstTrimmed = (lines[firstContentIndex] ?? "").trim();
  if (firstTrimmed.startsWith("{")) {
    return flowSummaryHeaderSpan(block);
  }
  return blockSummaryHeaderSpan(lines, firstContentIndex);
}
