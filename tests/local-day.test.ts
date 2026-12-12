import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { firstInstantOfLocalDay, localDayOf } from "agent-wiki-core/notes";
import { parseJson, readObject } from "./support/json.ts";
import { root } from "./support/wiki.ts";

function addDaysUtc(isoDay: string, delta: number): string {
  const date = new Date(`${isoDay}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

describe("spec D check 1: public surface and local-day helpers on ./notes", () => {
  test("recorded-surface.json lists localDayOf and firstInstantOfLocalDay on ./notes and no relationship export entry", () => {
    const surface = readObject(
      parseJson(
        readFileSync(join(root, "recorded-surface.json"), "utf8"),
        "recorded-surface.json",
      ),
      "recorded-surface.json",
      (record) => record,
    );
    const exportsRecord = readObject(
      surface["exports"],
      "recorded-surface.json.exports",
      (record) => record,
    );
    expect(Object.keys(exportsRecord)).not.toContain("./relationship");

    const notesExports = readObject(
      exportsRecord["./notes"],
      "recorded-surface.json.exports['./notes']",
      (record) => record,
    );
    expect(notesExports["localDayOf"]).toBe("value");
    expect(notesExports["firstInstantOfLocalDay"]).toBe("value");
  });

  test("localDayOf and firstInstantOfLocalDay match independent instants across zones and DST transitions", () => {
    const cases: readonly {
      readonly name: string;
      readonly localDay: string;
      readonly timeZone: string;
      readonly expectedFirstInstantIso: string;
    }[] = [
      {
        name: "UTC regular day",
        localDay: "2026-05-15",
        timeZone: "UTC",
        expectedFirstInstantIso: "2026-05-15T00:00:00.000Z",
      },
      {
        name: "Europe/Lisbon summer time (UTC+1)",
        localDay: "2026-05-15",
        timeZone: "Europe/Lisbon",
        expectedFirstInstantIso: "2026-05-14T23:00:00.000Z",
      },
      {
        name: "Europe/Lisbon winter time (UTC+0)",
        localDay: "2026-01-15",
        timeZone: "Europe/Lisbon",
        expectedFirstInstantIso: "2026-01-15T00:00:00.000Z",
      },
      {
        name: "Australia/Sydney daylight time (UTC+11)",
        localDay: "2026-11-02",
        timeZone: "Australia/Sydney",
        expectedFirstInstantIso: "2026-11-01T13:00:00.000Z",
      },
      {
        name: "Australia/Sydney standard time (UTC+10)",
        localDay: "2026-06-01",
        timeZone: "Australia/Sydney",
        expectedFirstInstantIso: "2026-05-31T14:00:00.000Z",
      },
      {
        name: "America/New_York daylight time (UTC-4)",
        localDay: "2026-07-04",
        timeZone: "America/New_York",
        expectedFirstInstantIso: "2026-07-04T04:00:00.000Z",
      },
      {
        name: "America/Havana midnight spring-forward (00:00 skipped to 01:00)",
        localDay: "2026-03-08",
        timeZone: "America/Havana",
        expectedFirstInstantIso: "2026-03-08T05:00:00.000Z",
      },
      {
        name: "America/Havana fall-back day (starts at 00:00 CDT)",
        localDay: "2026-11-01",
        timeZone: "America/Havana",
        expectedFirstInstantIso: "2026-11-01T04:00:00.000Z",
      },
      {
        name: "Asia/Kolkata half-hour offset (UTC+5:30)",
        localDay: "2026-05-15",
        timeZone: "Asia/Kolkata",
        expectedFirstInstantIso: "2026-05-14T18:30:00.000Z",
      },
      {
        name: "Pacific/Kiritimati far-east offset (UTC+14)",
        localDay: "2026-05-15",
        timeZone: "Pacific/Kiritimati",
        expectedFirstInstantIso: "2026-05-14T10:00:00.000Z",
      },
      {
        name: "Pacific/Pago_Pago far-west offset (UTC-11)",
        localDay: "2026-05-15",
        timeZone: "Pacific/Pago_Pago",
        expectedFirstInstantIso: "2026-05-15T11:00:00.000Z",
      },
    ];

    for (const entry of cases) {
      const first = firstInstantOfLocalDay(entry.localDay, entry.timeZone);
      expect(first.toISOString(), entry.name).toBe(
        entry.expectedFirstInstantIso,
      );
      expect<string>(
        localDayOf(first, entry.timeZone),
        `${entry.name} Date`,
      ).toBe(entry.localDay);
      expect<string>(
        localDayOf(first.toISOString(), entry.timeZone),
        `${entry.name} ISO string`,
      ).toBe(entry.localDay);
      expect<string>(
        localDayOf(first.getTime(), entry.timeZone),
        `${entry.name} epoch ms`,
      ).toBe(entry.localDay);
      expect<string>(
        localDayOf(new Date(first.getTime() - 1), entry.timeZone),
        `${entry.name} one ms before`,
      ).toBe(addDaysUtc(entry.localDay, -1));
    }
  });

  test("localDayOf pads four-digit years for valid instants before year 1000", () => {
    const cases: readonly {
      readonly name: string;
      readonly instant: string;
      readonly timeZone: string;
      readonly expectedDay: string;
    }[] = [
      {
        name: "year 99 in UTC",
        instant: "0099-01-01T00:00:00Z",
        timeZone: "UTC",
        expectedDay: "0099-01-01",
      },
      {
        name: "year 26 in UTC",
        instant: "0026-03-01T00:00:00Z",
        timeZone: "UTC",
        expectedDay: "0026-03-01",
      },
      {
        name: "year 1 in UTC",
        instant: "0001-01-01T00:00:00Z",
        timeZone: "UTC",
        expectedDay: "0001-01-01",
      },
      {
        name: "year 99 UTC midnight in America/Los_Angeles (LMT GMT-07:52:58)",
        instant: "0099-01-01T00:00:00Z",
        timeZone: "America/Los_Angeles",
        expectedDay: "0098-12-31",
      },
    ];

    for (const entry of cases) {
      expect<string>(
        localDayOf(entry.instant, entry.timeZone),
        `${entry.name} ISO string`,
      ).toBe(entry.expectedDay);
      expect<string>(
        localDayOf(new Date(entry.instant), entry.timeZone),
        `${entry.name} Date`,
      ).toBe(entry.expectedDay);
    }
  });

  test("generated matrix across zones and calendar boundaries preserves local-day boundary invariants", () => {
    const zones = [
      "UTC",
      "Europe/Lisbon",
      "Australia/Sydney",
      "Australia/Lord_Howe",
      "America/New_York",
      "America/Havana",
      "Asia/Kolkata",
      "Pacific/Chatham",
      "Pacific/Kiritimati",
      "Pacific/Pago_Pago",
    ] as const;
    const days = [
      "2024-02-29",
      "2025-12-31",
      "2026-01-01",
      "2026-03-08",
      "2026-03-29",
      "2026-04-05",
      "2026-10-04",
      "2026-10-25",
      "2026-11-01",
    ] as const;

    for (const timeZone of zones) {
      for (const day of days) {
        const start = firstInstantOfLocalDay(day, timeZone);
        const nextDay = addDaysUtc(day, 1);
        const previousDay = addDaysUtc(day, -1);
        const nextStart = firstInstantOfLocalDay(nextDay, timeZone);

        expect<string>(
          localDayOf(start, timeZone),
          `${timeZone} ${day} start`,
        ).toBe(day);
        expect<string>(
          localDayOf(new Date(start.getTime() - 1), timeZone),
          `${timeZone} ${day} -1ms`,
        ).toBe(previousDay);
        expect<string>(
          localDayOf(new Date(start.getTime() - 60_000), timeZone),
          `${timeZone} ${day} -1min`,
        ).toBe(previousDay);
        expect<string>(
          localDayOf(new Date(start.getTime() + 60_000), timeZone),
          `${timeZone} ${day} +1min`,
        ).toBe(day);

        const dayDurationMinutes =
          (nextStart.getTime() - start.getTime()) / 60_000;
        const durationLabel = `${timeZone} ${day} duration=${String(dayDurationMinutes)}m`;
        expect(dayDurationMinutes, durationLabel).toBeGreaterThanOrEqual(
          23 * 60,
        );
        expect(dayDurationMinutes, durationLabel).toBeLessThanOrEqual(25 * 60);
      }
    }
  });

  test("localDayOf and firstInstantOfLocalDay refuse invalid zones, invalid instants and invalid local days", () => {
    const invalidZones = ["", "+01:00", "-05:00", "EST", "GMT", "Mars/Olympus"];
    for (const zone of invalidZones) {
      expect(
        () => localDayOf(new Date("2026-05-15T12:00:00Z"), zone),
        `localDayOf invalid zone ${zone}`,
      ).toThrow(/timeZone|time zone.*Repair:/is);
      expect(
        () => firstInstantOfLocalDay("2026-05-15", zone),
        `firstInstantOfLocalDay invalid zone ${zone}`,
      ).toThrow(/timeZone|time zone.*Repair:/is);
    }

    const invalidInstants: readonly (Date | number | string)[] = [
      new Date("invalid"),
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "not-an-instant",
    ];
    for (const instant of invalidInstants) {
      expect(
        () => localDayOf(instant, "UTC"),
        `invalid instant ${String(instant)}`,
      ).toThrow(/instant.*Repair:/is);
    }

    const invalidDays = [
      "",
      "2026-02-29",
      "2026-02-30",
      "2026-5-15",
      "2026-13-01",
    ];
    for (const day of invalidDays) {
      expect(
        () => firstInstantOfLocalDay(day, "UTC"),
        `invalid local day ${day}`,
      ).toThrow(/local day.*Repair:/is);
    }
  });
});
