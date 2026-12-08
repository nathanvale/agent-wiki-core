import type { PlainBlock } from "../../../note-surface/rules.ts";
import { sectionContentLines } from "../../../shared/rules.ts";
import {
  parsePlansBlock,
  plansHeading,
} from "../../fact-tables/plans/rules.ts";
import {
  parseStandingFactsBlock,
  standingFactsHeading,
} from "../../fact-tables/rules.ts";
import {
  parseSupersededFactsBlock,
  supersededFactsHeading,
} from "../../fact-tables/superseded/rules.ts";
import { scanBodyItems } from "../../section/body/rules.ts";
import type { WeeklyLogRow } from "../../weekly-log/rules.ts";
import {
  type ParsedDraftBlock,
  type ValidParsedDraftHeader,
  draftSummaryFromHeader,
} from "../parse/rules.ts";
import {
  type DraftDateEntry,
  type HeldIsoDate,
  calendarWordSet,
  dateEntryInHeldText,
  extractDates,
  firstPersonWords,
  isInsideSpan,
  isoDayPattern,
} from "./dates/rules.ts";

type FactRetentionFinding = {
  readonly check: "draft-audit";
  readonly kind: "fact-not-retained";
  readonly line: number;
  readonly detail: string;
};

type RetainedFactKind = "date" | "number" | "name";

type ExtractedMention =
  | DraftDateEntry
  | {
      readonly kind: "number";
      readonly raw: string;
      readonly start: number;
      readonly end: number;
    }
  | {
      readonly kind: "name";
      readonly raw: string;
      readonly normalized: string;
      readonly start: number;
      readonly end: number;
    };

type BackingCorpus = {
  readonly texts: readonly string[];
  readonly isoDates: readonly HeldIsoDate[];
};

