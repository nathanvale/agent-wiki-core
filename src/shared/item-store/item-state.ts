import { z } from "zod";
import type { IngestedItemV1 } from "../../ingestion/batch/rules.ts";
import { parseOriginKey } from "../../ingestion/origin-key/rules.ts";
import type { OriginKey } from "../../ingestion/origin-key/rules.ts";
import { ingestionStringShapes } from "../../ingestion/rules.ts";
import { parseLocalDay } from "../local-day/rules.ts";
import type { LocalDay } from "../local-day/rules.ts";
import { instantMilliseconds } from "./fingerprints.ts";
import { refuseStoreLayout } from "./refusals.ts";

export type ItemEventTime =
  | {
      readonly kind: "dated";
      readonly occurred: string;
      readonly occurredMilliseconds: number;
    }
  | { readonly kind: "undated" };

export type StoredItemInstant = {
  readonly at: string;
  readonly atMilliseconds: number;
};

export type StoredItemDue =
  | { readonly kind: "day"; readonly day: LocalDay }
  | {
      readonly kind: "instant";
      readonly at: string;
      readonly atMilliseconds: number;
    };

export type StoredItemCompletion =
  | { readonly kind: "open" }
  | {
      readonly kind: "completed";
      readonly at?: undefined;
      readonly atMilliseconds?: undefined;
    }
  | {
      readonly kind: "completed";
      readonly at: string;
      readonly atMilliseconds: number;
    };

type StoredItemState = {
  readonly createdAt: StoredItemInstant | null;
  readonly due: StoredItemDue | null;
  readonly completion: StoredItemCompletion | null;
  readonly originKey: OriginKey | null;
};

type EventTimeColumnsRow = {
  readonly occurred: string | null;
  readonly occurred_ms: number | null;
  readonly party: string | null;
};

type ItemStateColumnsRow = {
  readonly created_at: string | null;
  readonly created_at_ms: number | null;
  readonly due_day: string | null;
  readonly due_at: string | null;
  readonly due_at_ms: number | null;
  readonly completion_kind: string | null;
  readonly completion_at: string | null;
  readonly completion_at_ms: number | null;
  readonly origin_key: string | null;
};

const instantSchema = z
  .string()
  .regex(new RegExp(ingestionStringShapes.instant));

function parseInstantPair(
  instant: string | null,
  milliseconds: number | null,
  field: string,
): StoredItemInstant | null {
  if (instant === null && milliseconds === null) return null;
  if (
    typeof instant !== "string" ||
    typeof milliseconds !== "number" ||
    !Number.isInteger(milliseconds)
  ) {
    refuseStoreLayout(
      `the store table "revisions" holds a mismatched item ${field}`,
    );
  }
  const parsedInstant = instantSchema.safeParse(instant);
  if (
    !parsedInstant.success ||
    instantMilliseconds(parsedInstant.data) !== milliseconds
  ) {
    refuseStoreLayout(
      `the store table "revisions" holds a mismatched item ${field}`,
    );
  }
  return { at: parsedInstant.data, atMilliseconds: milliseconds };
}

export function storedItemEventTimeOf(row: EventTimeColumnsRow): ItemEventTime {
  if (row.occurred === null && row.occurred_ms === null) {
    if (row.party !== null) {
      refuseStoreLayout(
        'the store table "revisions" holds an undated party item',
      );
    }
    return { kind: "undated" };
  }
  const parsed = parseInstantPair(row.occurred, row.occurred_ms, "event time");
  if (parsed === null) {
    refuseStoreLayout(
      'the store table "revisions" holds an invalid item event time',
    );
  }
  return {
    kind: "dated",
    occurred: parsed.at,
    occurredMilliseconds: parsed.atMilliseconds,
  };
}

