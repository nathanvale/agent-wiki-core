import { describe, expect, test } from "bun:test";
import { readBirthdaysForRecord } from "../src/relationship/generated-blocks/birthdays.ts";
import { parseLocalDay } from "../src/shared/local-day/rules.ts";
import { fixtureBirthdaysReader } from "./fixtures/relationship-settings.ts";

function day(text: string) {
  const parsed = parseLocalDay(text);
  if (parsed === null) throw new Error(`Expected a local day: ${text}`);
  return parsed;
}

function readWith(raw: string) {
  return readBirthdaysForRecord({
    birthdays: fixtureBirthdaysReader(raw),
    recordId: "person_ada",
    from: day("2026-05-15"),
    to: day("2026-06-14"),
  });
}

describe("the fixture birthdays reader", () => {
  test("answers only the rows inside the window it is asked for", async () => {
    const raw = JSON.stringify({
      rows: [
        { date: "2026-06-04", contactSource: "google" },
        { date: "2026-06-24", contactSource: "google" },
      ],
    });
    expect<unknown>(await readWith(raw)).toEqual({
      kind: "ok",
      rows: [{ date: "2026-06-04", contactSource: "google" }],
    });
  });

  test("a row whose date is not a date still reaches the reader's validator, which refuses it", async () => {
    const raw = JSON.stringify({
      rows: [{ date: "not-a-date", contactSource: "google" }],
    });
    expect<unknown>(await readWith(raw)).toEqual({
      kind: "refused",
      reason: "Birthdays reader row 1 has an invalid date.",
    });
  });

  test("failsFor that is not an array is refused with a Repair", () => {
    expect(() =>
      fixtureBirthdaysReader(
        JSON.stringify({ rows: [], failsFor: "person_ada" }),
      ),
    ).toThrow(
      'Expected "failsFor" to be an array of record IDs in FIXTURE_WIKI_BIRTHDAYS. Repair: set FIXTURE_WIKI_BIRTHDAYS.failsFor to an array of record ID strings.',
    );
  });
});
