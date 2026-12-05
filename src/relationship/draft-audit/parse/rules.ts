import {
  blockKeyFromPlainBlock,
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../../note-surface/rules.ts";
import type { BlockKey, PlainBlock } from "../../../note-surface/rules.ts";
import { bodyStartLineAfterHeader, nextFence } from "../../../shared/rules.ts";
import {
  isNonSummaryLine,
  relationshipSectionWords,
} from "../../section/body/rules.ts";
import {
  isChapterHeading,
  parseChapterTitle,
} from "../../section/title/rules.ts";
import type { ChapterTitle } from "../../section/title/rules.ts";

const sectionHeadingPattern = /^##[ \t]+(.+?)[ \t]*$/;
const provenanceLinePattern = /^[ \t]*provenance:(.*)$/i;
const headingBreakPattern = /^#{1,2}[ \t]+/;

export type ParsedDraftBlock = {
  readonly key: BlockKey;
  readonly heading: string;
  readonly headingLine: number;
  readonly plain: PlainBlock;
  readonly isChapter: boolean;
  readonly chapterTitle: ChapterTitle | null;
  readonly summaryLineRaw: string | null;
  readonly summaryLineNumber: number | null;
  readonly claimLines: readonly number[];
  readonly itemLines: readonly number[];
  readonly provenanceRaw: string | null;
  readonly provenanceLine: number | null;
};

type ParsedDraftSection =
  | { readonly kind: "missing-section" }
  | {
      readonly kind: "ok";
      readonly sectionHeadingLine: number;
      readonly blocks: readonly ParsedDraftBlock[];
    };

type IndexedLine = {
  readonly text: string;
  readonly line: number;
};

function normalizeLineEndings(text: string): string {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function skipBlankLines(lines: readonly IndexedLine[], start: number): number {
  let cursor = start;
  while (cursor < lines.length && (lines[cursor]?.text ?? "").trim() === "") {
    cursor += 1;
  }
  return cursor;
}

function stripTrailingBlanks(
  lines: readonly IndexedLine[],
): readonly IndexedLine[] {
  let end = lines.length;
  while (end > 0 && (lines[end - 1]?.text ?? "").trim() === "") {
    end -= 1;
  }
  return lines.slice(0, end);
}

function extractTrailingProvenance(bodyLines: readonly IndexedLine[]): {
  readonly bodyLines: readonly IndexedLine[];
  readonly provenanceRaw: string | null;
  readonly provenanceLine: number | null;
} {
  const trimmed = stripTrailingBlanks(bodyLines);
  const last = trimmed.at(-1);
  const matched =
    last === undefined ? null : provenanceLinePattern.exec(last.text);
  if (last === undefined || matched === null) {
    return { bodyLines: trimmed, provenanceRaw: null, provenanceLine: null };
  }
  const afterColon = matched[1] ?? "";
  const provenanceRaw = afterColon.startsWith(" ")
    ? afterColon.slice(1)
    : afterColon;
  return {
    bodyLines: stripTrailingBlanks(trimmed.slice(0, -1)),
    provenanceRaw,
    provenanceLine: last.line,
  };
}

function scanClaimAndItemLines(
  bodyLines: readonly IndexedLine[],
  start: number,
): {
  readonly claimLines: readonly number[];
  readonly itemLines: readonly number[];
} {
  const claimLines: number[] = [];
  const itemLines: number[] = [];
  let fence: string | null = null;
  for (let index = start; index < bodyLines.length; index += 1) {
    const entry = bodyLines[index];
    if (entry === undefined) continue;
    const updatedFence = nextFence(fence, entry.text);
    if (fence === null && updatedFence !== null) {
      fence = updatedFence;
      itemLines.push(entry.line);
      continue;
    }
    if (fence !== null) {
      fence = updatedFence;
      continue;
    }
    if (entry.text.trim() === "") continue;
    itemLines.push(entry.line);
    if (entry.text.startsWith("- ")) {
      claimLines.push(entry.line);
    }
  }
  return { claimLines, itemLines };
}

function collectBlockLineNumbers(
  bodyLines: readonly IndexedLine[],
  isChapter: boolean,
): {
  readonly summaryLineRaw: string | null;
  readonly summaryLineNumber: number | null;
  readonly claimLines: readonly number[];
  readonly itemLines: readonly number[];
} {
  const cursor = skipBlankLines(bodyLines, 0);
  const firstEntry = bodyLines[cursor];
  const hasSummary =
    isChapter && firstEntry !== undefined && !isNonSummaryLine(firstEntry.text);
  const scanned = scanClaimAndItemLines(
    bodyLines,
    hasSummary ? cursor + 1 : cursor,
  );
  return {
    summaryLineRaw: hasSummary ? firstEntry.text : null,
    summaryLineNumber: hasSummary ? firstEntry.line : null,
    ...scanned,
  };
}

function buildDraftBlock(
  headingEntry: IndexedLine,
  headingText: string,
  rawBody: readonly IndexedLine[],
): ParsedDraftBlock {
  const { bodyLines, provenanceRaw, provenanceLine } =
    extractTrailingProvenance(rawBody);
  const plain = normalizePlainBlock(
    [headingEntry.text, ...bodyLines.map((entry) => entry.text)].join("\n"),
  );
  const isChapter =
    headingText !== relationshipSectionWords.briefHeading &&
    isChapterHeading(headingText);
  const chapterTitle = isChapter ? parseChapterTitle(headingText) : null;
  const lines = collectBlockLineNumbers(bodyLines, isChapter);
  return {
    key: blockKeyFromPlainBlock(plain),
    heading: headingText,
    headingLine: headingEntry.line,
    plain,
    isChapter,
    chapterTitle,
    ...lines,
    provenanceRaw,
    provenanceLine,
  };
}

function scanDraftBlocks(
  allLines: readonly IndexedLine[],
  startIndex: number,
): readonly ParsedDraftBlock[] {
  const blocks: ParsedDraftBlock[] = [];
  let currentHeading: {
    readonly entry: IndexedLine;
    readonly text: string;
  } | null = null;
  let currentBody: IndexedLine[] = [];
  let fence: string | null = null;

  const flush = (): void => {
    if (currentHeading === null) return;
    blocks.push(
      buildDraftBlock(currentHeading.entry, currentHeading.text, currentBody),
    );
    currentHeading = null;
    currentBody = [];
  };

  for (let index = startIndex; index < allLines.length; index += 1) {
    const entry = allLines[index];
    if (entry === undefined) continue;
    const updatedFence = nextFence(fence, entry.text);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (!inFence) {
      const thirdLevel = thirdLevelHeadingPattern.exec(entry.text);
      if (thirdLevel !== null && thirdLevel[1] !== undefined) {
        flush();
        currentHeading = { entry, text: thirdLevel[1].trim() };
        continue;
      }
      if (headingBreakPattern.test(entry.text)) {
        flush();
        break;
      }
    }
    if (currentHeading !== null) {
      currentBody.push(entry);
    }
  }
  flush();
  return blocks;
}

export function parseDraftSection(
  draftText: string,
  sectionHeading: string,
): ParsedDraftSection {
  const normalized = normalizeLineEndings(draftText);
  const allLines: IndexedLine[] = normalized
    .split("\n")
    .map((text, index) => ({ text, line: index + 1 }));
  const cursor = skipBlankLines(allLines, bodyStartLineAfterHeader(normalized));
  const headingEntry = allLines[cursor];
  const sectionMatch =
    headingEntry === undefined
      ? null
      : sectionHeadingPattern.exec(headingEntry.text);
  if (
    headingEntry === undefined ||
    sectionMatch === null ||
    (sectionMatch[1] ?? "").trim().toLowerCase() !==
      sectionHeading.toLowerCase()
  ) {
    return { kind: "missing-section" };
  }
  return {
    kind: "ok",
    sectionHeadingLine: headingEntry.line,
    blocks: scanDraftBlocks(allLines, cursor + 1),
  };
}
