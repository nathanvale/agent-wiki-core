import { nextFence } from "../shared/rules.ts";
import {
  cutCalloutPrefix,
  formatBlockFindingDetail,
  obsidianCommentFindings,
} from "./obsidian-comments.ts";
import {
  formatRebuiltInstant,
  formatWrittenDate,
  parseObsidianCalloutTitle,
} from "./callout/rules.ts";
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
const quoteLinePattern = /^[ ]{0,3}>/;
const calloutStartPattern =
  /^[ ]{0,3}>[ \t]*\[!([A-Za-z0-9_-]+)\]([-+]?)(?:[ \t]+(.*?))?[ \t]*$/;
const nestedCalloutMarkerPattern =
  /^(?:[ \t]*(?:>|[-*+][ \t]+|\d+[.)][ \t]+))*[ \t]*\[![A-Za-z0-9_-]+\]/;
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
        formatRebuiltInstant(appearance.rebuiltAt) ??
        appearance.rebuiltAt.trim();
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

function scanQuotedCalloutEnd(
  lines: readonly string[],
  startIndex: number,
  endLimit: number,
): number {
  let cursor = startIndex + 1;
  let fence: string | null = null;
  while (cursor < endLimit) {
    const line = lines[cursor] ?? "";
    if (!quoteLinePattern.test(line)) break;
    if (fence === null && calloutStartPattern.test(line)) break;
    fence = nextFence(fence, cutCalloutPrefix(line));
    cursor += 1;
  }
  return cursor;
}

function calloutTypeFault(
  calloutType: string,
  key: BlockKey,
  rawTitle: string,
): string | null {
  if (!allowedObsidianCalloutTypes.has(calloutType)) {
    return `Callout type "${calloutType}" is not allowed in this section; only success, example and info callouts are written by commands.`;
  }
  if (calloutType === "success" || calloutType === "example") {
    if (blockIdForKey(key) === null) {
      return `Callout type "${calloutType}" is only allowed for chapter, draft or volume blocks.`;
    }
    if (parseObsidianCalloutTitle("info", rawTitle).titleNote !== null) {
      return `Callout type "${calloutType}" cannot carry a command or generated title note.`;
    }
  }
  return null;
}

function inspectLeadingJoin(
  lines: readonly string[],
  sectionStart: number,
  startIndex: number,
): string | null {
  if (startIndex <= sectionStart) return null;
  const previous = lines[startIndex - 1] ?? "";
  if (previous.trim() === "") return null;
  if (quoteLinePattern.test(previous)) {
    return "Callout is preceded by a block quote or callout without a blank line.";
  }
  return "Callout is preceded by text without a blank line.";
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
    if (nestedCalloutMarkerPattern.test(line)) {
      return "Callout contains a nested or unseparated callout instead of a single block.";
    }
  }
  if (fence !== null) {
    return "Callout ends inside an unclosed code fence (half-wrapped).";
  }
  return null;
}

function isImmediateContinuationLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === "") return false;
  if (anyHeadingPattern.test(line)) return false;
  if (blockIdLinePattern.test(trimmed)) return false;
  if (trimmed.startsWith("%%")) return false;
  return true;
}

function inspectTrailingJoin(
  lines: readonly string[],
  afterIndex: number,
  endLimit: number,
): string | null {
  if (afterIndex >= endLimit) return null;
  const immediate = lines[afterIndex] ?? "";
  if (calloutStartPattern.test(immediate)) {
    return "Callout is immediately followed by another callout without a blank line.";
  }
  if (isImmediateContinuationLine(immediate)) {
    return "Callout is half-wrapped: unquoted text continues immediately after the callout.";
  }
  let lookahead = afterIndex;
  while (lookahead < endLimit && (lines[lookahead] ?? "").trim() === "") {
    lookahead += 1;
  }
  if (lookahead >= endLimit) return null;
  const nextLine = lines[lookahead] ?? "";
  if (quoteLinePattern.test(nextLine) && !calloutStartPattern.test(nextLine)) {
    return "Callout is half-wrapped: quoted lines continue after a blank line without a '>' separator.";
  }
  return null;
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
    if (blankCount === 1) return { blockEnd: lookahead + 1, finding: null };
    return {
      blockEnd: lookahead + 1,
      finding: presentationFinding(
        key,
        lookahead + 1,
        `Block ID line "${expectedBlockId}" must be preceded by exactly one blank line (found ${String(blankCount)}).`,
      ),
    };
  }
  if (blockIdLinePattern.test(candidate)) {
    return {
      blockEnd: lookahead + 1,
      finding: presentationFinding(
        key,
        lookahead + 1,
        `Has block ID "${candidate}" instead of "${expectedBlockId}".`,
      ),
    };
  }
  return {
    blockEnd: calloutEnd,
    finding: presentationFinding(
      key,
      startIndex + 1,
      `Missing its block ID line "${expectedBlockId}".`,
    ),
  };
}

