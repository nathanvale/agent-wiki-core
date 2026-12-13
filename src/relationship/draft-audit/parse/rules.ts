import {
  blockKeyFromPlainBlock,
  leadingSectionPlainBlock,
  normalizePlainBlock,
  parseSectionMarkdownBlocks,
} from "../../../note-surface/rules.ts";
import type {
  BlockEntry,
  BlockKey,
  PlainBlock,
} from "../../../note-surface/rules.ts";
import { bodyStartLineAfterHeader, nextFence } from "../../../shared/rules.ts";
import type {
  BlockBodyItem,
  SectionBodyLine,
} from "../../section/body/rules.ts";
import type { ParsedRevisionReason } from "../../section/revision/rules.ts";
import { chapterClaimsOf, parseBlockLines } from "../../section/rules.ts";
import type { ChapterClaimItem } from "../../section/rules.ts";
import type { ParsedSummaryLine } from "../../section/summary-line/rules.ts";
import type { ChapterTitle } from "../../section/title/rules.ts";
import { readSummaryHeaderSpan } from "./header-span/rules.ts";

const sectionHeadingPattern = /^##[ \t]+(.+?)[ \t]*$/;
const provenanceLinePattern = /^[ \t]*provenance:(.*)$/i;
const headingBreakPattern = /^#{1,2}[ \t]+/;

export type DraftHeaderParseOutcome =
  | { readonly kind: "none" }
  | {
      readonly kind: "ok";
      readonly block: string;
      readonly properties: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "invalid"; readonly detail: string };

type ParsedDraftHeader =
  | { readonly kind: "none" }
  | { readonly kind: "invalid"; readonly detail: string }
  | {
      readonly kind: "fields";
      readonly properties: Readonly<Record<string, unknown>>;
      readonly summaryLine: number | null;
      readonly summarySpansMultipleLines: boolean;
    };

export type ValidParsedDraftHeader = Exclude<
  ParsedDraftHeader,
  { readonly kind: "invalid" }
>;

type BriefLineItem = Extract<BlockBodyItem, { readonly kind: "brief-line" }>;

export type ParsedDraftBlock = {
  readonly key: BlockKey;
  readonly heading: string;
  readonly headingLine: number;
  readonly bodyLines: readonly SectionBodyLine[];
  readonly plain: PlainBlock;
  readonly isChapter: boolean;
  readonly chapterTitle: ChapterTitle | null;
  readonly summaryLineRaw: string | null;
  readonly summaryLineNumber: number | null;
  readonly summaryLine: ParsedSummaryLine | null;
  readonly revisionReason: ParsedRevisionReason;
  readonly claims: readonly ChapterClaimItem[];
  readonly claimLines: readonly number[];
  readonly briefLines: readonly BriefLineItem[];
  readonly itemLines: readonly number[];
  readonly provenanceRaw: string | null;
  readonly provenanceLine: number | null;
};

export type ParsedDraftUnmarkedBlock = {
  readonly plain: PlainBlock;
  readonly line: number;
};

type ParsedDraftSection =
  | { readonly kind: "invalid-header"; readonly detail: string }
  | {
      readonly kind: "missing-section";
      readonly header: ValidParsedDraftHeader;
    }
  | {
      readonly kind: "ok";
      readonly header: ValidParsedDraftHeader;
      readonly sectionHeadingLine: number;
      readonly blocks: readonly ParsedDraftBlock[];
      readonly unmarkedBlocks: readonly ParsedDraftUnmarkedBlock[];
    };

export function draftSummaryFromHeader(
  header: ValidParsedDraftHeader,
): string | null {
  if (header.kind !== "fields") return null;
  const raw = Object.hasOwn(header.properties, "summary")
    ? header.properties["summary"]
    : undefined;
  return typeof raw === "string" && raw.trim().length > 0 ? raw : null;
}

