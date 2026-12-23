import { nextFence } from "../block-marker/rules.ts";
export const canonicalRouteNames = {
  noteCheck: "note check",
} as const;

export const baseFields = {
  family: "string",
  tags: "list",
  title: "string",
  summary: "string",
  created: "date",
  replaced_by: "string",
  aliases: "list",
  record_id: "string",
  variant: "string",
} as const;

export type RecordIdReading =
  | { readonly kind: "absent" }
  | { readonly kind: "blank" }
  | { readonly kind: "id"; readonly recordId: string }
  | {
      readonly kind: "unclear";
      readonly candidates: readonly string[];
      readonly malformedValues: readonly string[];
    };

export type MarkdownFile = {
  readonly path: string;
  readonly text: string;
  readonly family: string | null;
  readonly tags: readonly string[];
  readonly title: string | null;
  readonly summary: string | null;
  readonly created: string | null;
  readonly replacedBy: string | null;
  readonly aliases: readonly string[];
  readonly recordId: string | null;
  readonly recordIdReading: RecordIdReading;
  readonly variant: string | null;
  readonly headerFields: Readonly<Record<string, unknown>>;
};

export type Note = MarkdownFile;

export type MarkdownSection = {
  readonly name: string;
  readonly key: string;
  readonly body: string;
};

export const headerPattern = /^---\n([\s\S]*?)\n---(?:\n|$)/;
export const headerStartPattern = /^---[ \t]*(?:\n|$)/;

export function bodyStartLineAfterHeader(normalized: string): number {
  const matched = headerPattern.exec(normalized);
  if (matched === null) return 0;
  const headerLines = matched[0].split("\n");
  return matched[0].endsWith("\n")
    ? headerLines.length - 1
    : headerLines.length;
}

export function unixLineEndings(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

export function isRealIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

export function nonBlank(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

export function dateProperty(value: unknown): string | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const day = value.toISOString().slice(0, 10);
    return isRealIsoDay(day) ? day : null;
  }
  const text = nonBlank(value);
  return text !== null && isRealIsoDay(text) ? text : null;
}

export function folderOf(path: string): string | null {
  const parts = path.split("/");
  return parts.length > 2 ? `${parts.slice(0, 2).join("/")}/` : null;
}

export function fileNameOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? path : path.slice(slash + 1);
}

export function bodyOf(note: { readonly text: string }): string {
  return note.text.replace(headerPattern, "");
}

export function sectionContent(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, "").trim();
}

type NumberedLine = {
  readonly text: string;
  readonly line: number;
};

function findCommentClose(
  lines: readonly string[],
  startLine: number,
  startColumn: number,
): { readonly line: number; readonly column: number } | null {
  const sameLineClose = (lines[startLine] ?? "").indexOf("-->", startColumn);
  if (sameLineClose !== -1) {
    return { line: startLine, column: sameLineClose };
  }
  for (let line = startLine + 1; line < lines.length; line += 1) {
    const closeColumn = (lines[line] ?? "").indexOf("-->");
    if (closeColumn !== -1) {
      return { line, column: closeColumn };
    }
  }
  return null;
}

function stripCommentsFromLine(
  lines: readonly string[],
  startIndex: number,
): {
  readonly nextIndex: number;
  readonly line: NumberedLine | null;
} {
  let lineIndex = startIndex;
  let current = lines[lineIndex] ?? "";
  let column = 0;
  let output = "";
  let hadComment = false;

  while (column < current.length) {
    const open = current.indexOf("<!--", column);
    if (open === -1) {
      output += current.slice(column);
      break;
    }
    output += current.slice(column, open);
    const closed = findCommentClose(lines, lineIndex, open + 4);
    if (closed === null) {
      output += current.slice(open);
      break;
    }
    hadComment = true;
    lineIndex = closed.line;
    current = lines[lineIndex] ?? "";
    column = closed.column + 3;
  }

  const kept =
    !hadComment || output.trim() !== ""
      ? { text: output, line: startIndex + 1 }
      : null;
  return { nextIndex: lineIndex + 1, line: kept };
}

export function sectionContentLines(text: string): readonly NumberedLine[] {
  const lines = unixLineEndings(text).replace(/\r/g, "\n").split("\n");
  const result: NumberedLine[] = [];
  let fence: string | null = null;
  let index = 0;

  while (index < lines.length) {
    const current = lines[index] ?? "";
    const updatedFence = nextFence(fence, current);
    if (fence !== null || updatedFence !== null) {
      fence = updatedFence;
      result.push({ text: current, line: index + 1 });
      index += 1;
      continue;
    }
    if (!current.includes("<!--")) {
      result.push({ text: current, line: index + 1 });
      index += 1;
      continue;
    }
    const stripped = stripCommentsFromLine(lines, index);
    if (stripped.line !== null) {
      result.push(stripped.line);
      index = stripped.nextIndex;
      continue;
    }
    const previousIsBlank = result.at(-1)?.text.trim() === "";
    const nextIsBlank =
      stripped.nextIndex < lines.length &&
      (lines[stripped.nextIndex] ?? "").trim() === "";
    index =
      previousIsBlank && nextIsBlank
        ? stripped.nextIndex + 1
        : stripped.nextIndex;
  }
  return result;
}

