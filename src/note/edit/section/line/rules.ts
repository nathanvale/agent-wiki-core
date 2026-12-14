import { nextFence, parseBlockMarker } from "../../../../block-marker/rules.ts";
import type { TextLine } from "../../../../block-marker/rules.ts";
import {
  isMarkdownHeadingLine,
  isMarkdownHeadingRuleLine,
} from "../../../../shared/rules.ts";

export type BodyLineStates = {
  readonly fenceLines: readonly boolean[];
  readonly commentIgnoreLines: readonly boolean[];
  readonly commentExcludedLines: readonly boolean[];
  readonly hasOpenFence: boolean;
};

function hasUnclosedHtmlComment(line: string): boolean {
  let cursor = 0;
  while (cursor < line.length) {
    const open = line.indexOf("<!--", cursor);
    if (open === -1) return false;
    const close = line.indexOf("-->", open + 4);
    if (close === -1) return true;
    cursor = close + 3;
  }
  return false;
}

function isPureClosedHtmlCommentLine(line: string): boolean {
  if (!line.includes("<!--")) return false;
  let cursor = 0;
  let outside = "";
  while (cursor < line.length) {
    const open = line.indexOf("<!--", cursor);
    if (open === -1) {
      outside += line.slice(cursor);
      break;
    }
    outside += line.slice(cursor, open);
    const close = line.indexOf("-->", open + 4);
    if (close === -1) return true;
    cursor = close + 3;
  }
  return outside.trim() === "";
}

export function isValidSingleEditLine(line: string): boolean {
  if (line.trim() === "") return false;
  if (/[\r\n\0]/.test(line)) return false;
  if (!line.isWellFormed()) return false;
  if (isMarkdownHeadingLine(line)) return false;
  if (
    parseBlockMarker(line) !== null ||
    parseBlockMarker(line.trim()) !== null
  ) {
    return false;
  }
  if (nextFence(null, line) !== null) return false;
  if (isMarkdownHeadingRuleLine(line)) return false;
  if (hasUnclosedHtmlComment(line)) return false;
  return true;
}

function nextCommentState(
  inComment: boolean,
  line: string,
): {
  readonly ignoreForHeading: boolean;
  readonly hiddenForMatch: boolean;
  readonly nextInComment: boolean;
} {
  if (inComment) {
    const close = line.indexOf("-->");
    if (close === -1) {
      return {
        ignoreForHeading: true,
        hiddenForMatch: true,
        nextInComment: true,
      };
    }
    const tail = line.slice(close + 3);
    return {
      ignoreForHeading: true,
      hiddenForMatch: true,
      nextInComment: hasUnclosedHtmlComment(tail),
    };
  }
  if (hasUnclosedHtmlComment(line)) {
    return {
      ignoreForHeading: true,
      hiddenForMatch: true,
      nextInComment: true,
    };
  }
  return {
    ignoreForHeading: false,
    hiddenForMatch: isPureClosedHtmlCommentLine(line),
    nextInComment: false,
  };
}

export function readBodyLineStates(
  lines: readonly TextLine[],
  bodyStart: number,
): BodyLineStates {
  const fenceLines = Array.from({ length: lines.length }, () => false);
  const commentIgnoreLines = Array.from({ length: lines.length }, () => false);
  const commentExcludedLines = Array.from(
    { length: lines.length },
    () => false,
  );
  let fence: string | null = null;
  let inComment = false;

  for (let index = bodyStart; index < lines.length; index += 1) {
    const text = lines[index]?.text ?? "";
    if (!inComment) {
      const updatedFence = nextFence(fence, text);
      if (fence !== null || updatedFence !== null) {
        fenceLines[index] = true;
        fence = updatedFence;
        continue;
      }
    }
    const comment = nextCommentState(inComment, text);
    commentIgnoreLines[index] = comment.ignoreForHeading;
    commentExcludedLines[index] = comment.hiddenForMatch;
    inComment = comment.nextInComment;
  }
  return {
    fenceLines,
    commentIgnoreLines,
    commentExcludedLines,
    hasOpenFence: fence !== null,
  };
}

export function textFromLines(lines: readonly TextLine[]): string {
  return lines.map((line) => `${line.text}${line.eol}`).join("");
}

export function ensureLineEol(
  lines: TextLine[],
  index: number,
  fileEol: "\r\n" | "\n",
): void {
  const current = lines[index];
  if (current !== undefined && current.eol === "") {
    lines[index] = { text: current.text, eol: fileEol };
  }
}

export function addSectionBeforeHeading(input: {
  readonly lines: readonly TextLine[];
  readonly beforeLine: number;
  readonly heading: string;
  readonly contentLine: string;
  readonly fileEol: "\r\n" | "\n";
}): string {
  const output = [...input.lines];
  const prev = input.beforeLine > 0 ? output[input.beforeLine - 1] : undefined;
  const needsLeadingBlank = prev === undefined || prev.text.trim() !== "";
  if (prev !== undefined) {
    ensureLineEol(output, input.beforeLine - 1, input.fileEol);
  }
  const inserted: TextLine[] = [
    ...(needsLeadingBlank ? [{ text: "", eol: input.fileEol }] : []),
    { text: `## ${input.heading}`, eol: input.fileEol },
    { text: "", eol: input.fileEol },
    { text: input.contentLine, eol: input.fileEol },
    { text: "", eol: input.fileEol },
  ];
  output.splice(input.beforeLine, 0, ...inserted);
  return textFromLines(output);
}

export function addSectionAtEnd(input: {
  readonly lines: readonly TextLine[];
  readonly heading: string;
  readonly contentLine: string;
  readonly fileEol: "\r\n" | "\n";
  readonly hadTrailingNewline: boolean;
}): string {
  const output = [...input.lines];
  const last = output.at(-1);
  const needsLeadingBlank = last !== undefined && last.text.trim() !== "";
  if (output.length > 0) {
    ensureLineEol(output, output.length - 1, input.fileEol);
  }
  output.push(
    ...(needsLeadingBlank ? [{ text: "", eol: input.fileEol }] : []),
    { text: `## ${input.heading}`, eol: input.fileEol },
    { text: "", eol: input.fileEol },
    {
      text: input.contentLine,
      eol: input.hadTrailingNewline ? input.fileEol : "",
    },
  );
  return textFromLines(output);
}
