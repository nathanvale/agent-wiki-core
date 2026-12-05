import type { IngestionDeclarations } from "../../../ingestion/rules.ts";
import {
  chapterWindowForLocalDay,
  localDayOf,
} from "../../../shared/local-day/rules.ts";
import type { ChapterWindowSpan } from "../../section/provenance/fields/rules.ts";
import type { CountedKindEntry } from "../../section/summary-line/rules.ts";

const chapterPlanThreeQuestions = [
  "Was there time together that was not logged?",
  "What was one warm moment from this chapter window?",
  "Is anything unresolved between you?",
] as const;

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
  readonly refersTo: { readonly from: string; readonly through: string } | null;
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
  readonly rememberedLater: boolean;
  readonly text?: string;
};

type EarlierChapterReflection = ChapterPlanItem & {
  readonly chapterKey: string;
  readonly rememberedLater: true;
};

export type ChapterPlanEvidenceMix = {
  readonly counted: readonly CountedKindEntry[];
  readonly contactEpisodes: ContactEpisodeCounts;
  readonly reflections: number;
  readonly rememberedLater: number;
  readonly forEarlierChapters: readonly EarlierChapterReflection[];
  readonly items: readonly ChapterPlanItem[];
  readonly questions: readonly string[];
};

type SelectedEntry = {
  readonly item: StoredChapterPlanItem;
  readonly localDay: string;
  readonly rememberedLater: boolean;
};

type EarlierSelectedEntry = SelectedEntry & {
  readonly chapterKey: string;
  readonly rememberedLater: true;
};

type ApprovedChapterWindowReference = {
  readonly chapterKey: string;
  readonly window: ChapterWindowSpan;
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

function chapterKeyForEarlierDay(
  localDay: string,
  approvedChapters: readonly ApprovedChapterWindowReference[],
  chapterLength: "monthly" | "quarterly",
): string {
  for (const chapter of approvedChapters) {
    if (
      chapter.window.firstLocalDate <= localDay &&
      localDay <= chapter.window.lastLocalDate
    ) {
      return chapter.chapterKey;
    }
  }
  return chapterWindowForLocalDay(localDay, chapterLength).firstLocalDate.slice(
    0,
    7,
  );
}

function compareEarlierEntries(
  left: EarlierSelectedEntry,
  right: EarlierSelectedEntry,
): number {
  return (
    compareCodeUnits(left.chapterKey, right.chapterKey) ||
    compareSelectedEntries(left, right)
  );
}

type WindowItemPlacement =
  | { readonly kind: "ignore" }
  | { readonly kind: "selected"; readonly entry: SelectedEntry }
  | { readonly kind: "earlier"; readonly entry: EarlierSelectedEntry };

type WindowPartitionContext = {
  readonly recordId: string;
  readonly window: ChapterWindowSpan;
  readonly timeZone: string;
  readonly cutoffMilliseconds: number;
  readonly reflectionSource: string;
  readonly approvedChapters: readonly ApprovedChapterWindowReference[];
  readonly chapterLength: "monthly" | "quarterly";
};

function placeWindowItem(
  item: StoredChapterPlanItem,
  context: WindowPartitionContext,
): WindowItemPlacement {
  if (item.record !== context.recordId) return { kind: "ignore" };
  if (item.occurredMilliseconds > context.cutoffMilliseconds) {
    return { kind: "ignore" };
  }
  const eventDay = localDayOf(item.occurredMilliseconds, context.timeZone);
  const isReflection = item.source === context.reflectionSource;
  const placementDate =
    isReflection && item.refersTo !== null ? item.refersTo.through : eventDay;
  const rememberedLater = isReflection && eventDay > placementDate;
  if (placementDate < context.window.firstLocalDate) {
    if (!isReflection || !rememberedLater) return { kind: "ignore" };
    return {
      kind: "earlier",
      entry: {
        item,
        localDay: placementDate,
        rememberedLater: true,
        chapterKey: chapterKeyForEarlierDay(
          placementDate,
          context.approvedChapters,
          context.chapterLength,
        ),
      },
    };
  }
  if (placementDate > context.window.lastLocalDate) return { kind: "ignore" };
  return {
    kind: "selected",
    entry: { item, localDay: placementDate, rememberedLater },
  };
}

function partitionWindowEntries(
  input: WindowPartitionContext & {
    readonly items: readonly StoredChapterPlanItem[];
  },
): {
  readonly selected: readonly SelectedEntry[];
  readonly forEarlier: readonly EarlierSelectedEntry[];
} {
  const selected: SelectedEntry[] = [];
  const forEarlier: EarlierSelectedEntry[] = [];
  for (const item of input.items) {
    const placement = placeWindowItem(item, input);
    switch (placement.kind) {
      case "selected":
        selected.push(placement.entry);
        break;
      case "earlier":
        forEarlier.push(placement.entry);
        break;
      case "ignore":
        break;
      default: {
        const unhandled: never = placement;
        void unhandled;
      }
    }
  }
  return {
    selected: selected.toSorted(compareSelectedEntries),
    forEarlier: forEarlier.toSorted(compareEarlierEntries),
  };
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
  const { item, localDay, rememberedLater } = entry;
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
    rememberedLater,
    ...(item.source === reflectionSource && item.text !== null
      ? { text: item.text }
      : {}),
  };
}

