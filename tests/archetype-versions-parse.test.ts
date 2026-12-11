import { describe, expect, test } from "bun:test";
import { parseArchetypeVersions } from "../src/relationship/section/provenance/fields/rules.ts";

describe("parseArchetypeVersions", () => {
  test("parseArchetypeVersions accepts valid name@version lists", () => {
    expect(parseArchetypeVersions("alpha@1")).toEqual({
      kind: "ok",
      entries: [{ name: "alpha", version: 1 }],
    });
    expect(parseArchetypeVersions("alpha@1, beta-role@12")).toEqual({
      kind: "ok",
      entries: [
        { name: "alpha", version: 1 },
        { name: "beta-role", version: 12 },
      ],
    });
  });

  test("parseArchetypeVersions names the one guard that refuses each value", () => {
    const refusedValues = [
      { value: "", refusal: "empty" },
      { value: " alpha@1", refusal: "padded" },
      { value: "alpha@1 ", refusal: "padded" },
      { value: "alpha@0", refusal: "entry-shape" },
      { value: "alpha@-1", refusal: "entry-shape" },
      { value: "alpha@01", refusal: "entry-shape" },
      { value: "alpha@1.5", refusal: "entry-shape" },
      { value: "alpha@1,beta@2", refusal: "entry-shape" },
      { value: "alpha", refusal: "entry-shape" },
      { value: "alpha@1@2", refusal: "entry-shape" },
      { value: "Alpha@1", refusal: "source-name" },
      { value: "alpha@1, alpha@2", refusal: "repeated-name" },
      { value: "alpha@9007199254740993", refusal: "unsafe-version" },
    ] as const;
    for (const { value, refusal } of refusedValues) {
      expect(parseArchetypeVersions(value), `value: "${value}"`).toEqual({
        kind: "refused",
        refusal,
      });
    }
  });

  test("parseArchetypeVersions keeps every safe version and refuses every unsafe one", () => {
    const largestSafe = BigInt(Number.MAX_SAFE_INTEGER);
    const safeVersions = [1n, 2n, largestSafe - 1n, largestSafe];
    for (let power = 1n; power <= 52n; power += 1n) {
      safeVersions.push(2n ** power - 1n, 2n ** power + 1n);
    }
    for (const version of safeVersions) {
      const text = version.toString();
      expect(parseArchetypeVersions(`alpha@${text}`), text).toEqual({
        kind: "ok",
        entries: [{ name: "alpha", version: Number(text) }],
      });
    }

    const unsafeVersions = [largestSafe + 1n, largestSafe + 2n];
    for (let power = 16n; power <= 400n; power += 32n) {
      unsafeVersions.push(10n ** power);
    }
    for (const version of unsafeVersions) {
      const text = version.toString();
      expect(parseArchetypeVersions(`alpha@${text}`), text).toEqual({
        kind: "refused",
        refusal: "unsafe-version",
      });
    }
  });
});
