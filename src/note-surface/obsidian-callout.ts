import { nextFence } from "../shared/rules.ts";
import {
  findObsidianCommentFindings,
  formatBlockFindingDetail,
  stripQuotePrefix,
} from "./obsidian-comments.ts";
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
const innerCalloutMarkerPattern = /^(?:>[ \t]*)*\[![A-Za-z0-9_-]+\]/;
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

function isTrailingContinuationLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === "") return false;
  if (anyHeadingPattern.test(line)) return false;
  if (calloutStartPattern.test(line)) return false;
  if (blockIdLinePattern.test(trimmed)) return false;
  if (trimmed.startsWith("%%")) return false;
  return true;
}

function inspectTrailingContinuation(
  lines: readonly string[],
  afterIndex: number,
  endLimit: number,
): string | null {
  if (afterIndex >= endLimit) return null;
  const immediate = lines[afterIndex] ?? "";
  if (isTrailingContinuationLine(immediate)) {
    return "Callout is half-wrapped: unquoted text continues immediately after the callout.";
  }
  let lookahead = afterIndex;
  while (lookahead < endLimit && (lines[lookahead] ?? "").trim() === "") {
    lookahead += 1;
  }
  if (lookahead >= endLimit) return null;
  const nextLine = lines[lookahead] ?? "";
  if (!isTrailingContinuationLine(nextLine)) return null;
  if (nextLine.startsWith(">")) {
    return "Callout is half-wrapped: quoted lines continue after a blank line without a '>' separator.";
  }
  return "Callout is half-wrapped: unquoted text continues after a blank line.";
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
  const blankCount = lookahead - calloutEnd;
  const candidate = lookahead < endLimit ? (lines[lookahead] ?? "").trim() : "";
  if (candidate === expectedBlockId) {
    if (blankCount === 1) {
      return { blockEnd: lookahead + 1, finding: null };
    }
    return {
      blockEnd: lookahead + 1,
      finding: {
        block: key,
        kind: "presentation",
        line: lookahead + 1,
        detail: formatBlockFindingDetail(
          key,
          `Block ID line "${expectedBlockId}" must be preceded by exactly one blank line (found ${String(blankCount)}).`,
        ),
      },
    };
  }
  if (blockIdLinePattern.test(candidate)) {
    return {
      blockEnd: lookahead + 1,
      finding: {
        block: key,
        kind: "presentation",
        line: lookahead + 1,
        detail: formatBlockFindingDetail(
          key,
          `Has block ID "${candidate}" instead of "${expectedBlockId}".`,
        ),
      },
    };
  }
  return {
    blockEnd: calloutEnd,
    finding: {
      block: key,
      kind: "presentation",
      line: startIndex + 1,
      detail: formatBlockFindingDetail(
        key,
        `Missing its block ID line "${expectedBlockId}".`,
      ),
    },
  };
}

function malformedCalloutMatch(
  lines: readonly string[],
  startIndex: number,
  blockEnd: number,
  key: BlockKey,
  blockLabel: BlockKey | null,
  detail: string,
  findings: SurfaceFinding[],
): CustomSectionBlockMatch<ParsedCalloutMatch> {
  findings.push({
    block: blockLabel,
    kind: "presentation",
    line: startIndex + 1,
    detail: formatBlockFindingDetail(blockLabel, detail),
  });
  return {
    block: {
      block: {
        key,
        plain: null,
        appearance: { kind: "malformed", detail },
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

function scanQuotedCalloutEnd(
  lines: readonly string[],
  startIndex: number,
  endLimit: number,
): number {
  let cursor = startIndex + 1;
  while (cursor < endLimit && (lines[cursor] ?? "").startsWith(">")) {
    cursor += 1;
  }
  return cursor;
}

function disallowedTypeFinding(
  calloutType: string,
  blockLabel: BlockKey | null,
  startIndex: number,
): SurfaceFinding | null {
  if (allowedObsidianCalloutTypes.has(calloutType)) return null;
  return {
    block: blockLabel,
    kind: "presentation",
    line: startIndex + 1,
    detail: formatBlockFindingDetail(
      blockLabel,
      `Callout type "${calloutType}" is not allowed in this section; only success, example and info callouts are written by commands.`,
    ),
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
  const calloutEnd = scanQuotedCalloutEnd(lines, startIndex, endLimit);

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
  const typeFinding = disallowedTypeFinding(
    calloutType,
    blockLabel,
    startIndex,
  );
  const findings: SurfaceFinding[] = typeFinding === null ? [] : [typeFinding];

  const bodyFault = inspectCalloutBodyFault(bodyLines, headingText);
  if (bodyFault !== null) {
    return malformedCalloutMatch(
      lines,
      startIndex,
      calloutEnd,
      key,
      blockLabel,
      bodyFault,
      findings,
    );
  }

  const idCheck = inspectAdapterBlockId(
    lines,
    calloutEnd,
    endLimit,
    key,
    startIndex,
  );
  const trailingFault = inspectTrailingContinuation(
    lines,
    idCheck.blockEnd,
    endLimit,
  );
  if (trailingFault !== null) {
    if (idCheck.finding !== null && idCheck.blockEnd > calloutEnd) {
      findings.push(idCheck.finding);
    }
    return malformedCalloutMatch(
      lines,
      startIndex,
      idCheck.blockEnd,
      key,
      blockLabel,
      trailingFault,
      findings,
    );
  }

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

  findings.push(
    ...findObsidianCommentFindings(lines, startLine, endLine, blocks),
  );
  return { blocks, findings };
}
