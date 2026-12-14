import { createHash } from "node:crypto";
import type { BatchV1, IngestedItemV1 } from "../../ingestion/batch/rules.ts";
import { textOrder } from "../text/rules.ts";

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number")
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .toSorted(([left], [right]) => textOrder(left, right));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
  }
  return "null";
}

export function sha256Canonical(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

export function instantMilliseconds(instant: string): number {
  return Date.parse(instant);
}

function utcInstant(instant: string): string {
  return new Date(instantMilliseconds(instant)).toISOString();
}

function canonicalDue(
  due: NonNullable<IngestedItemV1["due"]>,
): Record<string, unknown> {
  switch (due.kind) {
    case "day":
      return { kind: "day", day: due.day };
    case "instant":
      return { kind: "instant", at: utcInstant(due.at) };
    default: {
      const unhandled: never = due;
      return unhandled;
    }
  }
}

function canonicalCompletion(
  completion: NonNullable<IngestedItemV1["completion"]>,
): Record<string, unknown> {
  switch (completion.kind) {
    case "open":
      return { kind: "open" };
    case "completed":
      return {
        kind: "completed",
        ...(completion.at === undefined
          ? {}
          : { at: utcInstant(completion.at) }),
      };
    default: {
      const unhandled: never = completion;
      return unhandled;
    }
  }
}

function canonicalItemFields(item: IngestedItemV1): Record<string, unknown> {
  return {
    kind: item.kind,
    ...(item.record === undefined ? {} : { record: item.record }),
    ...(item.party === undefined ? {} : { party: item.party }),
    locator: item.locator,
    ...(item.occurred === undefined
      ? {}
      : { occurred: utcInstant(item.occurred) }),
    ...(item.createdAt === undefined
      ? {}
      : { createdAt: utcInstant(item.createdAt) }),
    ...(item.due === undefined ? {} : { due: canonicalDue(item.due) }),
    ...(item.completion === undefined
      ? {}
      : { completion: canonicalCompletion(item.completion) }),
    ...(item.originKey === undefined ? {} : { originKey: item.originKey }),
    ...(item.channel === undefined ? {} : { channel: item.channel }),
    ...(item.text === undefined ? {} : { text: item.text }),
    ...(item.refersTo === undefined
      ? {}
      : {
          refersTo: {
            from: item.refersTo.from,
            through: item.refersTo.through,
          },
        }),
    ...(item.consent === undefined
      ? {}
      : {
          consent: {
            from: item.consent.from,
            recorded: item.consent.recorded,
            ...(item.consent.reference === undefined
              ? {}
              : { reference: item.consent.reference }),
          },
        }),
  };
}

export function itemFingerprint(item: IngestedItemV1): string {
  return sha256Canonical(canonicalItemFields(item));
}

export function batchFingerprint(batch: BatchV1): string {
  const parties =
    batch.parties === undefined || batch.parties.length === 0
      ? undefined
      : batch.parties.toSorted(textOrder);
  const unfiled =
    batch.unfiled === undefined || batch.unfiled.length === 0
      ? undefined
      : batch.unfiled
          .toSorted((left, right) => textOrder(left.record, right.record))
          .map((entry) => ({ record: entry.record, family: entry.family }));
  const retractions =
    batch.retractions === undefined
      ? undefined
      : batch.retractions
          .toSorted((left, right) => textOrder(left.id, right.id))
          .map((entry) => ({
            id: entry.id,
            ...(entry.record === undefined ? {} : { record: entry.record }),
            ...(entry.party === undefined ? {} : { party: entry.party }),
          }));
  return sha256Canonical({
    version: batch.version,
    source: batch.source,
    window: {
      from: utcInstant(batch.window.from),
      through: utcInstant(batch.window.through),
    },
    records: batch.records.toSorted(textOrder),
    ...(parties === undefined ? {} : { parties }),
    ...(unfiled === undefined ? {} : { unfiled }),
    items: batch.items
      .toSorted((left, right) => textOrder(left.id, right.id))
      .map((item) => ({ id: item.id, ...canonicalItemFields(item) })),
    ...(retractions === undefined ? {} : { retractions }),
    ...(batch.storeEpoch === undefined ? {} : { storeEpoch: batch.storeEpoch }),
  });
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, "0");
}

function offsetMinutesOf(referenceInstant: string): {
  readonly minutes: number;
  readonly suffix: string;
} {
  const match = /(Z|([+-])(\d{2}):(\d{2}))$/.exec(referenceInstant);
  if (match === null || match[1] === "Z") return { minutes: 0, suffix: "Z" };
  const sign = match[2] === "-" ? -1 : 1;
  const hours = Number(match[3]);
  const minutes = Number(match[4]);
  return {
    minutes: sign * (hours * 60 + minutes),
    suffix: match[1] ?? "Z",
  };
}

export function formatInstantInOffset(
  milliseconds: number,
  referenceInstant: string,
): string {
  const { minutes, suffix } = offsetMinutesOf(referenceInstant);
  const shifted = new Date(milliseconds + minutes * 60_000);
  const ms = shifted.getUTCMilliseconds();
  const fraction = ms === 0 ? "" : `.${pad(ms, 3)}`;
  return `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}${fraction}${suffix}`;
}
