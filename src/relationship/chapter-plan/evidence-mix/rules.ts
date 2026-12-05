import type { IngestionDeclarations } from "../../../ingestion/rules.ts";
import { localDayOf } from "../../../shared/local-day/rules.ts";
import type { ChapterWindowSpan } from "../../section/provenance/fields/rules.ts";
import type { CountedKindEntry } from "../../section/summary-line/rules.ts";

type StoredChapterPlanItem = {
  readonly arrival: number;
  readonly source: string;
  readonly id: string;
  readonly fingerprint: string;
  readonly kind: string;
  readonly record: string;
  readonly locator: string;
  readonly occurredMilliseconds: number;
  readonly channel: string | null;
  readonly text: string | null;
  readonly late: boolean;
};

export type EvidenceBasisItem = {
  readonly source: string;
  readonly id: string;
  readonly fingerprint: string;
  readonly late: boolean;
};

type ContactEpisodeClass = "written" | "other";

type ContactEpisodeChannelCount = {
  readonly channel: string;
  readonly class: ContactEpisodeClass;
  readonly count: number;
};

type ContactEpisodeCounts = {
  readonly written: number;
  readonly other: number;
  readonly byChannel: readonly ContactEpisodeChannelCount[];
};

type ChapterPlanItem = {
  readonly localDay: string;
  readonly source: string;
  readonly channel: string | null;
  readonly kind: string;
  readonly locator: string;
  readonly isNew: boolean;
  readonly late: boolean;
  readonly text?: string;
};

export type ChapterPlanEvidenceMix = {
  readonly counted: readonly CountedKindEntry[];
  readonly contactEpisodes: ContactEpisodeCounts;
  readonly items: readonly ChapterPlanItem[];
};

type SelectedEntry = {
  readonly item: StoredChapterPlanItem;
  readonly localDay: string;
};

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareSelectedEntries(
  left: SelectedEntry,
  right: SelectedEntry,
): number {
  return (
    compareCodeUnits(left.localDay, right.localDay) ||
    left.item.occurredMilliseconds - right.item.occurredMilliseconds ||
    compareCodeUnits(left.item.source, right.item.source) ||
    compareCodeUnits(left.item.locator, right.item.locator)
  );
}

function selectWindowEntries(
  items: readonly StoredChapterPlanItem[],
  recordId: string,
  window: ChapterWindowSpan,
  timeZone: string,
  cutoffMilliseconds: number,
): readonly SelectedEntry[] {
  const selected: SelectedEntry[] = [];
  for (const item of items) {
    if (item.record !== recordId) continue;
    if (item.occurredMilliseconds > cutoffMilliseconds) continue;
    const localDay = localDayOf(item.occurredMilliseconds, timeZone);
    if (localDay < window.firstLocalDate || localDay > window.lastLocalDate) {
      continue;
    }
    selected.push({ item, localDay });
  }
  return selected.toSorted(compareSelectedEntries);
}

function countByKind(
  selected: readonly SelectedEntry[],
  sources: IngestionDeclarations["sources"],
  writtenSources: ReadonlySet<string>,
): readonly CountedKindEntry[] {
  const totals = new Map<
    string,
    { readonly one: string; readonly many: string; count: number }
  >();
  for (const { item } of selected) {
    const declaration = Object.hasOwn(sources, item.source)
      ? sources[item.source]
      : undefined;
    if (declaration === undefined) continue;
    const isCounted =
      writtenSources.has(item.source) || declaration.countName !== undefined;
    if (!isCounted) continue;
    const pair = declaration.countName ?? {
      one: item.source,
      many: item.source,
    };
    const key = `${pair.one}\0${pair.many}`;
    const existing = totals.get(key);
    if (existing === undefined) {
      totals.set(key, { one: pair.one, many: pair.many, count: 1 });
    } else {
      existing.count += 1;
    }
  }
  return [...totals.values()]
    .map((entry) => ({
      name: entry.count === 1 ? entry.one : entry.many,
      count: entry.count,
    }))
    .toSorted(
      (left, right) =>
        right.count - left.count || compareCodeUnits(left.name, right.name),
    );
}

function compareChannelCounts(
  left: ContactEpisodeChannelCount,
  right: ContactEpisodeChannelCount,
): number {
  if (left.class !== right.class) {
    return left.class === "written" ? -1 : 1;
  }
  return compareCodeUnits(left.channel, right.channel);
}

type ContactEpisodeIdentity = {
  readonly key: string;
  readonly channel: string;
  readonly class: ContactEpisodeClass;
};

