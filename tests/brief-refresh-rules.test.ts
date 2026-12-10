import { describe, expect, test } from "bun:test";
import {
  oneLineFinding,
  ownerNoteWhatOf,
  planRescueBlock,
} from "../src/relationship/brief-refresh/rules.ts";
import { rescueCaptureIdFor } from "../src/relationship/reflection/rules.ts";
import { parseLogRowSummaryText } from "../src/relationship/weekly-log/rules.ts";

const weeklyLogControlCharacters = [
  ...Array.from({ length: 0x20 }, (_, code) => code),
  ...Array.from({ length: 0x21 }, (_, offset) => 0x7f + offset),
].map((code) => String.fromCharCode(code));

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const linePool = ["- a", "- b", "- c", "| 1 | x |", "- **Next:** soon"];

function randomLines(next: () => number): string[] {
  const count = Math.floor(next() * 5);
  return Array.from(
    { length: count },
    () => linePool[Math.floor(next() * linePool.length)] ?? "- a",
  );
}

function extraLinesOracle(
  existing: readonly string[],
  rebuilt: readonly string[],
): string[] {
  const remaining = [...rebuilt];
  return existing.filter((line) => {
    const at = remaining.indexOf(line);
    if (at < 0) return true;
    remaining.splice(at, 1);
    return false;
  });
}

function block(lines: readonly string[]): string {
  return ["### The story so far", "", ...lines].join("\n");
}

describe("planRescueBlock", () => {
  test("keeps exactly the lines the hand added, for 500 seeded pairs", () => {
    const next = seededRandom(402);
    for (let round = 0; round < 500; round += 1) {
      const existing = randomLines(next);
      const rebuilt = randomLines(next);
      const plan = planRescueBlock({
        existingPlain: block(existing),
        rebuiltPlain: block(rebuilt),
        maxCharacters: 2000,
      });
      const added = extraLinesOracle(existing, rebuilt);
      const removed = extraLinesOracle(rebuilt, existing);
      const expected =
        added.length > 0
          ? { kind: "capture-and-append", keptLines: added }
          : removed.length > 0
            ? { kind: "only-removed" }
            : { kind: "clean" };
      expect<unknown>(plan).toEqual(expected);
    }
  });

  test("the reflection limit is inclusive and counts characters, not bytes", () => {
    const atLimit = `- ${"é".repeat(8)}`;
    const plan = (maxCharacters: number) =>
      planRescueBlock({
        existingPlain: block([atLimit]),
        rebuiltPlain: block([]),
        maxCharacters,
      });
    expect(plan(10)).toEqual({
      kind: "capture-and-append",
      keptLines: [atLimit],
    });
    expect(plan(9)).toEqual({ kind: "over-limit", characters: 10 });
  });

  test("a hand-edited heading line is kept, alone or with added lines, and an unchanged heading is not", () => {
    const edited = "### Call Ada about the invoice";
    const plan = (existingLines: readonly string[]) =>
      planRescueBlock({
        existingPlain: [edited, "", ...existingLines].join("\n"),
        rebuiltPlain: block(["- a"]),
        maxCharacters: 2000,
      });
    expect(plan(["- a"])).toEqual({
      kind: "capture-and-append",
      keptLines: [edited],
    });
    expect(plan(["- a", "- b"])).toEqual({
      kind: "capture-and-append",
      keptLines: [edited, "- b"],
    });
    expect(plan([])).toEqual({
      kind: "capture-and-append",
      keptLines: [edited],
    });
    expect(
      planRescueBlock({
        existingPlain: block(["- a"]),
        rebuiltPlain: block(["- a"]),
        maxCharacters: 2000,
      }),
    ).toEqual({ kind: "clean" });
  });

  test("a block the surface cannot read as plain form is unreadable", () => {
    expect(
      planRescueBlock({
        existingPlain: null,
        rebuiltPlain: block(["- a"]),
        maxCharacters: 2000,
      }),
    ).toEqual({ kind: "unreadable-plain" });
  });
});

