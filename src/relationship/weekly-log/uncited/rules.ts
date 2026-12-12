import type { PrivacyLevel, RecordId } from "../../../note-surface/rules.ts";
import {
  type StoredChapterPlanItem,
  partitionWindowEntries,
} from "../../chapter-plan/evidence-mix/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import { projectLogRowsByPrivacy } from "../../privacy/rules.ts";
import type { ChapterWindowSpan } from "../../section/provenance/fields/rules.ts";
import type { WeeklyLogRow } from "../rules.ts";

export type WeeklyLogUncitedItem = {
  readonly localDay: string;
  readonly source: string;
  readonly channel: string | null;
  readonly kind: string;
  readonly locator: string;
  readonly text?: string;
};

type UncitedRecordInput = {
  readonly recordId: RecordId;
  readonly noteLevel: PrivacyLevel;
  readonly cutoffMilliseconds: number;
  readonly timeZone: string;
  readonly reflectionSource: string;
  readonly window: ChapterWindowSpan;
  readonly chapterLength: "monthly" | "quarterly";
  readonly eligibleItems: readonly StoredChapterPlanItem[];
  readonly rows: readonly WeeklyLogRow[];
};

export function uncitedItemsOf(
  input: UncitedRecordInput,
): readonly WeeklyLogUncitedItem[] {
  const projection = projectLogRowsByPrivacy({
    rows: input.rows.filter((row) => row.record === input.recordId),
    noteLevel: input.noteLevel,
  });
  const { selected } = partitionWindowEntries({
    items: input.eligibleItems,
    recordId: input.recordId,
    window: input.window,
    timeZone: input.timeZone,
    cutoffMilliseconds: input.cutoffMilliseconds,
    reflectionSource: input.reflectionSource,
    approvedChapters: [],
    chapterLength: input.chapterLength,
  });
  return selected.flatMap(({ item, localDay }) =>
    projection.citedLocators.has(item.locator)
      ? []
      : [
          {
            localDay,
            source: item.source,
            channel: item.channel,
            kind: item.kind,
            locator: item.locator,
            ...(item.source === input.reflectionSource && item.text !== null
              ? { text: item.text }
              : {}),
          },
        ],
  );
}
export function uncitedItemCounts(
  records: readonly UncitedRecordInput[],
): readonly { readonly record: RecordId; readonly count: number }[] {
  return records
    .map((record) => ({
      record: record.recordId,
      count: uncitedItemsOf(record).length,
    }))
    .filter((entry) => entry.count > 0)
    .toSorted((left, right) => textOrder(left.record, right.record));
}