function presentationFinding(
  blockLabel: BlockKey | null,
  lineNumber: number,
  detail: string,
): SurfaceFinding {
  return {
    block: blockLabel,
    kind: "presentation",
    line: lineNumber,
    detail: formatBlockFindingDetail(blockLabel, detail),
  };
}

function calloutBlockMatch(
  lines: readonly string[],
  startIndex: number,
  blockEnd: number,
  key: BlockKey,
  plain: PlainBlock | null,
  appearance: ObservedAppearance,
  findings: readonly SurfaceFinding[],
): CustomSectionBlockMatch<ParsedCalloutMatch> {
  return {
    block: {
      block: {
        key,
        plain,
        appearance,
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

type CalloutFaultInput = {
  readonly lines: readonly string[];
  readonly sectionStart: number;
  readonly startIndex: number;
  readonly calloutEnd: number;
  readonly endLimit: number;
  readonly calloutType: string;
  readonly rawTitle: string;
  readonly headingText: string;
  readonly bodyLines: readonly string[];
  readonly key: BlockKey;
};

function collectCalloutFaults(input: CalloutFaultInput): {
  readonly blockEnd: number;
  readonly detail: string | null;
  readonly findings: readonly SurfaceFinding[];
} {
  const { lines, sectionStart, startIndex, calloutEnd, endLimit, key } = input;
  const blockLabel = key === "" ? null : key;
  const lineNumber = startIndex + 1;
  const findings: SurfaceFinding[] = [];
  const typeFault = calloutTypeFault(input.calloutType, key, input.rawTitle);
  const leadingFault = inspectLeadingJoin(lines, sectionStart, startIndex);
  if (typeFault !== null) {
    findings.push(presentationFinding(blockLabel, lineNumber, typeFault));
  }
  if (leadingFault !== null) {
    findings.push(presentationFinding(blockLabel, lineNumber, leadingFault));
  }
  const bodyFault = inspectCalloutBodyFault(input.bodyLines, input.headingText);
  if (bodyFault !== null) {
    findings.push(presentationFinding(blockLabel, lineNumber, bodyFault));
    return {
      blockEnd: calloutEnd,
      detail: typeFault ?? leadingFault ?? bodyFault,
      findings,
    };
  }
  const idCheck =
    typeFault === null
      ? inspectAdapterBlockId(lines, calloutEnd, endLimit, key, startIndex)
      : { blockEnd: calloutEnd, finding: null };
  const trailingFault = inspectTrailingJoin(lines, idCheck.blockEnd, endLimit);
  if (idCheck.finding !== null) findings.push(idCheck.finding);
  if (trailingFault !== null) {
    findings.push(presentationFinding(blockLabel, lineNumber, trailingFault));
  }
  const detail =
    findings.length === 0
      ? null
      : (typeFault ??
        leadingFault ??
        trailingFault ??
        idCheck.finding?.detail ??
        "Callout is not whole.");
  return { blockEnd: idCheck.blockEnd, detail, findings };
}

function parseCalloutAt(
  lines: readonly string[],
  sectionStart: number,
  startIndex: number,
  endLimit: number,
  match: RegExpExecArray,
): CustomSectionBlockMatch<ParsedCalloutMatch> {
  const calloutType = (match[1] ?? "").toLowerCase();
  const folded = match[2] === "-";
  const rawTitle = (match[3] ?? "").trim();
  const calloutEnd = scanQuotedCalloutEnd(lines, startIndex, endLimit);
  const { headingText, titleNote } = parseObsidianCalloutTitle(
    calloutType,
    rawTitle,
  );
  const bodyLines = lines
    .slice(startIndex + 1, calloutEnd)
    .map(cutCalloutPrefix);
  const trimmedBody =
    bodyLines.length > 0 && bodyLines[0] === ""
      ? bodyLines.slice(1)
      : bodyLines;
  const plainCandidate = normalizePlainBlock(
    [`### ${headingText}`, ...trimmedBody].join("\n"),
  );
  const key = headingText === "" ? "" : blockKeyFromPlainBlock(plainCandidate);

  const inspected = collectCalloutFaults({
    lines,
    sectionStart,
    startIndex,
    calloutEnd,
    endLimit,
    calloutType,
    rawTitle,
    headingText,
    bodyLines,
    key,
  });
  if (inspected.detail !== null) {
    return calloutBlockMatch(
      lines,
      startIndex,
      inspected.blockEnd,
      key,
      null,
      { kind: "malformed", detail: inspected.detail },
      inspected.findings,
    );
  }
  return calloutBlockMatch(
    lines,
    startIndex,
    inspected.blockEnd,
    key,
    plainCandidate,
    {
      kind: "callout",
      callout: calloutType,
      titleNote,
      folded,
      hasClosingLine: false,
    },
    [],
  );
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
    (sectionLines, index, limit) => {
      const calloutMatch = calloutStartPattern.exec(sectionLines[index] ?? "");
      if (calloutMatch === null) return null;
      return parseCalloutAt(
        sectionLines,
        startLine,
        index,
        limit,
        calloutMatch,
      );
    },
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

  findings.push(...obsidianCommentFindings(lines, startLine, endLine, blocks));
  return { blocks, findings };
}
