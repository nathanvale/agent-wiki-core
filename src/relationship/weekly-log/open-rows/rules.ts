import { withoutContactValues } from "../../../contact-values/rules.ts";
import { type LocalDay, localDayOf } from "../../../shared/local-day/rules.ts";
import { parseSuggestionKind } from "../kind-rules/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  logRowNumberOf,
  openableLogKinds,
} from "../rules.ts";

export const nextTimeDueDatePlaceholder = "Nothing booked yet";

type NextTimeDueDate = LocalDay | typeof nextTimeDueDatePlaceholder;

type ScheduledItem = {
  readonly source: string;
  readonly record: string;
  readonly locator: string;
  readonly occurredMilliseconds: number;
};

export type DueNextTimeNote = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly what: string;
  readonly dueDate: NextTimeDueDate;
};

export type PendingSuggestion = {
  readonly id: LogRowId;
  readonly date: LocalDay;
  readonly proposedKind: string;
  readonly what: string;
};

type SuggestionState =
  | {
      readonly status: "pending";
      readonly row: WeeklyLogRow;
      readonly proposedKind: string;
    }
  | {
      readonly status: "accepted";
      readonly row: WeeklyLogRow;
      readonly proposedKind: string;
      readonly settledBy: LogRowId;
    }
  | {
      readonly status: "declined";
      readonly row: WeeklyLogRow;
      readonly proposedKind: string;
      readonly settledBy: LogRowId | null;
    };

const openableLogKindSet: ReadonlySet<string> = new Set(openableLogKinds);

export function isOpenableLogKind(kindName: string): boolean {
  return openableLogKindSet.has(kindName);
}

function withdrawnRowIdsOf(
  rows: readonly WeeklyLogRow[],
  extraWithdrawnIds?: ReadonlySet<LogRowId>,
): ReadonlySet<LogRowId> {
  const withdrawn = new Set<LogRowId>(extraWithdrawnIds ?? []);
  for (const row of rows) {
    if (row.kind.kind !== "core" || row.kind.name !== "correction") continue;
    for (const refId of row.refs) {
      withdrawn.add(refId);
    }
  }
  return withdrawn;
}

function closedRowIdsOf(
  rows: readonly WeeklyLogRow[],
  withdrawn: ReadonlySet<LogRowId>,
): ReadonlySet<LogRowId> {
  const rowsById = new Map<LogRowId, WeeklyLogRow>(
    rows.map((row) => [row.id, row]),
  );
  const closed = new Set<LogRowId>();
  for (const row of rows) {
    if (row.kind.kind !== "core" || row.kind.name !== "done") continue;
    if (withdrawn.has(row.id)) continue;
    const doneNumber = logRowNumberOf(row.id);
    for (const refId of row.refs) {
      const target = rowsById.get(refId);
      if (
        target !== undefined &&
        target.record === row.record &&
        logRowNumberOf(target.id) < doneNumber
      ) {
        closed.add(refId);
      }
    }
  }
  return closed;
}

export function openRowsFor(input: {
  readonly rows: readonly WeeklyLogRow[];
  readonly withdrawnIds?: ReadonlySet<LogRowId>;
}): readonly WeeklyLogRow[] {
  const withdrawn = withdrawnRowIdsOf(input.rows, input.withdrawnIds);
  const closed = closedRowIdsOf(input.rows, withdrawn);
  return input.rows
    .filter(
      (row) =>
        row.kind.kind === "core" &&
        openableLogKindSet.has(row.kind.name) &&
        !withdrawn.has(row.id) &&
        !closed.has(row.id),
    )
    .toSorted(
      (left, right) => logRowNumberOf(left.id) - logRowNumberOf(right.id),
    );
}

function earliestFutureScheduledDay(
  items: readonly ScheduledItem[],
  nowMilliseconds: number,
  timeZone: string,
): LocalDay | null {
  let earliestMs: number | null = null;
  for (const item of items) {
    if (item.occurredMilliseconds <= nowMilliseconds) continue;
    if (earliestMs === null || item.occurredMilliseconds < earliestMs) {
      earliestMs = item.occurredMilliseconds;
    }
  }
  return earliestMs === null ? null : localDayOf(earliestMs, timeZone);
}

function citedScheduledLocatorsOf(
  row: WeeklyLogRow,
  scheduledSources: ReadonlySet<string>,
): ReadonlySet<string> {
  const locators = new Set<string>();
  for (const entry of row.evidence) {
    if (entry.kind === "locator" && scheduledSources.has(entry.source)) {
      locators.add(entry.raw);
    }
  }
  return locators;
}

