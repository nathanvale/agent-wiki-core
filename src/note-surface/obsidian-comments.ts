import { nextFence } from "../shared/rules.ts";
import type { BlockKey, SurfaceFinding } from "./rules.ts";

export type CommentBlockSpan = {
  readonly key: BlockKey;
  readonly startLine: number;
  readonly endLine: number;
};

type CommentFenceState = {
  outer: string | null;
  inner: string | null;
};

export function stripQuotePrefix(line: string): string {
  if (line.startsWith("> ")) return line.slice(2);
  if (line.startsWith(">")) {
    const rest = line.slice(1);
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
  blocks: readonly CommentBlockSpan[],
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
  if (!line.startsWith(">")) {
    state.inner = null;
    return false;
  }
  const updatedInner = nextFence(state.inner, stripQuotePrefix(line));
  const inInner = state.inner !== null || updatedInner !== null;
  state.inner = updatedInner;
  return inInner;
}

export function findObsidianCommentFindings(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  blocks: readonly CommentBlockSpan[],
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