function contactEpisodeIdentityOf(
  entry: SelectedEntry,
  sources: IngestionDeclarations["sources"],
  writtenSources: ReadonlySet<string>,
  reflectionSource: string,
): ContactEpisodeIdentity | null {
  const { item, localDay } = entry;
  if (item.source === reflectionSource) return null;
  if (!Object.hasOwn(sources, item.source)) return null;
  const channel = item.channel ?? item.source;
  const contactClass: ContactEpisodeClass = writtenSources.has(item.source)
    ? "written"
    : "other";
  return {
    key: `${item.record}\0${localDay}\0${channel}\0${contactClass}`,
    channel,
    class: contactClass,
  };
}

function incrementChannelBucket(
  buckets: Map<
    string,
    {
      readonly channel: string;
      readonly class: ContactEpisodeClass;
      count: number;
    }
  >,
  identity: ContactEpisodeIdentity,
): void {
  const bucketKey = `${identity.class}\0${identity.channel}`;
  const bucket = buckets.get(bucketKey);
  if (bucket === undefined) {
    buckets.set(bucketKey, {
      channel: identity.channel,
      class: identity.class,
      count: 1,
    });
  } else {
    bucket.count += 1;
  }
}

function countContactEpisodes(
  selected: readonly SelectedEntry[],
  sources: IngestionDeclarations["sources"],
  writtenSources: ReadonlySet<string>,
  reflectionSource: string,
): ContactEpisodeCounts {
  const seenKeys = new Set<string>();
  const channelCounts = new Map<
    string,
    {
      readonly channel: string;
      readonly class: ContactEpisodeClass;
      count: number;
    }
  >();
  let written = 0;
  let other = 0;

  for (const entry of selected) {
    const identity = contactEpisodeIdentityOf(
      entry,
      sources,
      writtenSources,
      reflectionSource,
    );
    if (identity === null || seenKeys.has(identity.key)) continue;
    seenKeys.add(identity.key);
    if (identity.class === "written") {
      written += 1;
    } else {
      other += 1;
    }
    incrementChannelBucket(channelCounts, identity);
  }

  return {
    written,
    other,
    byChannel: [...channelCounts.values()].toSorted(compareChannelCounts),
  };
}

function toPlanItem(
  entry: SelectedEntry,
  reflectionSource: string,
  latestApprovedReadThrough: number | null,
): ChapterPlanItem {
  const { item, localDay } = entry;
  const isNew =
    latestApprovedReadThrough !== null &&
    item.arrival > latestApprovedReadThrough;
  return {
    localDay,
    source: item.source,
    channel: item.channel,
    kind: item.kind,
    locator: item.locator,
    isNew,
    late: item.late,
    ...(item.source === reflectionSource && item.text !== null
      ? { text: item.text }
      : {}),
  };
}

type SelectedChapterPlanEvidence = {
  readonly evidenceMix: ChapterPlanEvidenceMix;
  readonly basisItems: readonly EvidenceBasisItem[];
  readonly reflectionCount: number;
};

export function selectChapterPlanEvidenceMix(input: {
  readonly items: readonly StoredChapterPlanItem[];
  readonly recordId: string;
  readonly window: ChapterWindowSpan;
  readonly timeZone: string;
  readonly cutoffMilliseconds: number;
  readonly sources: IngestionDeclarations["sources"];
  readonly writtenSources: readonly string[];
  readonly reflectionSource: string;
  readonly latestApprovedReadThrough: number | null;
}): SelectedChapterPlanEvidence {
  const writtenSet = new Set(input.writtenSources);
  const selected = selectWindowEntries(
    input.items,
    input.recordId,
    input.window,
    input.timeZone,
    input.cutoffMilliseconds,
  );
  let reflectionCount = 0;
  for (const { item } of selected) {
    if (item.source === input.reflectionSource) {
      reflectionCount += 1;
    }
  }
  return {
    evidenceMix: {
      counted: countByKind(selected, input.sources, writtenSet),
      contactEpisodes: countContactEpisodes(
        selected,
        input.sources,
        writtenSet,
        input.reflectionSource,
      ),
      items: selected.map((entry) =>
        toPlanItem(
          entry,
          input.reflectionSource,
          input.latestApprovedReadThrough,
        ),
      ),
    },
    basisItems: selected.map(({ item }) => ({
      source: item.source,
      id: item.id,
      fingerprint: item.fingerprint,
      late: item.late,
    })),
    reflectionCount,
  };
}
