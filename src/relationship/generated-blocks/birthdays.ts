import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { RecordId } from "../../note-surface/rules.ts";
import {
  type ContactSourceName,
  parseContactSourceName,
} from "../../shared/generated-blocks/rules.ts";
import { type LocalDay, parseLocalDay } from "../../shared/local-day/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";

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

type BirthdayRow = {
  readonly date: LocalDay;
  readonly contactSource: ContactSourceName;
};

type BirthdaysReadOutcome =
  | { readonly kind: "ok"; readonly rows: readonly BirthdayRow[] }
  | { readonly kind: "refused"; readonly reason: string };

function clampTimeoutMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) {
    return defaultBirthdaysTimeoutMs;
  }
  return Math.min(maxTimeoutMs, Math.max(1, Math.trunc(timeoutMs)));
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") {
    return error.message;
  }
  return String(error);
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
  const rows: BirthdayRow[] = [];
  for (let index = 0; index < parsed.data.length; index += 1) {
    const raw = parsed.data[index];
    if (raw === undefined) continue;
    const date = parseLocalDay(raw.date);
    if (date === null) {
      return {
        kind: "refused",
        reason: `Birthdays reader row ${String(index + 1)} has invalid calendar date "${raw.date}".`,
      };
    }
    if (date < from || date > to) {
      return {
        kind: "refused",
        reason: `Birthdays reader row ${String(index + 1)} date "${date}" is outside [${from}, ${to}].`,
      };
    }
    const contactSource = parseContactSourceName(raw.contactSource);
    if (contactSource === null) {
      return {
        kind: "refused",
        reason: `Birthdays reader row ${String(index + 1)} has invalid contactSource "${raw.contactSource}".`,
      };
    }
    rows.push({ date, contactSource });
  }
  return { kind: "ok", rows };
}

type RaceOutcome =
  | { readonly kind: "resolved"; readonly value: unknown }
  | { readonly kind: "rejected"; readonly error: unknown }
  | { readonly kind: "timed-out" };

export async function readBirthdaysForRecord(input: {
  readonly birthdays?: RelationshipSettings["birthdays"];
  readonly recordId: RecordId;
  readonly from: LocalDay;
  readonly to: LocalDay;
  readonly timeoutMs?: number;
}): Promise<BirthdaysReadOutcome> {
  const { birthdays } = input;
  if (birthdays === undefined) {
    return { kind: "ok", rows: [] };
  }
  const effectiveTimeoutMs = clampTimeoutMs(input.timeoutMs);
  const timerController = new AbortController();
  const readPromise = Promise.resolve().then(() =>
    birthdays(input.recordId, input.from, input.to),
  );
  void readPromise.catch(() => undefined);
  const timeoutPromise: Promise<RaceOutcome> = delay(
    effectiveTimeoutMs,
    undefined,
    { signal: timerController.signal },
  ).then(
    () => ({ kind: "timed-out" }),
    () => ({ kind: "timed-out" }),
  );
  const settledRead: Promise<RaceOutcome> = readPromise.then(
    (value) => ({ kind: "resolved", value }),
    (error: unknown) => ({ kind: "rejected", error }),
  );
  try {
    const raced = await Promise.race([settledRead, timeoutPromise]);
    switch (raced.kind) {
      case "timed-out":
        return {
          kind: "refused",
          reason: `Birthdays reader timed out after ${String(effectiveTimeoutMs)}ms.`,
        };
      case "rejected":
        return {
          kind: "refused",
          reason: `Birthdays reader failed: ${errorMessageOf(raced.error).replace(/\.+$/, "")}.`,
        };
      case "resolved":
        return parseBirthdayRows(raced.value, input.from, input.to);
      default: {
        const unhandled: never = raced;
        return unhandled;
      }
    }
  } finally {
    timerController.abort();
  }
}
