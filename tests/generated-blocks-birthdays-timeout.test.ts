import { describe, expect, test } from "bun:test";
import { readBirthdaysForRecord } from "../src/relationship/generated-blocks/birthdays.ts";
import {
  type LocalDay,
  addLocalDays,
  parseLocalDay,
} from "../src/shared/local-day/rules.ts";

function mustLocalDay(raw: string): LocalDay {
  const parsed = parseLocalDay(raw);
  if (parsed === null) throw new Error(`Invalid test LocalDay: ${raw}`);
  return parsed;
}

function shiftDay(day: LocalDay, offsetDays: number): LocalDay {
  return mustLocalDay(addLocalDays(day, offsetDays));
}

describe("readBirthdaysForRecord timeout", () => {
  const from = mustLocalDay("2026-06-01");
  const to = shiftDay(from, 30);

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
});