function storedItemDueOf(row: ItemStateColumnsRow): StoredItemDue | null {
  if (row.due_day !== null && (row.due_at !== null || row.due_at_ms !== null)) {
    refuseStoreLayout(
      'the store table "revisions" holds both due_day and due_at',
    );
  }
  if (row.due_day !== null) {
    const day = parseLocalDay(row.due_day);
    if (day === null) {
      refuseStoreLayout(
        'the store table "revisions" holds an invalid item due day',
      );
    }
    return { kind: "day", day };
  }
  const dueAt = parseInstantPair(row.due_at, row.due_at_ms, "due instant");
  return dueAt === null
    ? null
    : {
        kind: "instant",
        at: dueAt.at,
        atMilliseconds: dueAt.atMilliseconds,
      };
}

function storedItemCompletionOf(
  row: ItemStateColumnsRow,
): StoredItemCompletion | null {
  const completedAt = parseInstantPair(
    row.completion_at,
    row.completion_at_ms,
    "completion instant",
  );
  if (row.completion_kind === null) {
    if (completedAt !== null) {
      refuseStoreLayout(
        'the store table "revisions" holds completion_at without completion_kind',
      );
    }
    return null;
  }
  if (row.completion_kind === "open") {
    if (completedAt !== null) {
      refuseStoreLayout(
        'the store table "revisions" holds completion_at on an open item',
      );
    }
    return { kind: "open" };
  }
  if (row.completion_kind === "completed") {
    return completedAt === null
      ? { kind: "completed" }
      : {
          kind: "completed",
          at: completedAt.at,
          atMilliseconds: completedAt.atMilliseconds,
        };
  }
  refuseStoreLayout(
    'the store table "revisions" holds an invalid item completion kind',
  );
}

export function storedItemStateOf(row: ItemStateColumnsRow): StoredItemState {
  const createdAt = parseInstantPair(
    row.created_at,
    row.created_at_ms,
    "createdAt",
  );
  const due = storedItemDueOf(row);
  const completion = storedItemCompletionOf(row);
  let originKey: OriginKey | null = null;
  if (row.origin_key !== null) {
    originKey = parseOriginKey(row.origin_key);
    if (originKey === null) {
      refuseStoreLayout(
        'the store table "revisions" holds an invalid item originKey',
      );
    }
  }
  return { createdAt, due, completion, originKey };
}

export function itemEventTimeColumnsOf(occurred: string | undefined): {
  readonly occurred: string | null;
  readonly occurred_ms: number | null;
} {
  return occurred === undefined
    ? { occurred: null, occurred_ms: null }
    : { occurred, occurred_ms: instantMilliseconds(occurred) };
}

function dueColumnsOf(due: IngestedItemV1["due"]): {
  readonly due_day: string | null;
  readonly due_at: string | null;
  readonly due_at_ms: number | null;
} {
  if (due === undefined) {
    return { due_day: null, due_at: null, due_at_ms: null };
  }
  switch (due.kind) {
    case "day":
      return { due_day: due.day, due_at: null, due_at_ms: null };
    case "instant":
      return {
        due_day: null,
        due_at: due.at,
        due_at_ms: instantMilliseconds(due.at),
      };
    default: {
      const unhandled: never = due;
      return unhandled;
    }
  }
}

function completionColumnsOf(completion: IngestedItemV1["completion"]): {
  readonly completion_kind: string | null;
  readonly completion_at: string | null;
  readonly completion_at_ms: number | null;
} {
  if (completion === undefined) {
    return {
      completion_kind: null,
      completion_at: null,
      completion_at_ms: null,
    };
  }
  switch (completion.kind) {
    case "open":
      return {
        completion_kind: "open",
        completion_at: null,
        completion_at_ms: null,
      };
    case "completed":
      return {
        completion_kind: "completed",
        completion_at: completion.at ?? null,
        completion_at_ms:
          completion.at === undefined
            ? null
            : instantMilliseconds(completion.at),
      };
    default: {
      const unhandled: never = completion;
      return unhandled;
    }
  }
}

export function itemStateColumnsOf(item: IngestedItemV1): ItemStateColumnsRow {
  const due = dueColumnsOf(item.due);
  const completion = completionColumnsOf(item.completion);
  return {
    created_at: item.createdAt ?? null,
    created_at_ms:
      item.createdAt === undefined ? null : instantMilliseconds(item.createdAt),
    ...due,
    ...completion,
    origin_key: item.originKey ?? null,
  };
}
