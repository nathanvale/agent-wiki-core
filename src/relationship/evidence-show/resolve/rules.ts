import type { OriginalAccess } from "../../../ingestion/locator/rules.ts";
import type { PrivacyLevel } from "../../../note-surface/rules.ts";
import type { ContactSourceName } from "../../../shared/generated-blocks/rules.ts";
import { type LocalDay, localDayOf } from "../../../shared/local-day/rules.ts";
import { sectionContentLines } from "../../../shared/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import {
  type LinkGuardAnswer,
  type LinkReference,
  unavailablePlaceholder,
} from "../../link-guard/rules.ts";
import type { WithheldRowSummary } from "../../privacy/rules.ts";
import type { EvidenceEntry } from "../../section/claim-evidence/rules.ts";
import {
  type ParsedChapterBlock,
  type ParsedRelationshipSection,
  parseBlockLines,
} from "../../section/rules.ts";
import { chapterKeyOf } from "../../section/title/rules.ts";
import type {
  LogKind,
  LogRowId,
  WeeklyLogRow,
} from "../../weekly-log/rules.ts";

export type EvidenceStoredBlock = {
  readonly blockKey: string;
  readonly version: number;
  readonly seal: string;
  readonly fields: string;
  readonly writtenAt: string;
  readonly route: string;
  readonly state: string;
  readonly plainText: string | null;
};

type EvidenceRecordItem = {
  readonly record: string;
  readonly locator: string;
  readonly arrival: number;
  readonly source: string;
  readonly occurredMilliseconds: number;
  readonly channel: string | null;
  readonly kind: string;
  readonly text: string | null;
};

const shownToOwnerNote =
  "The owner's own tools may show the cited text; the wiki core does not read or print it.";

export type ResolvedEvidenceEntry =
  | {
      readonly kind: "locator";
      readonly raw: string;
      readonly locator: string;
      readonly localDay: LocalDay;
      readonly source: string;
      readonly channel: string | null;
      readonly itemKind: string;
      readonly original: OriginalAccess;
      readonly text?: string;
    }
  | {
      readonly kind: "chapter";
      readonly raw: string;
      readonly chapterKey: string;
      readonly title: string;
      readonly summaryLine: string;
    }
  | {
      readonly kind: "log";
      readonly raw: string;
      readonly withheld: false;
      readonly row: {
        readonly id: LogRowId;
        readonly date: LocalDay;
        readonly kind: LogKind["name"];
        readonly level: PrivacyLevel;
        readonly what: string;
        readonly evidence: readonly string[];
        readonly refs: readonly LogRowId[];
      };
    }
  | {
      readonly kind: "log-withheld";
      readonly raw: string;
      readonly withheld: true;
      readonly row: WithheldRowSummary;
    }
  | {
      readonly kind: "link";
      readonly raw: string;
      readonly reference: LinkReference;
      readonly releasedForm: Exclude<LinkGuardAnswer, "unavailable">;
      readonly note?: string;
    }
  | {
      readonly kind: "contact";
      readonly raw: string;
      readonly source: ContactSourceName;
    }
  | {
      readonly kind: "link-unavailable";
      readonly raw: string;
      readonly reference: LinkReference;
      readonly display: typeof unavailablePlaceholder;
    }
  | {
      readonly kind: "ambiguous";
      readonly entryKind: "chapter";
      readonly raw: string;
    }
  | {
      readonly kind: "not-held";
      readonly entryKind: "locator";
      readonly raw: string;
      readonly original: "none";
    }
  | {
      readonly kind: "not-held";
      readonly entryKind: "chapter" | "log" | "unknown";
      readonly raw: string;
    };

export type ResolvedClaim = {
  readonly position: number;
  readonly line: string;
  readonly entries: readonly ResolvedEvidenceEntry[];
};

type ChapterSummaryTarget = {
  readonly chapterKey: string;
  readonly title: string;
  readonly summaryLine: string;
};

