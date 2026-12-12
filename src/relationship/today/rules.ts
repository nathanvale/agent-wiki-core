import type { RecordId } from "../../note-surface/rules.ts";
import { type LocalDay, localDayOf } from "../../shared/local-day/rules.ts";

export type TodayEntry = { readonly record: RecordId; readonly at: string };

export function todayEntriesOf(
  context: {
    readonly recordId: RecordId;
    readonly today: LocalDay;
    readonly timeZone: string;
    readonly eligibleItems: readonly {
      readonly record: string;
      readonly source: string;
      readonly occurred: string;
      readonly occurredMilliseconds: number;
    }[];
  },
  sources: ReadonlySet<string>,
): readonly TodayEntry[] {
  return context.eligibleItems.flatMap((item) =>
    item.record === context.recordId &&
    sources.has(item.source) &&
    localDayOf(new Date(item.occurredMilliseconds), context.timeZone) ===
      context.today
      ? [{ record: context.recordId, at: item.occurred }]
      : [],
  );
}
