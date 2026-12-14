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
  readonly commentOpenAfterLine: readonly boolean[];
  readonly hasOpenFence: boolean;
  readonly hasOpenHtmlComment: boolean;
};

export function hasOpenHtmlComment(line: string): boolean {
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
  if (hasOpenHtmlComment(line)) return false;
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
      nextInComment: hasOpenHtmlComment(tail),
    };
  }
  if (hasOpenHtmlComment(line)) {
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
  const commentOpenAfterLine = Array.from(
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
        commentOpenAfterLine[index] = false;
        continue;
      }
    }
    const comment = nextCommentState(inComment, text);
    commentIgnoreLines[index] = comment.ignoreForHeading;
    commentExcludedLines[index] = comment.hiddenForMatch;
    inComment = comment.nextInComment;
    commentOpenAfterLine[index] = inComment;
  }
  return {
    fenceLines,
    commentIgnoreLines,
    commentExcludedLines,
    commentOpenAfterLine,
    hasOpenFence: fence !== null,
    hasOpenHtmlComment: inComment,
  };
}

export function textFromLines(lines: readonly TextLine[]): string {
  return lines.map((line) => `${line.text}${line.eol}`).join("");
}

function ensureLineEol(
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

function lastNonBlankLineIn(
  lines: readonly TextLine[],
  start: number,
  end: number,
): number {
  let found = -1;
  for (let index = start; index < end; index += 1) {
    if ((lines[index]?.text ?? "").trim() !== "") found = index;
  }
  return found;
}

export function sectionLastLineIn(input: {
  readonly lines: readonly TextLine[];
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly ownerZoneEnd: number;
}): number {
  const lastNonBlank = lastNonBlankLineIn(
    input.lines,
    input.bodyStartLine,
    input.ownerZoneEnd,
  );
  return lastNonBlank === -1 ? input.headingLine : lastNonBlank;
}

function appendIntoEmptyOwnerZone(input: {
  readonly output: TextLine[];
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly ownerZoneEnd: number;
  readonly line: string;
  readonly fileEol: "\r\n" | "\n";
  readonly hadTrailingNewline: boolean;
}): string {
  const { output, fileEol } = input;
  const eofLine: TextLine = {
    text: input.line,
    eol: input.hadTrailingNewline ? fileEol : "",
  };
  if (input.bodyStartLine === output.length) {
    ensureLineEol(output, input.headingLine, fileEol);
    output.push({ text: "", eol: fileEol }, eofLine);
    return textFromLines(output);
  }
  if (input.bodyStartLine === input.ownerZoneEnd) {
    ensureLineEol(output, input.headingLine, fileEol);
    output.splice(
      input.bodyStartLine,
      0,
      { text: "", eol: fileEol },
      { text: input.line, eol: fileEol },
      { text: "", eol: fileEol },
    );
    return textFromLines(output);
  }
  const afterFirstBlank = input.bodyStartLine + 1;
  ensureLineEol(output, input.bodyStartLine, fileEol);
  if (afterFirstBlank === output.length) {
    output.push(eofLine);
  } else if (afterFirstBlank === input.ownerZoneEnd) {
    output.splice(
      afterFirstBlank,
      0,
      { text: input.line, eol: fileEol },
      { text: "", eol: fileEol },
    );
  } else {
    output.splice(afterFirstBlank, 0, { text: input.line, eol: fileEol });
  }
  return textFromLines(output);
}

export function addLineToSection(input: {
  readonly lines: readonly TextLine[];
  readonly fileEol: "\r\n" | "\n";
  readonly headingLine: number;
  readonly bodyStartLine: number;
  readonly ownerZoneEnd: number;
  readonly line: string;
  readonly hadTrailingNewline: boolean;
}): string {
  const output = [...input.lines];
  const lastNonBlank = lastNonBlankLineIn(
    output,
    input.bodyStartLine,
    input.ownerZoneEnd,
  );
  if (lastNonBlank === -1) {
    return appendIntoEmptyOwnerZone({
      output,
      headingLine: input.headingLine,
      bodyStartLine: input.bodyStartLine,
      ownerZoneEnd: input.ownerZoneEnd,
      line: input.line,
      fileEol: input.fileEol,
      hadTrailingNewline: input.hadTrailingNewline,
    });
  }
  const insertAt = lastNonBlank + 1;
  ensureLineEol(output, lastNonBlank, input.fileEol);
  if (insertAt === output.length) {
    output.push({
      text: input.line,
      eol: input.hadTrailingNewline ? input.fileEol : "",
    });
  } else {
    output.splice(insertAt, 0, { text: input.line, eol: input.fileEol });
  }
  return textFromLines(output);
}

export function removeMatchedLine(input: {
  readonly lines: readonly TextLine[];
  readonly matchIndex: number;
  readonly hadTrailingNewline: boolean;
}): string {
  const output = [...input.lines];
  output.splice(input.matchIndex, 1);
  const prevLine =
    input.matchIndex > 0 ? output[input.matchIndex - 1] : undefined;
  const nextLine = output[input.matchIndex];
  if (
    prevLine !== undefined &&
    nextLine !== undefined &&
    prevLine.text.trim() === "" &&
    nextLine.text.trim() === ""
  ) {
    output.splice(input.matchIndex, 1);
  }
  if (
    !input.hadTrailingNewline &&
    input.matchIndex >= output.length &&
    output.length > 0
  ) {
    while (
      output.length > 1 &&
      (output[output.length - 1]?.text ?? "").trim() === ""
    ) {
      output.pop();
    }
    const last = output[output.length - 1];
    if (last !== undefined) {
      output[output.length - 1] = { text: last.text, eol: "" };
    }
  }
  return textFromLines(output);
}