type ChapterSummaryResolution =
  | { readonly kind: "unique"; readonly target: ChapterSummaryTarget }
  | { readonly kind: "ambiguous" };

export type EvidenceResolutionContext = {
  readonly recordId: string;
  readonly draftLevel: PrivacyLevel;
  readonly timeZone: string;
  readonly reflectionSource: string;
  readonly sourcesWithLocatorScheme: ReadonlySet<string>;
  readonly itemsByLocator: ReadonlyMap<string, EvidenceRecordItem>;
  readonly chaptersByKey: ReadonlyMap<string, ChapterSummaryResolution>;
  readonly visibleLogById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly withheldLogById: ReadonlyMap<LogRowId, WithheldRowSummary>;
  readonly linkAnswers: ReadonlyMap<LinkReference, LinkGuardAnswer>;
};

export function latestStoredBlockOrder(
  left: EvidenceStoredBlock,
  right: EvidenceStoredBlock,
): number {
  return (
    right.version - left.version ||
    textOrder(right.writtenAt, left.writtenAt) ||
    textOrder(left.blockKey, right.blockKey)
  );
}

export function indexEligibleRecordItems(
  eligibleItems: readonly EvidenceRecordItem[],
  recordId: string,
): ReadonlyMap<string, EvidenceRecordItem> {
  const byLocator = new Map<string, EvidenceRecordItem>();
  for (const item of eligibleItems) {
    if (item.record !== recordId) continue;
    const existing = byLocator.get(item.locator);
    if (existing === undefined || item.arrival > existing.arrival) {
      byLocator.set(item.locator, item);
    }
  }
  return byLocator;
}

function recordChapterSummary(
  byKey: Map<string, ChapterSummaryResolution>,
  target: ChapterSummaryTarget,
): void {
  if (byKey.has(target.chapterKey)) {
    byKey.set(target.chapterKey, { kind: "ambiguous" });
    return;
  }
  byKey.set(target.chapterKey, { kind: "unique", target });
}

function collectFoldedChapterSummaries(
  storedEntries: readonly EvidenceStoredBlock[],
  byKey: Map<string, ChapterSummaryResolution>,
): void {
  const seenBlockKeys = new Set<string>();
  for (const entry of storedEntries.toSorted(latestStoredBlockOrder)) {
    if (seenBlockKeys.has(entry.blockKey)) continue;
    seenBlockKeys.add(entry.blockKey);
    if (entry.state !== "left-note" || entry.plainText === null) continue;
    const key = chapterKeyOf(entry.blockKey);
    if (key === null) continue;
    const parsed = parseBlockLines(
      sectionContentLines(entry.plainText),
      null,
      false,
    );
    if (parsed !== null && parsed.kind === "chapter") {
      recordChapterSummary(byKey, {
        chapterKey: key,
        title: parsed.heading,
        summaryLine: parsed.summaryLineRaw ?? "",
      });
    }
  }
}

export function indexChapterSummaries(input: {
  readonly parsedSection: ParsedRelationshipSection;
  readonly storedEntries: readonly EvidenceStoredBlock[];
}): ReadonlyMap<string, ChapterSummaryResolution> {
  const byKey = new Map<string, ChapterSummaryResolution>();
  for (const block of input.parsedSection.blocks) {
    if (block.kind !== "chapter" || block.title.key === null) continue;
    recordChapterSummary(byKey, {
      chapterKey: block.title.key,
      title: block.heading,
      summaryLine: block.summaryLineRaw ?? "",
    });
  }
  collectFoldedChapterSummaries(input.storedEntries, byKey);
  return byKey;
}

export function distinctLinkReferencesOf(
  entryLists: readonly (readonly EvidenceEntry[])[],
): readonly LinkReference[] {
  const seen = new Set<LinkReference>();
  const ordered: LinkReference[] = [];
  for (const entries of entryLists) {
    for (const entry of entries) {
      if (entry.kind === "link" && !seen.has(entry.reference)) {
        seen.add(entry.reference);
        ordered.push(entry.reference);
      }
    }
  }
  return ordered;
}

