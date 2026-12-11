import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { RecordId } from "../../note-surface/rules.ts";
import { parseContactSourceName } from "../../shared/generated-blocks/rules.ts";
import { type LocalDay, parseLocalDay } from "../../shared/local-day/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import type { BirthdayEntry, BirthdaysReadOutcome } from "./rules.ts";

const defaultBirthdaysTimeoutMs = 5_000;
const maxTimeoutMs = 2_147_483_647;
const maxBirthdayRows = 64;

const rawBirthdayRowsSchema = z
  .array(
    z.object({
      date: z.string(),
      contactSource: z.string(),
    }),
  )
  .max(maxBirthdayRows);

function clampTimeoutMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined || Number.isNaN(timeoutMs)) {
    return defaultBirthdaysTimeoutMs;
  }
  return Math.min(maxTimeoutMs, Math.max(1, Math.trunc(timeoutMs)));
}

function parseBirthdayRows(
  value: unknown,
  from: LocalDay,
  to: LocalDay,
): BirthdaysReadOutcome {
  const parsed = rawBirthdayRowsSchema.safeParse(value);
  if (!parsed.success) {
    return {
      kind: "refused",
      reason: `Birthdays reader returned invalid rows (expected an array of at most ${String(maxBirthdayRows)} entries with string date and contactSource).`,
    };
  }
  const rows: BirthdayEntry[] = [];
  for (let index = 0; index < parsed.data.length; index += 1) {
    const raw = parsed.data[index];
    if (raw === undefined) continue;
    const date = parseLocalDay(raw.date);
    if (date === null) {
      return {
        kind: "refused",
        reason: `Birthdays reader row ${String(index + 1)} has an invalid date.`,
      };
    }
    if (date < from || date > to) {
      return {
        kind: "refused",
        reason: `Birthdays reader row ${String(index + 1)} has a date outside ${from} to ${to}.`,
      };
    }
    const contactSource = parseContactSourceName(raw.contactSource);
    if (contactSource === null) {
      return {
        kind: "refused",
        reason: `Birthdays reader row ${String(index + 1)} has an invalid contactSource.`,
      };
    }
    rows.push({ date, contactSource });
  }
  return { kind: "ok", rows };
}

function parseBirthdayRowsOrRefuse(
  value: unknown,
  from: LocalDay,
  to: LocalDay,
): Promise<BirthdaysReadOutcome> {
  return Promise.resolve()
    .then(() => parseBirthdayRows(value, from, to))
    .catch(
      (): BirthdaysReadOutcome => ({
        kind: "refused",
        reason: "Birthdays reader returned rows that threw when read.",
      }),
    );
}

type RaceOutcome =
  | { readonly kind: "resolved"; readonly value: unknown }
  | { readonly kind: "rejected" }
  | { readonly kind: "timed-out" };

function waitOnTimer(milliseconds: number, signal: AbortSignal): Promise<void> {
  return delay(milliseconds, undefined, { signal });
}

export async function readBirthdaysForRecord(input: {
  readonly birthdays?: RelationshipSettings["birthdays"];
  readonly recordId: RecordId;
  readonly from: LocalDay;
  readonly to: LocalDay;
  readonly timeoutMs?: number;
  readonly wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}): Promise<BirthdaysReadOutcome> {
  const { birthdays } = input;
  if (birthdays === undefined) {
    return { kind: "ok", rows: [] };
  }
  const effectiveTimeoutMs = clampTimeoutMs(input.timeoutMs);
  const wait = input.wait ?? waitOnTimer;
  const readerController = new AbortController();
  const timerController = new AbortController();
  const readPromise = Promise.resolve().then(() =>
    birthdays(input.recordId, input.from, input.to, {
      signal: readerController.signal,
    }),
  );
  void readPromise.catch(() => undefined);
  const timeoutPromise: Promise<RaceOutcome> = Promise.resolve()
    .then(() => wait(effectiveTimeoutMs, timerController.signal))
    .then(
      () => ({ kind: "timed-out" }),
      () => ({ kind: "timed-out" }),
    );
  const settledRead: Promise<RaceOutcome> = readPromise.then(
    (value) => ({ kind: "resolved", value }),
    () => ({ kind: "rejected" }),
  );
  try {
    const raced = await Promise.race([settledRead, timeoutPromise]);
    switch (raced.kind) {
      case "timed-out": {
        const reason = `Birthdays reader timed out after ${String(effectiveTimeoutMs)}ms.`;
        readerController.abort(new DOMException(reason, "TimeoutError"));
        return { kind: "refused", reason };
      }
      case "rejected":
        return { kind: "refused", reason: "Birthdays reader threw." };
      case "resolved":
        return parseBirthdayRowsOrRefuse(raced.value, input.from, input.to);
      default: {
        const unhandled: never = raced;
        return unhandled;
      }
    }
  } finally {
    timerController.abort();
  }
}
