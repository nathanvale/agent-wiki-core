import { describe, expect, test } from "bun:test";
import { readBirthdaysForRecord } from "../src/relationship/generated-blocks/birthdays.ts";
import { buildGeneratedBlocks } from "../src/relationship/generated-blocks/rules.ts";
import {
  parseContactSourceName,
  parseStoreArrival,
} from "../src/shared/generated-blocks/rules.ts";
import {
  type LocalDay,
  addLocalDays,
  parseLocalDay,
  parseTimeZoneName,
} from "../src/shared/local-day/rules.ts";

function mustLocalDay(raw: string): LocalDay {
  const parsed = parseLocalDay(raw);
  if (parsed === null) throw new Error(`Invalid test LocalDay: ${raw}`);
  return parsed;
}

function shiftDay(day: LocalDay, offsetDays: number): LocalDay {
  return mustLocalDay(addLocalDays(day, offsetDays));
}

function mustTimeZone(raw: string) {
  const parsed = parseTimeZoneName(raw);
  if (parsed === null) throw new Error(`Invalid test TimeZoneName: ${raw}`);
  return parsed;
}

function mustContactSource(raw: string) {
  const parsed = parseContactSourceName(raw);
  if (parsed === null)
    throw new Error(`Invalid test ContactSourceName: ${raw}`);
  return parsed;
}

function mustStoreArrival(value: number) {
  const parsed = parseStoreArrival(value);
  if (parsed === null)
    throw new Error(`Invalid test StoreArrival: ${String(value)}`);
  return parsed;
}