function originalAccessFor(
  source: string,
  context: EvidenceResolutionContext,
): OriginalAccess {
  if (!context.sourcesWithLocatorScheme.has(source)) {
    return "none";
  }
  return context.draftLevel === "strictest" ? "ask-owner" : "open";
}

function resolveLocatorEntry(
  raw: string,
  context: EvidenceResolutionContext,
): ResolvedEvidenceEntry {
  const item = context.itemsByLocator.get(raw);
  if (item === undefined) {
    return { kind: "not-held", entryKind: "locator", raw, original: "none" };
  }
  const isReflection = item.source === context.reflectionSource;
  return {
    kind: "locator",
    raw,
    locator: raw,
    localDay: localDayOf(new Date(item.occurredMilliseconds), context.timeZone),
    source: item.source,
    channel: item.channel,
    itemKind: item.kind,
    original: originalAccessFor(item.source, context),
    ...(isReflection && item.text !== null ? { text: item.text } : {}),
  };
}

function resolveLogEntry(
  id: LogRowId,
  raw: string,
  context: EvidenceResolutionContext,
): ResolvedEvidenceEntry {
  const withheld = context.withheldLogById.get(id);
  if (withheld !== undefined) {
    return { kind: "log-withheld", raw, withheld: true, row: withheld };
  }
  const visible = context.visibleLogById.get(id);
  if (visible === undefined) {
    return { kind: "not-held", entryKind: "log", raw };
  }
  return {
    kind: "log",
    raw,
    withheld: false,
    row: {
      id: visible.id,
      date: visible.date,
      kind: visible.kind.name,
      level: visible.level,
      what: visible.what,
      evidence: visible.evidence.map((item) => item.raw),
      refs: visible.refs,
    },
  };
}

function resolveLinkEntry(
  reference: LinkReference,
  raw: string,
  context: EvidenceResolutionContext,
): ResolvedEvidenceEntry {
  const answer = context.linkAnswers.get(reference) ?? "unavailable";
  if (answer === "unavailable") {
    return {
      kind: "link-unavailable",
      raw,
      reference,
      display: unavailablePlaceholder,
    };
  }
  return {
    kind: "link",
    raw,
    reference,
    releasedForm: answer,
    ...(answer === "shown-to-owner" ? { note: shownToOwnerNote } : {}),
  };
}

export function resolveEvidenceEntry(
  entry: EvidenceEntry,
  context: EvidenceResolutionContext,
): ResolvedEvidenceEntry {
  switch (entry.kind) {
    case "locator":
      return resolveLocatorEntry(entry.raw, context);
    case "chapter": {
      const lookup = context.chaptersByKey.get(entry.key);
      if (lookup === undefined) {
        return { kind: "not-held", entryKind: "chapter", raw: entry.raw };
      }
      if (lookup.kind === "ambiguous") {
        return { kind: "ambiguous", entryKind: "chapter", raw: entry.raw };
      }
      return {
        kind: "chapter",
        raw: entry.raw,
        chapterKey: lookup.target.chapterKey,
        title: lookup.target.title,
        summaryLine: lookup.target.summaryLine,
      };
    }
    case "log":
      return resolveLogEntry(entry.id, entry.raw, context);
    case "link":
      return resolveLinkEntry(entry.reference, entry.raw, context);
    case "contact":
      return { kind: "contact", raw: entry.raw, source: entry.source };
    case "link-malformed":
    case "unknown":
      return { kind: "not-held", entryKind: "unknown", raw: entry.raw };
    default: {
      const unhandled: never = entry;
      return unhandled;
    }
  }
}

export function matchingChaptersForKey(
  parsedSection: ParsedRelationshipSection,
  chapterKey: string,
): readonly ParsedChapterBlock[] {
  return parsedSection.blocks.flatMap((block) =>
    block.kind === "chapter" && block.title.key === chapterKey ? [block] : [],
  );
}
