import { nextFence } from "../shared/rules.ts";
import {
  formatRebuiltTime,
  formatWrittenDate,
  unwrapObsidianCalloutTitle,
} from "./presentation/rules.ts";
import {
  blockKeyFromPlainBlock,
  normalizePlainBlock,
  parseSectionLines,
} from "./rules.ts";
import type {
  BlockAppearance,
  BlockKey,
  CustomSectionBlockMatch,
  ObservedAppearance,
  PlainBlock,
  SurfaceFinding,
} from "./rules.ts";

const thirdLevelHeadingPattern = /^###[ \t]+(.+?)[ \t]*$/;
const anyHeadingPattern = /^#{1,6}[ \t]+/;
const calloutStartPattern =
  /^>[ \t]*\[!([A-Za-z0-9_-]+)\]([-+]?)(?:[ \t]+(.*?))?[ \t]*$/;
const innerCalloutMarkerPattern = /^\[![A-Za-z0-9_-]+\]/;
const chapterKeyPattern = /^(\d{4}-\d{2})(?:$|\s)/;
const volumeKeyPattern = /^(\d{4})$/;
const blockIdLinePattern = /^\^[A-Za-z0-9-]+$/;
const allowedObsidianCalloutTypes: ReadonlySet<string> = new Set([
  "success",
  "example",
  "info",
]);

export type ParsedObsidianBlock = {
  readonly key: BlockKey;
  readonly plain: PlainBlock | null;
  readonly appearance: ObservedAppearance;
  readonly nativeBytes: string;
  readonly line: number;
  readonly startLine: number;
  readonly endLine: number;
};

export type ParsedObsidianSection = {
  readonly blocks: readonly ParsedObsidianBlock[];
  readonly findings: readonly SurfaceFinding[];
};

type ParsedCalloutMatch = {
  readonly block: ParsedObsidianBlock;
  readonly findings: readonly SurfaceFinding[];
};

function blockIdForKey(key: BlockKey): string | null {
  const chapterMatch = chapterKeyPattern.exec(key);
  if (chapterMatch !== null && chapterMatch[1] !== undefined) {
    return `^c-${chapterMatch[1]}`;
  }
  const volumeMatch = volumeKeyPattern.exec(key);
  if (volumeMatch !== null && volumeMatch[1] !== undefined) {
    return `^v-${volumeMatch[1]}`;
  }
  return null;
}

export function validateObsidianAppearance(
  appearance: BlockAppearance,
): string | null {
  if (appearance.kind === "command") {
    if (formatWrittenDate(appearance.writtenOn) === null) {
      return `Invalid writtenOn "${appearance.writtenOn}": provide an ISO date (YYYY-MM-DD) or display date (<d> <Mon> <yyyy>).`;
    }
  }
  if (appearance.kind === "generated") {
    if (formatRebuiltTime(appearance.rebuiltAt) === null) {
      return `Invalid rebuiltAt "${appearance.rebuiltAt}": provide an ISO timestamp or display time (<d> <Mon> <h:mm> <am|pm>).`;
    }
  }
  return null;
}

export function extractThirdLevelHeading(plain: PlainBlock): string | null {
  const normalized = normalizePlainBlock(plain);
  const firstLine = normalized.split("\n")[0] ?? "";
  const matched = thirdLevelHeadingPattern.exec(firstLine);
  if (matched === null || matched[1] === undefined) return null;
  return matched[1].trim();
}

function calloutTitleLine(
  headingText: string,
  appearance: BlockAppearance,
): string {
  switch (appearance.kind) {
    case "approved":
      return `> [!success]- ${headingText}`;
    case "draft":
      return `> [!example] ${headingText}`;
    case "command": {
      const formatted =
        formatWrittenDate(appearance.writtenOn) ?? appearance.writtenOn.trim();
      return `> [!info] ${headingText} · written ${formatted}`;
    }
    case "generated": {
      const formatted =
        formatRebuiltTime(appearance.rebuiltAt) ?? appearance.rebuiltAt.trim();
      return `> [!info] ${headingText} · rebuilt nightly, last ${formatted}`;
    }
  }
}

export function renderCalloutBlock(
  key: BlockKey,
  plain: PlainBlock,
  appearance: BlockAppearance,
): string {
  const normalized = normalizePlainBlock(plain);
  const lines = normalized.split("\n");
  const headingText = extractThirdLevelHeading(normalized) ?? key;
  const bodyLines = lines.slice(1);
  const rendered: string[] = [calloutTitleLine(headingText, appearance)];
  if (bodyLines.length > 0) {
    rendered.push(">");
    for (const line of bodyLines) {
      rendered.push(line === "" ? ">" : `> ${line}`);
    }
  }
  const blockId = blockIdForKey(key);
  if (blockId !== null) {
    rendered.push("", blockId);
  }
  return rendered.join("\n");
}

