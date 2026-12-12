import { describe, expect, test } from "bun:test";
import type { StoredChapterPlanItem } from "../src/relationship/chapter-plan/evidence-mix/rules.ts";
import { checkInOf } from "../src/relationship/rhythm-status/record-lists.ts";
import { parseLocalDay } from "../src/shared/local-day/rules.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";

const dayMilliseconds = 24 * 60 * 60 * 1000;
const firstItemAt = Date.parse("2026-05-11T10:00:00Z");
const itemCount = 600;

function counted(): {
  readonly items: readonly StoredChapterPlanItem[];
  readonly sourceReads: () => number;
} {
  let reads = 0;
  const items = Array.from(
    { length: itemCount },
    (_, index): StoredChapterPlanItem => ({
      arrival: index + 1,
      get source() {
        reads += 1;
        return "chat";
      },
      id: `m${String(index)}`,
      fingerprint: `f${String(index)}`,
      kind: "interaction",
      record: "person_not_filed",
      locator: `chat:m${String(index)}`,
      occurredMilliseconds: firstItemAt + index * 2 * dayMilliseconds,
      channel: "direct",
      text: null,
      refersTo: null,
      late: false,
    }),
  );
  return { items, sourceReads: () => reads };
}

function recordsOf(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    record: `person_r${String(index)}`,
    title: `Person ${String(index)}`,
    noteLevel: "normal" as const,
  }));
}

function walk(recordCount: number) {
  const today = parseLocalDay("2029-11-14");
  if (today === null) throw new Error("Expected a local day.");
  const { items, sourceReads } = counted();
  const checkIn = checkInOf({
    records: recordsOf(recordCount),
    eligibleItems: items,
    reflectionSource: "reflection",
    rows: [],
    scheduledSources: new Set(["calendar"]),
    kinds: exampleDeclarationsOracle.kinds,
    now: new Date("2029-11-14T12:00:00Z"),
    today,
    timeZone: "UTC",
  });
  return { checkIn, sourceReads: sourceReads() };
}

describe("rhythm status checkIn walk", () => {
  test("the walk reads each eligible item as often with twenty records as with one, so the items are not repeated per record", () => {
    const one = walk(1);
    const twenty = walk(20);
    expect(one.sourceReads).toBeGreaterThan(itemCount);
    expect(twenty.sourceReads).toBe(one.sourceReads);
    expect(twenty.checkIn).toEqual(one.checkIn);
  });
});