const markdownBlockStarterPattern =
  /^ {0,3}(?:#{1,6}(?:\s|$)|[-+*](?:\s|$)|1[.)](?:\s|$)|>|(?:\*\s*){3,}$|(?:-\s*){3,}$|(?:_\s*){3,}$)/;

const markdownHeadingLinePattern = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const markdownTitleLinePattern = /^ {0,3}#[ \t]+\S/;
const setextUnderlineLinePattern = /^ {0,3}(?:-+|=+)[ \t]*$/;

export function isMarkdownBlockStart(cleanLine: string): boolean {
  return markdownBlockStarterPattern.test(cleanLine);
}

export function isMarkdownHeadingLine(line: string): boolean {
  return markdownHeadingLinePattern.test(line);
}

export function isMarkdownTitleLine(line: string): boolean {
  return markdownTitleLinePattern.test(line);
}

export function isMarkdownHeadingRuleLine(line: string): boolean {
  return setextUnderlineLinePattern.test(line);
}

export { nextFence };

const namedHtmlEntities: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  period: ".",
  sol: "/",
  bsol: "\\",
  colon: ":",
  mdash: "\u2014",
  ndash: "\u2013",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201d",
  ldquo: "\u201c",
  hellip: "\u2026",
};

function decodeCodePoint(raw: string, radix: 10 | 16): string | null {
  const codePoint = Number.parseInt(raw, radix);
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
    return null;
  }
  return String.fromCodePoint(codePoint);
}

export function decodeEntities(text: string): string {
  return text.replace(
    /&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));/g,
    (
      match,
      hex: string | undefined,
      dec: string | undefined,
      name: string | undefined,
    ) => {
      if (hex !== undefined) return decodeCodePoint(hex, 16) ?? match;
      if (dec !== undefined) return decodeCodePoint(dec, 10) ?? match;
      if (name !== undefined) {
        return namedHtmlEntities[name.toLowerCase()] ?? match;
      }
      return match;
    },
  );
}

type MarkdownSectionSpan = {
  readonly name: string;
  readonly key: string;
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
};

export function markdownSectionSpans(
  lines: readonly string[],
  startLine: number,
  level: 2 | 3,
  options?: { readonly ignoreLines?: readonly boolean[] },
): readonly MarkdownSectionSpan[] {
  const prefix = level === 2 ? /^## (.+)$/ : /^### (.+)$/;
  const ignoreLines = options?.ignoreLines;
  const spans: MarkdownSectionSpan[] = [];
  let fence: string | null = null;
  let currentName: string | null = null;
  let currentHeadingLine = 0;

  for (let index = startLine; index < lines.length; index += 1) {
    if (ignoreLines?.[index] === true) continue;
    const line = (lines[index] ?? "").replace(/\r$/, "");
    const updatedFence = nextFence(fence, line);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (inFence) continue;
    const heading = prefix.exec(line)?.[1]?.trim();
    if (heading !== undefined) {
      if (currentName !== null) {
        spans.push({
          name: currentName,
          key: currentName.toLowerCase(),
          headingLine: currentHeadingLine,
          bodyStartLine: currentHeadingLine + 1,
          bodyEndLine: index,
        });
      }
      currentName = heading;
      currentHeadingLine = index;
    }
  }
  if (currentName !== null) {
    spans.push({
      name: currentName,
      key: currentName.toLowerCase(),
      headingLine: currentHeadingLine,
      bodyStartLine: currentHeadingLine + 1,
      bodyEndLine: lines.length,
    });
  }
  return spans;
}

export function splitMarkdownSections(
  body: string,
  level: 2 | 3,
): { readonly preamble: string; readonly sections: MarkdownSection[] } {
  const lines = body.split("\n");
  const spans = markdownSectionSpans(lines, 0, level);
  const firstHeadingLine = spans[0]?.headingLine ?? lines.length;
  const preamble = lines.slice(0, firstHeadingLine).join("\n").trim();
  const sections: MarkdownSection[] = spans.map((span) => ({
    name: span.name,
    key: span.key,
    body: lines.slice(span.bodyStartLine, span.bodyEndLine).join("\n").trim(),
  }));
  return { preamble, sections };
}

export function rawSectionsOf(note: {
  readonly text: string;
}): Map<string, string> {
  const sections = new Map<string, string>();
  for (const section of splitMarkdownSections(bodyOf(note), 2).sections) {
    const existing = sections.get(section.key);
    sections.set(
      section.key,
      existing === undefined ? section.body : `${existing}\n${section.body}`,
    );
  }
  return sections;
}
