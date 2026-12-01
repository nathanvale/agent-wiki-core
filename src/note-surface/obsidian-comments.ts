import { nextFence } from "../shared/rules.ts";
import type { BlockKey, SurfaceFinding } from "./rules.ts";

export type ObsidianBlockSpan = {
  readonly key: BlockKey;
  readonly startLine: number;
  readonly endLine: number;
};

type CommentFenceState = {
  outer: string | null;
  inner: string | null;
};

const leadingSpacesQuotePattern = /^[ ]{1,3}(?=>)/;
const quoteLinePattern = /^[ ]{0,3}>/;

export function cutCalloutPrefix(line: string): string {
  const normalized = line.replace(leadingSpacesQuotePattern, "");
  if (normalized.startsWith("> ")) return normalized.slice(2);
  if (normalized.startsWith(">")) {
    const rest = normalized.slice(1);
    return rest.trim() === "" ? "" : rest;
  }
  return line;
}

export function formatBlockFindingDetail(
  blockLabel: BlockKey | null,
  detail: string,
): string {
  const label = blockLabel ?? "(untitled)";
  return `Block "${label}": ${detail}`;
}

function findClosingBackticks(
  text: string,
  start: number,
  tickCount: number,
): number {
  let cursor = start;
  while (cursor < text.length) {
    if (text[cursor] !== "`") {
      cursor += 1;
      continue;
    }
    let runLength = 0;
    while (
      cursor + runLength < text.length &&
      text[cursor + runLength] === "`"
    ) {
      runLength += 1;
    }
    if (runLength === tickCount) return cursor;
    cursor += runLength;
  }
  return -1;
}

function countCommentDelimiters(text: string): number {
  let count = 0;
  let cursor = 0;
  while (cursor < text.length) {
    if (text[cursor] === "`") {
      let tickCount = 0;
      while (
        cursor + tickCount < text.length &&
        text[cursor + tickCount] === "`"
      ) {
        tickCount += 1;
      }
      const closing = findClosingBackticks(text, cursor + tickCount, tickCount);
      cursor = closing === -1 ? cursor + tickCount : closing + tickCount;
      continue;
    }
    if (text[cursor] === "%" && text[cursor + 1] === "%") {
      count += 1;
      cursor += 2;
      continue;
    }
    cursor += 1;
  }
  return count;
}

function findContainingBlockKey(
  blocks: readonly ObsidianBlockSpan[],
  lineIndex: number,
): BlockKey | null {
  for (const block of blocks) {
    if (lineIndex >= block.startLine && lineIndex < block.endLine) {
      return block.key === "" ? null : block.key;
    }
  }
  return null;
}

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
  if (!quoteLinePattern.test(line)) {
    state.inner = null;
    return false;
  }
  const updatedInner = nextFence(state.inner, cutCalloutPrefix(line));
  const inInner = state.inner !== null || updatedInner !== null;
  state.inner = updatedInner;
  return inInner;
}

export function obsidianCommentFindings(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  blocks: readonly ObsidianBlockSpan[],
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
      const containingBlock = findContainingBlockKey(blocks, index);
      const baseDetail = `Obsidian comment ("%%") is not allowed in this section.`;
      findings.push({
        block: containingBlock,
        kind: "presentation",
        line: index + 1,
        detail:
          containingBlock === null
            ? baseDetail
            : formatBlockFindingDetail(containingBlock, baseDetail),
      });
    }
    if (delimiterCount % 2 === 1) {
      inComment = !inComment;
    }
  }
  return findings;
}