describe("readBirthdaysForRecord", () => {
  const from = mustLocalDay("2026-06-01");
  const to = shiftDay(from, 30);

  test("returns ok with empty rows when birthdays reader is absent", async () => {
    const outcome = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
    });
    expect(outcome).toEqual({ kind: "ok", rows: [] });
  });

  test("accepts day 0 and day 30 inclusive and refuses day -1 and day 31 alone", async () => {
    const dayMinusOne = shiftDay(from, -1);
    const dayZero = from;
    const dayThirty = shiftDay(from, 30);
    const dayThirtyOne = shiftDay(from, 31);

    const okZero = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () =>
        Promise.resolve([{ date: dayZero, contactSource: "google-contacts" }]),
    });
    const okThirty = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () =>
        Promise.resolve([
          { date: dayThirty, contactSource: "google-contacts" },
        ]),
    });
    const refusedMinusOne = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () =>
        Promise.resolve([
          { date: dayMinusOne, contactSource: "google-contacts" },
        ]),
    });
    const refusedThirtyOne = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () =>
        Promise.resolve([
          { date: dayThirtyOne, contactSource: "google-contacts" },
        ]),
    });

    expect(okZero).toEqual({
      kind: "ok",
      rows: [
        { date: dayZero, contactSource: mustContactSource("google-contacts") },
      ],
    });
    expect(okThirty).toEqual({
      kind: "ok",
      rows: [
        {
          date: dayThirty,
          contactSource: mustContactSource("google-contacts"),
        },
      ],
    });
    expect(refusedMinusOne).toEqual({
      kind: "refused",
      reason:
        "Birthdays reader row 1 has a date outside 2026-06-01 to 2026-07-01.",
    });
    expect(refusedThirtyOne).toEqual({
      kind: "refused",
      reason:
        "Birthdays reader row 1 has a date outside 2026-06-01 to 2026-07-01.",
    });
  });

  test("accepts December to January rollover boundaries within 30 days", async () => {
    const decFrom = mustLocalDay("2026-12-15");
    const janTo = shiftDay(decFrom, 30);
    const outcome = await readBirthdaysForRecord({
      recordId: "alice",
      from: decFrom,
      to: janTo,
      birthdays: () =>
        Promise.resolve([
          { date: "2026-12-31", contactSource: "google-contacts" },
          { date: "2027-01-01", contactSource: "google-contacts" },
          { date: "2027-01-14", contactSource: "google-contacts" },
        ]),
    });
    expect(janTo).toBe(mustLocalDay("2027-01-14"));
    expect(outcome).toEqual({
      kind: "ok",
      rows: [
        {
          date: mustLocalDay("2026-12-31"),
          contactSource: mustContactSource("google-contacts"),
        },
        {
          date: mustLocalDay("2027-01-01"),
          contactSource: mustContactSource("google-contacts"),
        },
        {
          date: mustLocalDay("2027-01-14"),
          contactSource: mustContactSource("google-contacts"),
        },
      ],
    });
  });

  test("fails closed on sync throw, async rejection, and cooperative timeout", async () => {
    const syncThrow = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () => {
        throw new Error("sync boom");
      },
    });
    const asyncReject = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () => Promise.reject(new Error("async boom")),
    });
    const timedOut = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      timeoutMs: 20,
      birthdays: () => new Promise(() => undefined),
    });

    expect(syncThrow).toEqual({
      kind: "refused",
      reason: "Birthdays reader threw.",
    });
    expect(asyncReject).toEqual({
      kind: "refused",
      reason: "Birthdays reader threw.",
    });
    expect(timedOut).toEqual({
      kind: "refused",
      reason: "Birthdays reader timed out after 20ms.",
    });
  });

  test("fails closed with a fixed reason when reading a resolved row throws, from a getter or a Proxy trap", async () => {
    const leakedText = "Ada Mercer +61 400 111 222";
    const throwingGetterRow = {
      contactSource: "google-contacts",
      get date(): string {
        throw new Error(leakedText);
      },
    };
    const throwingTrapRows = new Proxy([], {
      get(_target, property) {
        if (property === "then") return undefined;
        throw new Error(leakedText);
      },
    });
    for (const rows of [[throwingGetterRow], throwingTrapRows]) {
      const outcome = await readBirthdaysForRecord({
        recordId: "alice",
        from,
        to,
        birthdays: () => Promise.resolve(rows),
      });
      expect(outcome).toEqual({
        kind: "refused",
        reason: "Birthdays reader returned rows that threw when read.",
      });
    }
  });

  test("timeoutMs sets the wait the reader gets: Infinity clamps to the longest timer, NaN or absent uses the 5 second default, and fractions truncate", async () => {
    const cases = [
      { timeoutMs: Number.POSITIVE_INFINITY, expected: 2_147_483_647 },
      { timeoutMs: 2_147_483_648, expected: 2_147_483_647 },
      { timeoutMs: 2_147_483_647, expected: 2_147_483_647 },
      { timeoutMs: Number.NaN, expected: 5_000 },
      { timeoutMs: undefined, expected: 5_000 },
      { timeoutMs: 20.9, expected: 20 },
      { timeoutMs: 1.9, expected: 1 },
      { timeoutMs: 1, expected: 1 },
      { timeoutMs: 0, expected: 1 },
      { timeoutMs: Number.NEGATIVE_INFINITY, expected: 1 },
    ];
    const waited: (number | undefined)[] = [];
    for (const { timeoutMs } of cases) {
      const outcome = await readBirthdaysForRecord({
        recordId: "alice",
        from,
        to,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        wait: (milliseconds) => {
          waited.push(milliseconds);
          return new Promise(() => undefined);
        },
        birthdays: () => Promise.resolve([]),
      });
      expect(outcome).toEqual({ kind: "ok", rows: [] });
    }
    expect(
      cases.map(({ timeoutMs }, index) => ({
        timeoutMs,
        waited: waited[index],
      })),
    ).toEqual(
      cases.map(({ timeoutMs, expected }) => ({ timeoutMs, waited: expected })),
    );
  });

  test("with the real timer an Infinity timeoutMs waits for a reader slower than one tick instead of overflowing to an early timeout", async () => {
    const outcome = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      timeoutMs: Number.POSITIVE_INFINITY,
      birthdays: () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve([]);
          }, 30);
        }),
    });
    expect(outcome).toEqual({ kind: "ok", rows: [] });
  });

  test("every generated timeoutMs gives the reader a whole wait between 1 ms and the longest timer", async () => {
    const generated = Array.from({ length: 200 }, (_, index) => {
      const scale = 10 ** ((index % 12) - 2);
      const sign = index % 3 === 0 ? -1 : 1;
      return sign * scale * (1.5 + ((index * 7919) % 97));
    });
    expect(
      generated.some((value) => value > 1 && !Number.isInteger(value)),
    ).toBe(true);
    expect(generated.some((value) => value > 2_147_483_647)).toBe(true);
    expect(generated.some((value) => value < 1)).toBe(true);
    const waited: number[] = [];
    for (const timeoutMs of generated) {
      await readBirthdaysForRecord({
        recordId: "alice",
        from,
        to,
        timeoutMs,
        wait: (milliseconds) => {
          waited.push(milliseconds);
          return new Promise(() => undefined);
        },
        birthdays: () => Promise.resolve([]),
      });
    }
    expect(waited).toHaveLength(generated.length);
    const outOfRange = generated
      .map((timeoutMs, index) => ({ timeoutMs, waited: waited[index] ?? 0 }))
      .filter(
        ({ waited: milliseconds }) =>
          !Number.isInteger(milliseconds) ||
          milliseconds < 1 ||
          milliseconds > 2_147_483_647,
      );
    expect(outOfRange).toEqual([]);
  });

  test("when the timeout fires the reader's signal aborts with a TimeoutError, it stops before its write, and the result says it timed out", async () => {
    const writes: string[] = [];
    let finishLookup: () => void = () => undefined;
    let readerDone: Promise<void> = Promise.resolve();
    let abortReason: unknown;
    const outcome = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      timeoutMs: 40,
      wait: () => Promise.resolve(),
      birthdays: (_recordId, _from, _to, { signal }) => {
        const lookup = new Promise<void>((resolve) => {
          finishLookup = resolve;
        });
        readerDone = lookup.then(() => {
          if (signal.aborted) return;
          writes.push("cache row");
        });
        signal.addEventListener("abort", () => {
          abortReason = signal.reason;
          finishLookup();
        });
        return readerDone.then(() => []);
      },
    });
    finishLookup();
    await readerDone;
    expect(outcome).toEqual({
      kind: "refused",
      reason: "Birthdays reader timed out after 40ms.",
    });
    expect(writes).toEqual([]);
    expect(abortReason).toBeInstanceOf(DOMException);
    expect(abortReason).toMatchObject({
      name: "TimeoutError",
      message: "Birthdays reader timed out after 40ms.",
    });
  });

  test("a reader that finishes before the timeout fires writes, answers and sees no abort", async () => {
    const writes: string[] = [];
    let seenSignal: AbortSignal | undefined;
    const outcome = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      wait: () => new Promise(() => undefined),
      birthdays: (_recordId, _from, _to, { signal }) => {
        seenSignal = signal;
        writes.push("cache row");
        return Promise.resolve([]);
      },
    });
    expect(outcome).toEqual({ kind: "ok", rows: [] });
    expect(writes).toEqual(["cache row"]);
    expect(seenSignal?.aborted).toBe(false);
  });

  test("the timer's signal is aborted once the read returns, whether the reader answered or the timeout fired, so no timer outlives the read", async () => {
    const timerSignals: AbortSignal[] = [];
    const answered = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      wait: (_milliseconds, signal) => {
        timerSignals.push(signal);
        return new Promise(() => undefined);
      },
      birthdays: () => Promise.resolve([]),
    });
    const timedOut = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      timeoutMs: 40,
      wait: (_milliseconds, signal) => {
        timerSignals.push(signal);
        return Promise.resolve();
      },
      birthdays: () => new Promise(() => undefined),
    });
    expect([answered.kind, timedOut.kind]).toEqual(["ok", "refused"]);
    expect(
      timerSignals.map((signal, index) => ({
        path: index === 0 ? "answered" : "timed out",
        aborted: signal.aborted,
      })),
    ).toEqual([
      { path: "answered", aborted: true },
      { path: "timed out", aborted: true },
    ]);
  });

  test("fails closed on invalid calendar date, invalid contactSource, invalid shape, and row cap overflow", async () => {
    const invalidDate = await readBirthdaysForRecord({
      recordId: "alice",
      from: mustLocalDay("2026-02-01"),
      to: mustLocalDay("2026-03-03"),
      birthdays: () =>
        Promise.resolve([{ date: "2026-02-29", contactSource: "contacts" }]),
    });
    const invalidSource = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () =>
        Promise.resolve([{ date: from, contactSource: "Google Contacts!" }]),
    });
    const invalidShape = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () => Promise.resolve(JSON.parse('"not-an-array"')),
    });
    const sixtyFiveRows = Array.from({ length: 65 }, () => ({
      date: from,
      contactSource: "contacts",
    }));
    const overflow = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () => Promise.resolve(sixtyFiveRows),
    });
    const sixtyFourRows = sixtyFiveRows.slice(0, 64);
    const atCap = await readBirthdaysForRecord({
      recordId: "alice",
      from,
      to,
      birthdays: () => Promise.resolve(sixtyFourRows),
    });

    const invalidRows = {
      kind: "refused",
      reason:
        "Birthdays reader returned invalid rows (expected an array of at most 64 entries with string date and contactSource).",
    } as const;
    expect(invalidDate).toEqual({
      kind: "refused",
      reason: "Birthdays reader row 1 has an invalid date.",
    });
    expect(invalidSource).toEqual({
      kind: "refused",
      reason: "Birthdays reader row 1 has an invalid contactSource.",
    });
    expect(invalidShape).toEqual(invalidRows);
    expect(overflow).toEqual(invalidRows);
    expect(atCap.kind === "ok" ? atCap.rows.length : -1).toBe(64);
  });

  test("property check across offsets -5..35 validates exact inclusive [0, 30] window", async () => {
    const offsets = Array.from({ length: 41 }, (_, index) => index - 5);
    const results = await Promise.all(
      offsets.map(async (offset) => {
        const candidate = shiftDay(from, offset);
        const outcome = await readBirthdaysForRecord({
          recordId: "alice",
          from,
          to,
          birthdays: () =>
            Promise.resolve([{ date: candidate, contactSource: "contacts" }]),
        });
        return { offset, kind: outcome.kind };
      }),
    );
    const expected: { offset: number; kind: "ok" | "refused" }[] = offsets.map(
      (offset) => ({
        offset,
        kind: offset >= 0 && offset <= 30 ? "ok" : "refused",
      }),
    );
    expect(results).toEqual(expected);
  });

  test("buildGeneratedBlocks includes day 0 and day 30 birthdays and excludes day -1 and day 31", () => {
    const today = mustLocalDay("2026-12-15");
    const built = buildGeneratedBlocks({
      recordId: "alice",
      now: new Date("2026-12-15T10:00:00.000Z"),
      timeZone: mustTimeZone("UTC"),
      noteLevel: "normal",
      allRecordRows: [],
      eligibleItems: [],
      scheduledSources: new Set(),
      cues: [],
      existingChapterKeys: new Set(),
      birthdays: [
        {
          date: shiftDay(today, -1),
          contactSource: mustContactSource("contacts"),
        },
        {
          date: shiftDay(today, 0),
          contactSource: mustContactSource("contacts"),
        },
        {
          date: shiftDay(today, 30),
          contactSource: mustContactSource("contacts"),
        },
        {
          date: shiftDay(today, 31),
          contactSource: mustContactSource("contacts"),
        },
      ],
      readThrough: {
        logRow: { kind: "none" },
        store: mustStoreArrival(0),
      },
    });
    expect(built.comingUp.plain).toContain("| 2026-12-15 | Birthday |");
    expect(built.comingUp.plain).toContain("| 2027-01-14 | Birthday |");
    expect(built.comingUp.plain).not.toContain("2026-12-14");
    expect(built.comingUp.plain).not.toContain("2027-01-15");
  });
});
