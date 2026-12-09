import { describe, expect, test } from "bun:test";
import { detectorSpansFor } from "../src/relationship/pattern/decisions/rules.ts";
import { readSharedKinds } from "../src/relationship/pattern/shared-kinds/read.ts";
import {
  makeSharedKindLogLine,
  parseSharedKindLogRows,
} from "./support/shared-kinds.ts";

describe("readSharedKinds cross-record read", () => {
  test("reads each candidate other record at most once across multiple shared kinds and redacts contact values", async () => {
    const spans = detectorSpansFor({
      approvedChapters: [
        {
          chapterKey: "2025-01",
          window: {
            firstLocalDate: "2025-01-01",
            lastLocalDate: "2025-03-31",
          },
          readThrough: null,
        },
        {
          chapterKey: "2025-07",
          window: {
            firstLocalDate: "2025-07-01",
            lastLocalDate: "2025-09-30",
          },
          readThrough: null,
        },
      ],
      openWindow: {
        firstLocalDate: "2025-10-01",
        lastLocalDate: "2025-12-31",
      },
    });
    const rows = parseSharedKindLogRows([
      makeSharedKindLogLine({
        id: "L1",
        date: "2025-01-12",
        record: "person_bea",
        kind: "conflict",
        what: "Disagreement via bea@example.org.",
        evidence: "chat:1",
      }),
      makeSharedKindLogLine({
        id: "L2",
        date: "2025-07-12",
        record: "person_bea",
        kind: "conflict",
        what: "Second disagreement.",
        evidence: "chat:2",
      }),
      makeSharedKindLogLine({
        id: "L3",
        date: "2025-01-15",
        record: "person_bea",
        kind: "repair",
        what: "Repaired on +351 912 345 678.",
        evidence: "chat:3",
      }),
      makeSharedKindLogLine({
        id: "L4",
        date: "2025-07-15",
        record: "person_bea",
        kind: "repair",
        what: "Followed up calmly.",
        evidence: "chat:4",
      }),
      makeSharedKindLogLine({
        id: "L5",
        date: "2025-01-20",
        record: "person_refused",
        kind: "conflict",
        what: "Should be silently omitted.",
        evidence: "chat:5",
      }),
      makeSharedKindLogLine({
        id: "L6",
        date: "2025-07-20",
        record: "person_refused",
        kind: "conflict",
        what: "Should also be silently omitted.",
        evidence: "chat:6",
      }),
    ]);

    const readCounts = new Map<string, number>();
    const result = await readSharedKinds({
      targetRecordId: "person_ada",
      targetNoteLevel: "normal",
      targetCandidateKinds: ["repair", "conflict", "health"],
      weeklyLogRows: rows,
      readOtherRecordState: (recordId) => {
        readCounts.set(recordId, (readCounts.get(recordId) ?? 0) + 1);
        if (recordId === "person_refused") {
          return Promise.resolve({ kind: "refused" as const });
        }
        return Promise.resolve({
          kind: "readable" as const,
          noteLevel: "normal" as const,
          spans,
        });
      },
    });

    expect(readCounts.get("person_bea")).toBe(1);
    expect(readCounts.get("person_refused")).toBe(1);
    expect(result.map((entry) => entry.kind)).toEqual(["conflict", "repair"]);
    expect(result[0]?.records[0]?.sightings[0]?.what).toBe(
      "Disagreement via [redacted-email].",
    );
    expect(result[1]?.records[0]?.sightings[0]?.what).toBe(
      "Repaired on [redacted-phone].",
    );
  });
});
