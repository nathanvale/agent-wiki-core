import { nextFence } from "../shared/rules.ts";
import { blockKeyFromPlainBlock, normalizePlainBlock } from "./rules.ts";
import type {
  BlockAppearance,
  BlockKey,
  ObservedAppearance,
  PlainBlock,
} from "./rules.ts";

const shortMonths = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const monthAlternation = shortMonths.join("|");
const isoDatePrefixPattern = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/;
const isoDateTimePattern =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const thirdLevelHeadingPattern = /^###[ \t]+(.+?)[ \t]*$/;
const calloutStartPattern =
  /^>[ \t]*\[!([A-Za-z0-9_-]+)\]([-+]?)(?:[ \t]+(.*?))?[ \t]*$/;
const blockIdLinePattern = /^\^[A-Za-z0-9_-]+[ \t]*$/;
const chapterKeyPattern = /^(\d{4}-\d{2})(?:$|\s)/;
const volumeKeyPattern = /^(\d{4})$/;
const commandTitleNotePattern = new RegExp(
  ` · written (\\d{1,2} (?:${monthAlternation}) \\d{4})$`,
);
const generatedTitleNotePattern = new RegExp(
  ` · rebuilt nightly, last (\\d{1,2} (?:${monthAlternation}) \\d{1,2}:\\d{2} (?:am|pm))$`,
);

export type ParsedObsidianBlock = {
  readonly key: BlockKey;
  readonly plain: PlainBlock;
  readonly appearance: ObservedAppearance;
  readonly nativeBytes: string;
  readonly line: number;
  readonly startLine: number;
  readonly endLine: number;
};

function shortMonthName(monthNumber: number): string | null {
  if (monthNumber < 1 || monthNumber > 12) return null;
  return shortMonths[monthNumber - 1] ?? null;
}

function formatWrittenDate(raw: string): string {
  const trimmed = raw.trim();
  const matched = isoDatePrefixPattern.exec(trimmed);
  if (matched === null) return trimmed;
  const year = matched[1];
  const month = shortMonthName(Number.parseInt(matched[2] ?? "", 10));
  const day = Number.parseInt(matched[3] ?? "", 10);
  if (year === undefined || month === null || Number.isNaN(day)) return trimmed;
  return `${String(day)} ${month} ${year}`;
}