function toEarlierReflection(
  entry: EarlierSelectedEntry,
  reflectionSource: string,
  latestApprovedReadThrough: number | null,
): EarlierChapterReflection {
  return {
    chapterKey: entry.chapterKey,
    ...toPlanItem(entry, reflectionSource, latestApprovedReadThrough),
    rememberedLater: true,
  };
}

type SelectedChapterPlanEvidence = {
  readonly evidenceMix: ChapterPlanEvidenceMix;
  readonly basisItems: readonly EvidenceBasisItem[];
  readonly reflectionCount: number;
  readonly rememberedLaterCount: number;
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
  readonly approvedChapters: readonly ApprovedChapterWindowReference[];
  readonly chapterLength: "monthly" | "quarterly";
}): SelectedChapterPlanEvidence {
  const writtenSet = new Set(input.writtenSources);
  const { selected, forEarlier } = partitionWindowEntries({
    items: input.items,
    recordId: input.recordId,
    window: input.window,
    timeZone: input.timeZone,
    cutoffMilliseconds: input.cutoffMilliseconds,
    reflectionSource: input.reflectionSource,
    approvedChapters: input.approvedChapters,
    chapterLength: input.chapterLength,
  });
  let reflectionCount = 0;
  let rememberedLaterCount = 0;
  for (const entry of selected) {
    if (entry.item.source === input.reflectionSource) {
      reflectionCount += 1;
      if (entry.rememberedLater) {
        rememberedLaterCount += 1;
      }
    }
  }
  const contactEpisodes = countContactEpisodes(
    selected,
    input.sources,
    writtenSet,
    input.reflectionSource,
  );
  const questions =
    contactEpisodes.written > 0 && reflectionCount === 0
      ? [...chapterPlanThreeQuestions]
      : [];
  return {
    evidenceMix: {
      counted: countByKind(selected, input.sources, writtenSet),
      contactEpisodes,
      reflections: reflectionCount,
      rememberedLater: rememberedLaterCount,
      forEarlierChapters: forEarlier.map((entry) =>
        toEarlierReflection(
          entry,
          input.reflectionSource,
          input.latestApprovedReadThrough,
        ),
      ),
      items: selected.map((entry) =>
        toPlanItem(
          entry,
          input.reflectionSource,
          input.latestApprovedReadThrough,
        ),
      ),
      questions,
    },
    basisItems: selected.map(({ item }) => ({
      source: item.source,
      id: item.id,
      fingerprint: item.fingerprint,
      late: item.late,
    })),
    reflectionCount,
    rememberedLaterCount,
  };
}