describe("rescue capture ID and finding line", () => {
  test("the capture ID is a stable UUID v8 that changes with record, heading or lines", () => {
    const base = {
      recordId: "person_ada",
      heading: "The story so far",
      keptLines: ["- a"],
    };
    const id = rescueCaptureIdFor(base);
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(rescueCaptureIdFor({ ...base })).toBe(id);
    const variants = [
      rescueCaptureIdFor({ ...base, recordId: "person_bea" }),
      rescueCaptureIdFor({ ...base, heading: "Coming up" }),
      rescueCaptureIdFor({ ...base, keptLines: ["- a", "- b"] }),
    ];
    expect(new Set([id, ...variants]).size).toBe(4);
  });

  test("a finding is one line of at most 120 characters", () => {
    expect(oneLineFinding("short\nsecond")).toBe("short");
    expect(oneLineFinding("x".repeat(120))).toBe("x".repeat(120));
    expect(oneLineFinding("x".repeat(121))).toBe(`${"x".repeat(117)}...`);
  });

  test("the owner-note summary names the heading whole up to the 200-character log limit, and shortens a longer one", () => {
    const prefix = "Kept from a hand edit to ";
    const fits = "h".repeat(200 - prefix.length - 1);
    expect(ownerNoteWhatOf(fits)).toBe(`${prefix}${fits}.`);
    expect([...ownerNoteWhatOf(fits)]).toHaveLength(200);
    const long = "é".repeat(190);
    const what = ownerNoteWhatOf(long);
    expect([...what]).toHaveLength(200);
    expect(what).toBe(`${prefix}${"é".repeat(171)}....`);
    expect(ownerNoteWhatOf("The story so far")).toBe(
      "Kept from a hand edit to The story so far.",
    );
  });

  test("a control character in a brief heading becomes a space in the owner-note summary, so the weekly log accepts the row", () => {
    expect(weeklyLogControlCharacters).toHaveLength(65);
    for (const control of weeklyLogControlCharacters) {
      const what = ownerNoteWhatOf(`Story${control}so far`);
      expect(what).toBe("Kept from a hand edit to Story so far.");
      expect(parseLogRowSummaryText(what)).not.toBeNull();
    }
    const long = ownerNoteWhatOf(`${"é".repeat(100)}\t${"é".repeat(89)}`);
    expect(long).toBe(
      `Kept from a hand edit to ${"é".repeat(100)} ${"é".repeat(70)}....`,
    );
    expect(parseLogRowSummaryText(long)).not.toBeNull();
  });

  test("a Repair on a later line of a refusal joins the cause on the one-line finding", () => {
    expect(
      oneLineFinding(
        "Record is private.\nRepair: move the note out of the private folder.",
      ),
    ).toBe(
      "Record is private. Repair: move the note out of the private folder.",
    );
    expect(
      oneLineFinding("Record is private.\r\nRepair: run state report."),
    ).toBe("Record is private. Repair: run state report.");
    expect(
      oneLineFinding("Record is private.\rRepair: run state report."),
    ).toBe("Record is private. Repair: run state report.");
    const longCause = `${"c".repeat(130)}.`;
    expect(
      oneLineFinding(`${longCause}\nRepair: run brief refresh again.`),
    ).toBe(`${longCause} Repair: run brief refresh again.`);
    expect(oneLineFinding("Cause.\nsecond\n  Repair: run it.\nthird")).toBe(
      "Cause. Repair: run it.",
    );
  });

  test("a finding over 120 characters that names a Repair is kept whole on its one line", () => {
    const refusal = `${"c".repeat(100)}. Repair: run brief refresh --record person_ada --rescue.`;
    expect(oneLineFinding(`${refusal}\nsecond`)).toBe(refusal);
    expect(oneLineFinding(`${"c".repeat(130)} Repair:`)).toBe(
      `${"c".repeat(117)}...`,
    );
    const short = "Short cause. Repair: run brief refresh again.";
    expect(oneLineFinding(short)).toBe(short);
  });
});
