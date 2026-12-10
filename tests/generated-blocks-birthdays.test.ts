import { describe, expect, test } from "bun:test";
import { readBirthdaysForRecord } from "../src/relationship/generated-blocks/birthdays.ts";
import { buildGeneratedBlocks } from "../src/relationship/generated-blocks/rules.ts";
import { parseStoreArrival } from "../src/shared/generated-blocks/rules.ts";
import {
  type LocalDay,
  addLocalDays,
  parseLocalDay,
  parseTimeZoneName,
} from "../src/shared/local-day/rules.ts";
import { parseContactSourceName } from "../src/shared/generated-blocks/rules.ts";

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
    expect(refusedMinusOne.kind).toBe("refused");
    expect(refusedThirtyOne.kind).toBe("refused");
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

    expect(syncThrow.kind).toBe("refused");
    expect(asyncReject.kind).toBe("refused");
    expect(timedOut.kind).toBe("refused");
    if (timedOut.kind === "refused") {
      expect(timedOut.reason).toContain("timed out");
    }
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

    expect(invalidDate.kind).toBe("refused");
    expect(invalidSource.kind).toBe("refused");
    expect(invalidShape.kind).toBe("refused");
    expect(overflow.kind).toBe("refused");
    expect(atCap.kind).toBe("ok");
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