function formatRebuiltTime(raw: string): string {
  const trimmed = raw.trim();
  const matched = isoDateTimePattern.exec(trimmed);
  if (matched === null) return trimmed;
  const month = shortMonthName(Number.parseInt(matched[2] ?? "", 10));
  const day = Number.parseInt(matched[3] ?? "", 10);
  const hour24 = Number.parseInt(matched[4] ?? "", 10);
  const minute = matched[5];
  if (
    month === null ||
    Number.isNaN(day) ||
    Number.isNaN(hour24) ||
    minute === undefined
  ) {
    return trimmed;
  }
  const period = hour24 >= 12 ? "pm" : "am";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(day)} ${month} ${String(hour12)}:${minute} ${period}`;
}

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
    case "command":
      return `> [!info] ${headingText} · written ${formatWrittenDate(appearance.writtenOn)}`;
    case "generated":
      return `> [!info] ${headingText} · rebuilt nightly, last ${formatRebuiltTime(appearance.rebuiltAt)}`;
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
      rendered.push(line.trim() === "" ? ">" : `> ${line}`);
    }
  }
  const blockId = blockIdForKey(key);
  if (blockId !== null) {
    rendered.push("", blockId);
  }
  return rendered.join("\n");
}

function unwrapCalloutTitle(
  calloutType: string,
  rawTitle: string,
): { readonly headingText: string; readonly titleNote: string | null } {
  if (calloutType === "info") {
    const commandMatch = commandTitleNotePattern.exec(rawTitle);
    if (commandMatch !== null && commandMatch[1] !== undefined) {
      return {
        headingText: rawTitle.slice(0, commandMatch.index).trim(),
        titleNote: `written ${commandMatch[1]}`,
      };
    }
    const generatedMatch = generatedTitleNotePattern.exec(rawTitle);
    if (generatedMatch !== null && generatedMatch[1] !== undefined) {
      return {
        headingText: rawTitle.slice(0, generatedMatch.index).trim(),
        titleNote: `rebuilt nightly, last ${generatedMatch[1]}`,
      };
    }
  }
  return { headingText: rawTitle.trim(), titleNote: null };
}

function stripQuotePrefix(line: string): string {
  if (line.startsWith("> ")) return line.slice(2);
  if (line.startsWith(">")) {
    const rest = line.slice(1);
    return rest.trim() === "" ? "" : rest;
  }
  return line;
}

function parseCalloutAt(
  lines: readonly string[],
  startIndex: number,
  endLimit: number,
  match: RegExpExecArray,
): { readonly block: ParsedObsidianBlock; readonly nextIndex: number } {
  const calloutType = (match[1] ?? "").toLowerCase();
  const folded = match[2] === "-";
  const rawTitle = (match[3] ?? "").trim();

  let cursor = startIndex + 1;
  while (cursor < endLimit && (lines[cursor] ?? "").startsWith(">")) {
    cursor += 1;
  }
  const calloutEnd = cursor;

  let blockEnd = calloutEnd;
  let lookahead = calloutEnd;
  while (lookahead < endLimit && (lines[lookahead] ?? "").trim() === "") {
    lookahead += 1;
  }
  if (lookahead < endLimit && blockIdLinePattern.test(lines[lookahead] ?? "")) {
    blockEnd = lookahead + 1;
  }

  const nativeBytes = lines.slice(startIndex, blockEnd).join("\n");
  const { headingText, titleNote } = unwrapCalloutTitle(calloutType, rawTitle);
  const bodyLines = lines
    .slice(startIndex + 1, calloutEnd)
    .map(stripQuotePrefix);
  const trimmedBody =
    bodyLines.length > 0 && bodyLines[0] === ""
      ? bodyLines.slice(1)
      : bodyLines;
  const plain = normalizePlainBlock(
    [`### ${headingText}`, ...trimmedBody].join("\n"),
  );
  return {
    block: {
      key: blockKeyFromPlainBlock(plain),
      plain,
      appearance: {
        kind: "callout",
        callout: calloutType,
        titleNote,
        folded,
        hasClosingLine: false,
      },
      nativeBytes,
      line: startIndex + 1,
      startLine: startIndex,
      endLine: blockEnd,
    },
    nextIndex: blockEnd,
  };
}

function parsePlainBlockAt(
  lines: readonly string[],
  startIndex: number,
  endLimit: number,
): { readonly block: ParsedObsidianBlock; readonly nextIndex: number } {
  let cursor = startIndex + 1;
  let fence: string | null = null;
  while (cursor < endLimit) {
    const candidate = lines[cursor] ?? "";
    const updatedFence = nextFence(fence, candidate);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (
      !inFence &&
      (thirdLevelHeadingPattern.test(candidate) ||
        calloutStartPattern.test(candidate))
    ) {
      break;
    }
    cursor += 1;
  }
  let end = cursor;
  while (end > startIndex + 1 && (lines[end - 1] ?? "").trim() === "") {
    end -= 1;
  }
  const nativeBytes = lines.slice(startIndex, end).join("\n");
  const plain = normalizePlainBlock(nativeBytes);
  return {
    block: {
      key: blockKeyFromPlainBlock(plain),
      plain,
      appearance: { kind: "plain" },
      nativeBytes,
      line: startIndex + 1,
      startLine: startIndex,
      endLine: end,
    },
    nextIndex: cursor,
  };
}

export function parseObsidianSectionBlocks(
  lines: readonly string[],
  startLine: number,
  endLine: number,
): readonly ParsedObsidianBlock[] {
  const blocks: ParsedObsidianBlock[] = [];
  let index = startLine;
  let fence: string | null = null;

  while (index < endLine) {
    const line = lines[index] ?? "";
    const updatedFence = nextFence(fence, line);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (inFence || line.trim() === "") {
      index += 1;
      continue;
    }
    const calloutMatch = calloutStartPattern.exec(line);
    if (calloutMatch !== null) {
      const parsed = parseCalloutAt(lines, index, endLine, calloutMatch);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }
    if (thirdLevelHeadingPattern.test(line)) {
      const parsed = parsePlainBlockAt(lines, index, endLine);
      blocks.push(parsed.block);
      index = parsed.nextIndex;
      continue;
    }
    index += 1;
  }
  return blocks;
}