function stripQuotePrefix(line: string): string {
  if (line.startsWith("> ")) return line.slice(2);
  if (line.startsWith(">")) {
    const rest = line.slice(1);
    return rest.trim() === "" ? "" : rest;
  }
  return line;
}

function inspectCalloutBodyFault(
  bodyLines: readonly string[],
  headingText: string,
): string | null {
  if (headingText === "") {
    return "Callout has no block title and does not wrap a whole block.";
  }
  let fence: string | null = null;
  for (const line of bodyLines) {
    const updatedFence = nextFence(fence, line);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (inFence) continue;
    if (anyHeadingPattern.test(line)) {
      return "Callout wraps a Markdown heading instead of a single block.";
    }
    if (innerCalloutMarkerPattern.test(line.trimStart())) {
      return "Callout contains a nested or unseparated callout instead of a single block.";
    }
  }
  if (fence !== null) {
    return "Callout ends inside an unclosed code fence (half-wrapped).";
  }
  return null;
}

function isHalfWrappedContinuation(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === "") return false;
  if (anyHeadingPattern.test(line)) return false;
  if (calloutStartPattern.test(line)) return false;
  if (blockIdLinePattern.test(trimmed)) return false;
  if (trimmed.startsWith("%%")) return false;
  return true;
}

function scanHalfWrappedTrailingEnd(
  lines: readonly string[],
  calloutEnd: number,
  endLimit: number,
): number {
  let cursor = calloutEnd;
  while (cursor < endLimit && isHalfWrappedContinuation(lines[cursor] ?? "")) {
    cursor += 1;
  }
  return cursor;
}

function inspectAdapterBlockId(
  lines: readonly string[],
  calloutEnd: number,
  endLimit: number,
  key: BlockKey,
  startIndex: number,
): { readonly blockEnd: number; readonly finding: SurfaceFinding | null } {
  const expectedBlockId = blockIdForKey(key);
  if (expectedBlockId === null) {
    return { blockEnd: calloutEnd, finding: null };
  }
  let lookahead = calloutEnd;
  while (lookahead < endLimit && (lines[lookahead] ?? "").trim() === "") {
    lookahead += 1;
  }
  const candidate = lookahead < endLimit ? (lines[lookahead] ?? "").trim() : "";
  if (candidate === expectedBlockId) {
    return { blockEnd: lookahead + 1, finding: null };
  }
  if (blockIdLinePattern.test(candidate)) {
    return {
      blockEnd: lookahead + 1,
      finding: {
        block: key,
        kind: "presentation",
        line: lookahead + 1,
        detail: `Block "${key}" has block ID "${candidate}" instead of "${expectedBlockId}".`,
      },
    };
  }
  return {
    blockEnd: calloutEnd,
    finding: {
      block: key,
      kind: "presentation",
      line: startIndex + 1,
      detail: `Block "${key}" is missing its block ID line "${expectedBlockId}".`,
    },
  };
}

function parseCalloutAt(
  lines: readonly string[],
  startIndex: number,
  endLimit: number,
  match: RegExpExecArray,
): CustomSectionBlockMatch<ParsedCalloutMatch> {
  const calloutType = (match[1] ?? "").toLowerCase();
  const folded = match[2] === "-";
  const rawTitle = (match[3] ?? "").trim();

  let cursor = startIndex + 1;
  while (cursor < endLimit && (lines[cursor] ?? "").startsWith(">")) {
    cursor += 1;
  }
  const calloutEnd = cursor;

  const { headingText, titleNote } = unwrapObsidianCalloutTitle(
    calloutType,
    rawTitle,
  );
  const bodyLines = lines
    .slice(startIndex + 1, calloutEnd)
    .map(stripQuotePrefix);
  const trimmedBody =
    bodyLines.length > 0 && bodyLines[0] === ""
      ? bodyLines.slice(1)
      : bodyLines;
  const plainCandidate = normalizePlainBlock(
    [`### ${headingText}`, ...trimmedBody].join("\n"),
  );
  const key = headingText === "" ? "" : blockKeyFromPlainBlock(plainCandidate);
  const blockLabel = key === "" ? null : key;
  const findings: SurfaceFinding[] = [];

  if (!allowedObsidianCalloutTypes.has(calloutType)) {
    findings.push({
      block: blockLabel,
      kind: "presentation",
      line: startIndex + 1,
      detail: `Callout type "${calloutType}" is not allowed in this section; only success, example and info callouts are written by commands.`,
    });
  }

  const trailingEnd = scanHalfWrappedTrailingEnd(lines, calloutEnd, endLimit);
  const malformedDetail =
    trailingEnd > calloutEnd
      ? "Callout is half-wrapped: unquoted text continues immediately after the callout."
      : inspectCalloutBodyFault(bodyLines, headingText);

  if (malformedDetail !== null) {
    const blockEnd = trailingEnd;
    findings.push({
      block: blockLabel,
      kind: "presentation",
      line: startIndex + 1,
      detail:
        blockLabel === null
          ? malformedDetail
          : `Block "${blockLabel}": ${malformedDetail}`,
    });
    return {
      block: {
        block: {
          key,
          plain: null,
          appearance: { kind: "malformed", detail: malformedDetail },
          nativeBytes: lines.slice(startIndex, blockEnd).join("\n"),
          line: startIndex + 1,
          startLine: startIndex,
          endLine: blockEnd,
        },
        findings,
      },
      nextIndex: blockEnd,
    };
  }

  const idCheck = inspectAdapterBlockId(
    lines,
    calloutEnd,
    endLimit,
    key,
    startIndex,
  );
  if (idCheck.finding !== null) {
    findings.push(idCheck.finding);
  }
  const blockEnd = idCheck.blockEnd;
  return {
    block: {
      block: {
        key,
        plain: plainCandidate,
        appearance: {
          kind: "callout",
          callout: calloutType,
          titleNote,
          folded,
          hasClosingLine: false,
        },
        nativeBytes: lines.slice(startIndex, blockEnd).join("\n"),
        line: startIndex + 1,
        startLine: startIndex,
        endLine: blockEnd,
      },
      findings,
    },
    nextIndex: blockEnd,
  };
}

