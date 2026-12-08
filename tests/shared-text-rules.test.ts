import { describe, expect, test } from "bun:test";
import {
  formatBoundedFindingsRefusal,
  hasControlCharacter,
  routeFromCommandIdentity,
  singleLine,
  textOrder,
} from "../src/shared/text/rules.ts";

const orderingSampleStrings: readonly string[] = [
  "",
  "A",
  "B",
  "a",
  "aa",
  "ab",
  "b",
  "z",
  "0",
  "9",
  "a/b",
  "a-b",
  "a_b",
  "\u00e9",
  "\u2603",
];

describe("shared text rules", () => {
  test("textOrder satisfies strict weak ordering across generated pairs and triples", () => {
    for (const a of orderingSampleStrings) {
      expect(textOrder(a, a)).toBe(0);
      for (const b of orderingSampleStrings) {
        const ab = textOrder(a, b);
        const ba = textOrder(b, a);
        expect(ab).toBe(ba === 0 ? 0 : -ba);
        expect([-1, 0, 1]).toContain(ab);
        for (const c of orderingSampleStrings) {
          if (ab <= 0 && textOrder(b, c) <= 0) {
            expect(textOrder(a, c)).toBeLessThanOrEqual(0);
          }
        }
      }
    }
  });

  test("hasControlCharacter classifies every ASCII code point 0x00..0x7f accurately", () => {
    for (let code = 0; code <= 0x7f; code += 1) {
      const expected = code <= 0x1f || code === 0x7f;
      expect(hasControlCharacter(`ok${String.fromCharCode(code)}ok`)).toBe(
        expected,
      );
    }
    expect(hasControlCharacter("clean UTF-8 text \u00e9")).toBe(false);
  });

  test("routeFromCommandIdentity strips the CLI prefix and joins segments with spaces", () => {
    expect(routeFromCommandIdentity("wiki.chapter.apply")).toBe(
      "chapter apply",
    );
    expect(routeFromCommandIdentity("my-wiki.ingestion-batch.push")).toBe(
      "ingestion-batch push",
    );
    expect(routeFromCommandIdentity("standalone")).toBe("standalone");
  });

  test("singleLine collapses whitespace runs and trims ends", () => {
    expect(singleLine("  first\n\t second   third \r\n")).toBe(
      "first second third",
    );
  });

  test("formatBoundedFindingsRefusal never exceeds maxCharacters when at least one part fits", () => {
    const suffix = ". Repair: fix every finding.";
    for (const count of [1, 3, 10, 40]) {
      const parts = Array.from(
        { length: count },
        (_, index) => `items.${String(index)} (shape)`,
      );
      for (const maxCharacters of [120, 240, 1800]) {
        const formatted = formatBoundedFindingsRefusal({
          prefix: "Refused: ",
          parts,
          maxCharacters,
          fullSuffix: suffix,
          truncatedSuffix: suffix,
        });
        expect(formatted).toContain("Repair:");
        if (!formatted.startsWith("Refused: and ")) {
          expect(formatted.length).toBeLessThanOrEqual(maxCharacters);
        }
      }
    }
  });
});
