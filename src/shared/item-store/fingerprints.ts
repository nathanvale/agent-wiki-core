import { createHash } from "node:crypto";
import type { BatchV1, IngestedItemV1 } from "../../ingestion/batch/rules.ts";

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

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
      .toSorted(([left], [right]) => compareCodeUnits(left, right));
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

function canonicalItemFields(item: IngestedItemV1): Record<string, unknown> {
  return {
    kind: item.kind,
    record: item.record,
    locator: item.locator,
    occurred: utcInstant(item.occurred),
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
  };
}

export function itemFingerprint(item: IngestedItemV1): string {
  return sha256Canonical(canonicalItemFields(item));
}

export function batchFingerprint(batch: BatchV1): string {
  const unfiled =
    batch.unfiled === undefined || batch.unfiled.length === 0
      ? undefined
      : batch.unfiled
          .toSorted((left, right) =>
            compareCodeUnits(left.record, right.record),
          )
          .map((entry) => ({ record: entry.record, family: entry.family }));
  return sha256Canonical({
    version: batch.version,
    source: batch.source,
    window: {
      from: utcInstant(batch.window.from),
      through: utcInstant(batch.window.through),
    },
    records: batch.records.toSorted(compareCodeUnits),
    ...(unfiled === undefined ? {} : { unfiled }),
    items: batch.items
      .toSorted((left, right) => compareCodeUnits(left.id, right.id))
      .map((item) => ({ id: item.id, ...canonicalItemFields(item) })),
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