function matchCalloutAt(
  lines: readonly string[],
  index: number,
  endLine: number,
): CustomSectionBlockMatch<ParsedCalloutMatch> | null {
  const calloutMatch = calloutStartPattern.exec(lines[index] ?? "");
  if (calloutMatch === null) return null;
  return parseCalloutAt(lines, index, endLine, calloutMatch);
}

function countCommentDelimiters(text: string): number {
  let count = 0;
  let cursor = 0;
  while (cursor < text.length) {
    const found = text.indexOf("%%", cursor);
    if (found === -1) break;
    count += 1;
    cursor = found + 2;
  }
  return count;
}

function findContainingBlockKey(
  blocks: readonly ParsedObsidianBlock[],
  lineIndex: number,
): BlockKey | null {
  for (const block of blocks) {
    if (lineIndex >= block.startLine && lineIndex < block.endLine) {
      return block.key === "" ? null : block.key;
    }
  }
  return null;
}

type CommentFenceState = {
  outer: string | null;
  inner: string | null;
};

function advanceCommentFenceState(
  state: CommentFenceState,
  line: string,
): boolean {
  const updatedOuter = nextFence(state.outer, line);
  const inOuter = state.outer !== null || updatedOuter !== null;
  state.outer = updatedOuter;
  if (inOuter) {
    state.inner = null;
    return true;
  }
  if (!line.startsWith(">")) {
    state.inner = null;
    return false;
  }
  const updatedInner = nextFence(state.inner, stripQuotePrefix(line));
  const inInner = state.inner !== null || updatedInner !== null;
  state.inner = updatedInner;
  return inInner;
}

function findCommentFindings(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  blocks: readonly ParsedObsidianBlock[],
): readonly SurfaceFinding[] {
  const findings: SurfaceFinding[] = [];
  const fenceState: CommentFenceState = { outer: null, inner: null };
  let inComment = false;

  for (let index = startLine; index < endLine; index += 1) {
    const line = lines[index] ?? "";
    if (advanceCommentFenceState(fenceState, line)) continue;
    const delimiterCount = countCommentDelimiters(line);
    if (delimiterCount === 0) continue;
    if (!inComment) {
      findings.push({
        block: findContainingBlockKey(blocks, index),
        kind: "presentation",
        line: index + 1,
        detail: `Obsidian comment ("%%") is not allowed in this section.`,
      });
    }
    if (delimiterCount % 2 === 1) {
      inComment = !inComment;
    }
  }
  return findings;
}

export function parseObsidianSectionBlocks(
  lines: readonly string[],
  startLine: number,
  endLine: number,
): ParsedObsidianSection {
  const blocks: ParsedObsidianBlock[] = [];
  const findings: SurfaceFinding[] = [];

  for (const entry of parseSectionLines(
    lines,
    startLine,
    endLine,
    matchCalloutAt,
  )) {
    if (entry.kind === "custom") {
      blocks.push(entry.block.block);
      findings.push(...entry.block.findings);
      continue;
    }
    const { block } = entry;
    blocks.push({
      key: block.key,
      plain: block.plain,
      appearance: { kind: "plain" },
      nativeBytes: lines.slice(block.startLine, block.endLine).join("\n"),
      line: block.line,
      startLine: block.startLine,
      endLine: block.endLine,
    });
  }

  findings.push(...findCommentFindings(lines, startLine, endLine, blocks));
  return { blocks, findings };
}