const numberPattern = /\b\d+(?:[.,]\d+)?\b/g;
const capitalisedWordPattern = /(?<![\p{L}\p{N}])(\p{Lu}[\p{L}'’-]*)/gu;
const ownerConfirmedSuffixPattern =
  /(?:[;.]\s*|\s+)Owner confirmed \d{4}-\d{2}-\d{2}\.?\s*$/u;
const chapterBlockLinkPattern = /\[[^\]]+\]\(#\^[cv]-[\d-]+\)/g;
const sentenceStartBeforePattern = /[.?!:]\s+$/;
const hasWordCharPattern = /[\p{L}\p{N}]/u;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripPossessive(word: string): string {
  if (word.endsWith("'s") || word.endsWith("’s")) {
    return word.slice(0, -2);
  }
  return word;
}

function nameTokenToCheck(
  cleaned: string,
  raw: string,
  start: number,
  ordinaryLowerSet: ReadonlySet<string>,
): string | null {
  const prefix = cleaned.slice(0, start);
  if (!hasWordCharPattern.test(prefix)) return null;
  if (sentenceStartBeforePattern.test(prefix)) return null;
  if (firstPersonWords.has(raw)) return null;
  const normalized = stripPossessive(raw);
  if (normalized.length === 0) return null;
  const lower = normalized.toLowerCase();
  if (calendarWordSet.has(lower) || ordinaryLowerSet.has(lower)) {
    return null;
  }
  return normalized;
}

function extractMentionsFromText(
  rawText: string,
  ordinaryLowerSet: ReadonlySet<string>,
): readonly ExtractedMention[] {
  const cleaned = rawText
    .replace(ownerConfirmedSuffixPattern, "")
    .replace(chapterBlockLinkPattern, "");
  const dates = extractDates(cleaned);
  const mentions: ExtractedMention[] = [...dates];

  for (const matched of cleaned.matchAll(numberPattern)) {
    const raw = matched[0];
    const start = matched.index;
    const end = start + raw.length;
    if (!isInsideSpan(start, end, dates)) {
      mentions.push({ kind: "number", raw, start, end });
    }
  }

  for (const matched of cleaned.matchAll(capitalisedWordPattern)) {
    const raw = matched[1] ?? "";
    const start = matched.index;
    const end = start + raw.length;
    if (raw.length === 0 || isInsideSpan(start, end, dates)) continue;
    const normalized = nameTokenToCheck(cleaned, raw, start, ordinaryLowerSet);
    if (normalized !== null) {
      mentions.push({ kind: "name", raw, normalized, start, end });
    }
  }

  return mentions.toSorted((left, right) => left.start - right.start);
}

function collectDraftTableTexts(
  draftBlocks: readonly ParsedDraftBlock[],
): readonly string[] {
  const texts: string[] = [];
  for (const block of draftBlocks) {
    if (block.heading === standingFactsHeading) {
      const parsed = parseStandingFactsBlock({ bodyLines: block.bodyLines });
      for (const row of parsed.rows) {
        texts.push(...row.rawEntries);
      }
    } else if (block.heading === plansHeading) {
      const parsed = parsePlansBlock({ bodyLines: block.bodyLines });
      for (const row of parsed.rows) {
        texts.push(...row.rawEntries);
      }
    } else if (block.heading === supersededFactsHeading) {
      const parsed = parseSupersededFactsBlock({ bodyLines: block.bodyLines });
      for (const row of parsed.rows) {
        texts.push(...row.rawEntries);
      }
    }
  }
  return texts;
}

function collectLogRowTexts(
  recordLogRows: readonly WeeklyLogRow[],
): readonly string[] {
  const texts: string[] = [];
  for (const row of recordLogRows) {
    texts.push(row.what, row.date);
    if (row.eventDate.kind === "single") {
      texts.push(row.eventDate.point.raw);
    } else if (row.eventDate.kind === "span") {
      texts.push(row.eventDate.from.raw, row.eventDate.through.raw);
    }
  }
  return texts;
}

function buildBackingCorpus(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly recordLogRows: readonly WeeklyLogRow[];
}): BackingCorpus {
  const texts = [
    ...collectDraftTableTexts(input.draftBlocks),
    ...collectLogRowTexts(input.recordLogRows),
  ];
  const isoDates: HeldIsoDate[] = [];
  for (const text of texts) {
    for (const matched of text.matchAll(isoDayPattern)) {
      isoDates.push({
        raw: matched[0],
        year: Number.parseInt(matched[1] ?? "", 10),
        month: Number.parseInt(matched[2] ?? "", 10),
        day: Number.parseInt(matched[3] ?? "", 10),
      });
    }
  }
  return { texts, isoDates };
}

function mentionMatchesCorpus(
  mention: ExtractedMention,
  corpus: BackingCorpus,
): boolean {
  if (mention.kind === "date") {
    return dateEntryInHeldText(mention, corpus.texts, corpus.isoDates);
  }
  if (mention.kind === "number") {
    const pattern = new RegExp(`(?<!\\d)${escapeRegex(mention.raw)}(?!\\d)`);
    return corpus.texts.some((text) => pattern.test(text));
  }
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegex(mention.normalized)}(?![\\p{L}\\p{N}])`,
    "iu",
  );
  return corpus.texts.some((text) => pattern.test(text));
}

function removedBriefTexts(
  noteBriefPlain: PlainBlock | null,
  draftBrief: ParsedDraftBlock | null,
): readonly string[] {
  if (noteBriefPlain === null) return [];
  const draftCounts = new Map<string, number>();
  for (const briefLine of draftBrief?.briefLines ?? []) {
    draftCounts.set(briefLine.raw, (draftCounts.get(briefLine.raw) ?? 0) + 1);
  }
  const rawLines = sectionContentLines(noteBriefPlain).slice(1);
  const scanned = scanBodyItems(rawLines, "brief");
  const removed: string[] = [];
  for (const item of scanned.items) {
    if (item.kind !== "brief-line") continue;
    const remaining = draftCounts.get(item.raw) ?? 0;
    if (remaining > 0) {
      draftCounts.set(item.raw, remaining - 1);
      continue;
    }
    removed.push(item.text);
  }
  return removed;
}

function retentionFindingDetail(
  kind: RetainedFactKind,
  line: number,
  displayText: string,
): string {
  return `Draft line ${String(line)} mentions ${kind} "${displayText}" with no backing row in a fact table or the weekly log. Repair: record the fact in Standing facts, Plans, Superseded facts, or the weekly log, or add an ordinary noun to relationship.ordinaryWords.`;
}

function collectRetentionTargets(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly header: ValidParsedDraftHeader;
  readonly noteBriefPlain: PlainBlock | null;
  readonly draftBrief: ParsedDraftBlock | null;
  readonly sectionHeadingLine: number;
}): readonly { readonly line: number; readonly text: string }[] {
  const targets: { readonly line: number; readonly text: string }[] = [];
  if (input.singleNewChapter !== null) {
    for (const claim of input.singleNewChapter.claims) {
      targets.push({ line: claim.line, text: claim.text });
    }
  }
  const draftSummary = draftSummaryFromHeader(input.header);
  if (draftSummary !== null) {
    const summaryLine =
      (input.header.kind === "fields" ? input.header.summaryLine : null) ??
      input.sectionHeadingLine;
    targets.push({ line: summaryLine, text: draftSummary });
  }
  const removedBriefLine =
    input.draftBrief?.headingLine ?? input.sectionHeadingLine;
  for (const text of removedBriefTexts(
    input.noteBriefPlain,
    input.draftBrief,
  )) {
    targets.push({ line: removedBriefLine, text });
  }
  return targets;
}

type FactRetentionMissing = {
  readonly kind: RetainedFactKind;
  readonly displayText: string;
};

function findMissingFactsInTargets(input: {
  readonly targets: readonly { readonly line: number; readonly text: string }[];
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly recordLogRows: readonly WeeklyLogRow[];
  readonly ordinaryWords: readonly string[];
}): readonly {
  readonly line: number;
  readonly kind: RetainedFactKind;
  readonly displayText: string;
}[] {
  const ordinaryLowerSet = new Set(
    input.ordinaryWords.map((word) => word.trim().toLowerCase()),
  );
  const corpus = buildBackingCorpus({
    draftBlocks: input.draftBlocks,
    recordLogRows: input.recordLogRows,
  });
  const missing: {
    readonly line: number;
    readonly kind: RetainedFactKind;
    readonly displayText: string;
  }[] = [];
  for (const target of input.targets) {
    for (const mention of extractMentionsFromText(
      target.text,
      ordinaryLowerSet,
    )) {
      if (mentionMatchesCorpus(mention, corpus)) continue;
      missing.push({
        line: target.line,
        kind: mention.kind,
        displayText: mention.kind === "name" ? mention.normalized : mention.raw,
      });
    }
  }
  return missing;
}

export function missingFactRetentionForTexts(input: {
  readonly texts: readonly string[];
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly recordLogRows: readonly WeeklyLogRow[];
  readonly ordinaryWords: readonly string[];
}): readonly FactRetentionMissing[] {
  return findMissingFactsInTargets({
    targets: input.texts.map((text, index) => ({ line: index + 1, text })),
    draftBlocks: input.draftBlocks,
    recordLogRows: input.recordLogRows,
    ordinaryWords: input.ordinaryWords,
  }).map(({ kind, displayText }) => ({ kind, displayText }));
}

export function factRetentionAuditFindings(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly header: ValidParsedDraftHeader;
  readonly noteBriefPlain: PlainBlock | null;
  readonly draftBrief: ParsedDraftBlock | null;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly recordLogRows: readonly WeeklyLogRow[];
  readonly ordinaryWords: readonly string[];
  readonly sectionHeadingLine: number;
}): readonly FactRetentionFinding[] {
  return findMissingFactsInTargets({
    targets: collectRetentionTargets(input),
    draftBlocks: input.draftBlocks,
    recordLogRows: input.recordLogRows,
    ordinaryWords: input.ordinaryWords,
  }).map((missing) => ({
    check: "draft-audit",
    kind: "fact-not-retained",
    line: missing.line,
    detail: retentionFindingDetail(
      missing.kind,
      missing.line,
      missing.displayText,
    ),
  }));
}