function resolveNextTimeStatus(input: {
  readonly row: WeeklyLogRow;
  readonly eligibleItems: readonly ScheduledItem[];
  readonly scheduledSources: ReadonlySet<string>;
  readonly nowMilliseconds: number;
  readonly timeZone: string;
}): {
  readonly dueDate: NextTimeDueDate;
  readonly overdue: boolean;
} {
  const recordScheduledItems = input.eligibleItems.filter(
    (item) =>
      item.record === input.row.record &&
      input.scheduledSources.has(item.source),
  );
  const fallbackDueDate: NextTimeDueDate =
    earliestFutureScheduledDay(
      recordScheduledItems,
      input.nowMilliseconds,
      input.timeZone,
    ) ?? nextTimeDueDatePlaceholder;
  const citedLocators = citedScheduledLocatorsOf(
    input.row,
    input.scheduledSources,
  );
  if (citedLocators.size === 0) {
    return { dueDate: fallbackDueDate, overdue: false };
  }
  const citedItems = recordScheduledItems.filter((item) =>
    citedLocators.has(item.locator),
  );
  if (citedItems.length === 0) {
    return { dueDate: fallbackDueDate, overdue: false };
  }
  const futureCitedDay = earliestFutureScheduledDay(
    citedItems,
    input.nowMilliseconds,
    input.timeZone,
  );
  if (futureCitedDay !== null) {
    return { dueDate: futureCitedDay, overdue: false };
  }
  return { dueDate: fallbackDueDate, overdue: true };
}

export function nextTimeDueDate(input: {
  readonly row: WeeklyLogRow;
  readonly eligibleItems: readonly ScheduledItem[];
  readonly scheduledSources: ReadonlySet<string>;
  readonly nowMilliseconds: number;
  readonly timeZone: string;
}): NextTimeDueDate {
  return resolveNextTimeStatus(input).dueDate;
}

export function dueNextTimeNotes(input: {
  readonly openRows: readonly WeeklyLogRow[];
  readonly eligibleItems: readonly ScheduledItem[];
  readonly scheduledSources: ReadonlySet<string>;
  readonly nowMilliseconds: number;
  readonly timeZone: string;
}): readonly DueNextTimeNote[] {
  const notes: DueNextTimeNote[] = [];
  for (const row of input.openRows) {
    if (row.kind.kind !== "core" || row.kind.name !== "next-time") continue;
    const status = resolveNextTimeStatus({
      row,
      eligibleItems: input.eligibleItems,
      scheduledSources: input.scheduledSources,
      nowMilliseconds: input.nowMilliseconds,
      timeZone: input.timeZone,
    });
    if (!status.overdue) continue;
    notes.push({
      id: row.id,
      date: row.date,
      what: withoutContactValues(row.what, { mode: "note-body" }),
      dueDate: status.dueDate,
    });
  }
  return notes.toSorted(
    (left, right) => logRowNumberOf(left.id) - logRowNumberOf(right.id),
  );
}

function settleSuggestion(input: {
  readonly suggestion: WeeklyLogRow;
  readonly proposedKind: string;
  readonly orderedRows: readonly WeeklyLogRow[];
  readonly withdrawn: ReadonlySet<LogRowId>;
}): SuggestionState {
  const suggestionNumber = logRowNumberOf(input.suggestion.id);
  for (const candidate of input.orderedRows) {
    if (candidate.record !== input.suggestion.record) continue;
    if (logRowNumberOf(candidate.id) <= suggestionNumber) continue;
    if (!candidate.refs.includes(input.suggestion.id)) continue;
    if (
      candidate.kind.kind === "core" &&
      candidate.kind.name === "correction"
    ) {
      return {
        status: "declined",
        row: input.suggestion,
        proposedKind: input.proposedKind,
        settledBy: candidate.id,
      };
    }
    if (
      !input.withdrawn.has(candidate.id) &&
      candidate.kind.name === input.proposedKind
    ) {
      return {
        status: "accepted",
        row: input.suggestion,
        proposedKind: input.proposedKind,
        settledBy: candidate.id,
      };
    }
  }
  if (input.withdrawn.has(input.suggestion.id)) {
    return {
      status: "declined",
      row: input.suggestion,
      proposedKind: input.proposedKind,
      settledBy: null,
    };
  }
  return {
    status: "pending",
    row: input.suggestion,
    proposedKind: input.proposedKind,
  };
}

export function suggestionStatesFor(input: {
  readonly rows: readonly WeeklyLogRow[];
  readonly withdrawnIds?: ReadonlySet<LogRowId>;
}): readonly SuggestionState[] {
  const withdrawn = withdrawnRowIdsOf(input.rows, input.withdrawnIds);
  const orderedRows = input.rows.toSorted(
    (left, right) => logRowNumberOf(left.id) - logRowNumberOf(right.id),
  );
  const states: SuggestionState[] = [];
  for (const row of orderedRows) {
    if (row.kind.kind !== "core" || row.kind.name !== "suggestion") continue;
    const proposedKind = parseSuggestionKind(row.what);
    if (proposedKind === null) continue;
    states.push(
      settleSuggestion({
        suggestion: row,
        proposedKind,
        orderedRows,
        withdrawn,
      }),
    );
  }
  return states;
}

export function pendingSuggestionsFor(
  states: readonly SuggestionState[],
): readonly PendingSuggestion[] {
  const pending: PendingSuggestion[] = [];
  for (const state of states) {
    if (state.status !== "pending") continue;
    pending.push({
      id: state.row.id,
      date: state.row.date,
      proposedKind: state.proposedKind,
      what: withoutContactValues(state.row.what, { mode: "note-body" }),
    });
  }
  return pending;
}