function normalizeLineEndings(text: string): string {
  return text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function skipBlankLines(
  lines: readonly SectionBodyLine[],
  start: number,
): number {
  let cursor = start;
  while (cursor < lines.length && (lines[cursor]?.text ?? "").trim() === "") {
    cursor += 1;
  }
  return cursor;
}

function stripTrailingBlanks(
  lines: readonly SectionBodyLine[],
): readonly SectionBodyLine[] {
  let end = lines.length;
  while (end > 0 && (lines[end - 1]?.text ?? "").trim() === "") {
    end -= 1;
  }
  return lines.slice(0, end);
}

function extractTrailingProvenance(bodyLines: readonly SectionBodyLine[]): {
  readonly bodyLines: readonly SectionBodyLine[];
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

function extractSectionBody(
  allLines: readonly SectionBodyLine[],
  startIndex: number,
): string {
  const collected: string[] = [];
  let fence: string | null = null;
  for (let index = startIndex; index < allLines.length; index += 1) {
    const entry = allLines[index];
    if (entry === undefined) continue;
    const updatedFence = nextFence(fence, entry.text);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (!inFence && headingBreakPattern.test(entry.text)) {
      break;
    }
    collected.push(entry.text);
  }
  return collected.join("\n");
}

function parsedBlockFields(parsed: ReturnType<typeof parseBlockLines>): {
  readonly isChapter: boolean;
  readonly chapterTitle: ChapterTitle | null;
  readonly summaryLineRaw: string | null;
  readonly summaryLineNumber: number | null;
  readonly summaryLine: ParsedSummaryLine | null;
  readonly revisionReason: ParsedRevisionReason;
  readonly claims: readonly ChapterClaimItem[];
  readonly briefLines: readonly BriefLineItem[];
} {
  if (parsed?.kind === "chapter") {
    return {
      isChapter: true,
      chapterTitle: parsed.title,
      summaryLineRaw: parsed.summaryLineRaw,
      summaryLineNumber: parsed.summaryLineNumber,
      summaryLine: parsed.summaryLine,
      revisionReason: parsed.revisionReason,
      claims: chapterClaimsOf(parsed),
      briefLines: [],
    };
  }
  if (parsed?.kind === "volume") {
    return {
      isChapter: false,
      chapterTitle: null,
      summaryLineRaw: parsed.summaryLineRaw,
      summaryLineNumber: parsed.summaryLineNumber,
      summaryLine: null,
      revisionReason: { kind: "absent" },
      claims: parsed.claims,
      briefLines: [],
    };
  }
  const briefLines =
    parsed?.kind === "brief"
      ? parsed.items.flatMap((item) =>
          item.kind === "brief-line" ? [item] : [],
        )
      : [];
  return {
    isChapter: false,
    chapterTitle: null,
    summaryLineRaw: null,
    summaryLineNumber: null,
    summaryLine: null,
    revisionReason: { kind: "absent" },
    claims: [],
    briefLines,
  };
}

function buildDraftBlock(
  shiftedLines: readonly SectionBodyLine[],
  fallbackKey: BlockKey,
  fallbackLine: number,
  briefHeading?: string,
): ParsedDraftBlock {
  const headingEntry: SectionBodyLine = shiftedLines[0] ?? {
    text: `### ${fallbackKey}`,
    line: fallbackLine,
  };
  const { bodyLines, provenanceRaw, provenanceLine } =
    extractTrailingProvenance(shiftedLines.slice(1));
  const syntheticEntry: BlockEntry | null =
    provenanceRaw === null
      ? null
      : {
          seal: "",
          fields: provenanceRaw,
          writtenAt: "",
          route: "chapter plan",
          version: 1,
        };
  const parsed = parseBlockLines(
    [headingEntry, ...bodyLines],
    syntheticEntry,
    false,
    briefHeading === undefined ? {} : { briefHeading },
  );
  const heading =
    parsed !== null && parsed.kind !== "loose" ? parsed.heading : fallbackKey;
  const plain = normalizePlainBlock(
    [`### ${heading}`, ...bodyLines.map((entry) => entry.text)].join("\n"),
  );
  const fields = parsedBlockFields(parsed);
  return {
    key: blockKeyFromPlainBlock(plain),
    heading,
    headingLine: headingEntry.line,
    bodyLines,
    plain,
    ...fields,
    claimLines: fields.claims.map((claim) => claim.line),
    itemLines: parsed === null ? [] : parsed.items.map((item) => item.line),
    provenanceRaw,
    provenanceLine,
  };
}

export function parseDraftSection(
  draftText: string,
  sectionHeading: string,
  parseHeader: (text: string) => DraftHeaderParseOutcome,
  options: { readonly briefHeading?: string } = {},
): ParsedDraftSection {
  const normalized = normalizeLineEndings(draftText);
  const headerOutcome = parseHeader(normalized);
  if (headerOutcome.kind === "invalid") {
    return { kind: "invalid-header", detail: headerOutcome.detail };
  }
  const summaryInfo =
    headerOutcome.kind === "ok"
      ? readSummaryHeaderSpan(headerOutcome.block)
      : { summaryLine: null, summarySpansMultipleLines: false };
  const header: ValidParsedDraftHeader =
    headerOutcome.kind === "none"
      ? { kind: "none" }
      : {
          kind: "fields",
          properties: headerOutcome.properties,
          summaryLine: summaryInfo.summaryLine,
          summarySpansMultipleLines: summaryInfo.summarySpansMultipleLines,
        };
  const allLines: SectionBodyLine[] = normalized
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
    return { kind: "missing-section", header };
  }
  const sectionHeadingLine = headingEntry.line;
  const sectionBody = extractSectionBody(allLines, cursor + 1);
  const leading = leadingSectionPlainBlock(sectionBody);
  const unmarkedBlocks: readonly ParsedDraftUnmarkedBlock[] =
    leading === null
      ? []
      : [{ plain: leading.plain, line: sectionHeadingLine + leading.line }];
  const blocks = parseSectionMarkdownBlocks(sectionBody).map((block) =>
    buildDraftBlock(
      block.lines.map((entry) => ({
        text: entry.text,
        line: sectionHeadingLine + entry.line,
      })),
      block.key,
      sectionHeadingLine + block.line,
      options.briefHeading,
    ),
  );
  return {
    kind: "ok",
    header,
    sectionHeadingLine,
    blocks,
    unmarkedBlocks,
  };
}
