import { createHmac } from "node:crypto";
import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  batchContract,
  originKey,
  parseOriginKey,
} from "agent-wiki-core/ingestion";
import type {
  BatchFinding,
  IngestedItemV1,
  OriginKey,
  OriginKeyOptions,
  OriginKeyOutcome,
} from "agent-wiki-core/ingestion";
import type { BatchFindingKind } from "../src/ingestion/batch/findings/rules.ts";

const secret32 = new Uint8Array(32).fill(0x5a);
const secret31 = new Uint8Array(31).fill(0x5a);

function independentOriginKeyOracle(
  canonicalOrigin: string,
  secret: Uint8Array,
): string {
  const digest = createHmac("sha256", secret)
    .update(`origin:${canonicalOrigin}`, "utf8")
    .digest("hex");
  return `ok1_${digest}`;
}

describe("S1: originKey helper bounds, canonicalization, and oracle agreement", () => {
  test("originKey matches independent node:crypto HMAC-SHA-256 oracle and lowercases only URI scheme", () => {
    const upper = originKey({
      origin: "HTTPS://Example.ORG/Path/Case?Item=42",
      secret: secret32,
    });
    const lower = originKey({
      origin: "https://Example.ORG/Path/Case?Item=42",
      secret: secret32,
    });
    const differentCaseHost = originKey({
      origin: "https://example.org/Path/Case?Item=42",
      secret: secret32,
    });
    const customScheme = originKey({
      origin: "X-Custom+1.2:Opaque/ID-ABC",
      secret: secret32,
    });
    const noScheme = originKey({
      origin: "Opaque-Token/42",
      secret: secret32,
    });

    expect(upper.ok ? String(upper.key) : null).toBe(
      independentOriginKeyOracle(
        "https://Example.ORG/Path/Case?Item=42",
        secret32,
      ),
    );
    expect(lower).toEqual(upper);
    expect(differentCaseHost.ok).toBe(true);
    if (differentCaseHost.ok && upper.ok) {
      expect(differentCaseHost.key).not.toBe(upper.key);
    }
    expect(customScheme.ok ? String(customScheme.key) : null).toBe(
      independentOriginKeyOracle("x-custom+1.2:Opaque/ID-ABC", secret32),
    );
    expect(noScheme.ok ? String(noScheme.key) : null).toBe(
      independentOriginKeyOracle("Opaque-Token/42", secret32),
    );
  });

  test("originKey enforces exact secret length (31B refused, 32B accepted) and UTF-8 byte cap (2048B multibyte ok, 2049B refused)", () => {
    const shortSecret = originKey({
      origin: "https://example.org/item/1",
      secret: secret31,
    });
    expect(shortSecret).toEqual({ ok: false, unusable: "secret" });

    const exactSecret = originKey({
      origin: "https://example.org/item/1",
      secret: secret32,
    });
    expect(exactSecret.ok).toBe(true);

    const multibyteExact2048 = `u:${"é".repeat(1023)}`;
    expect(Buffer.byteLength(multibyteExact2048, "utf8")).toBe(2048);
    expect(originKey({ origin: multibyteExact2048, secret: secret32 }).ok).toBe(
      true,
    );

    const multibyteOver2049 = `${multibyteExact2048}a`;
    expect(Buffer.byteLength(multibyteOver2049, "utf8")).toBe(2049);
    expect(originKey({ origin: multibyteOver2049, secret: secret32 })).toEqual({
      ok: false,
      unusable: "origin",
    });

    const asciiExact2048 = "a".repeat(2048);
    expect(originKey({ origin: asciiExact2048, secret: secret32 }).ok).toBe(
      true,
    );
    expect(originKey({ origin: "a".repeat(2049), secret: secret32 })).toEqual({
      ok: false,
      unusable: "origin",
    });
  });

  test("originKey refuses blank origin, lone UTF-16 surrogate, control chars, and any whitespace", () => {
    const badOrigins: readonly [string, string][] = [
      ["empty", ""],
      ["space", "https://example.org/has space"],
      ["tab", "https://example.org/has\ttab"],
      ["newline", "https://example.org/has\nline"],
      ["nbsp", "https://example.org/has\u00a0space"],
      ["c0 control", "https://example.org/has\u0007bell"],
      ["del control", "https://example.org/has\u007fdel"],
      ["c1 control", "https://example.org/has\u0085nel"],
      ["lone high surrogate", "https://example.org/\ud800"],
      ["lone low surrogate", "https://example.org/\udc00"],
    ];
    for (const [label, origin] of badOrigins) {
      expect([label, originKey({ origin, secret: secret32 })]).toEqual([
        label,
        { ok: false, unusable: "origin" },
      ]);
    }
    expect(parseOriginKey("not-an-origin-key")).toBeNull();
    expect(parseOriginKey(`ok1_${"0".repeat(63)}`)).toBeNull();
    expect(parseOriginKey(`ok1_${"0".repeat(64)}`)).not.toBeNull();
  });

  test("public ingestion types expose OriginKey, undated-party, and optional IngestedItemV1.occurred", () => {
    expect(batchContract).toEqual({ version: 1, addition: 5 });
    expectTypeOf<"undated-party">().toExtend<BatchFindingKind>();
    expectTypeOf<"undated-party">().toExtend<BatchFinding["kind"]>();
    expectTypeOf<IngestedItemV1["occurred"]>().toEqualTypeOf<
      string | undefined
    >();
    expectTypeOf<OriginKeyOptions>().toEqualTypeOf<{
      readonly origin: string;
      readonly secret: Uint8Array;
    }>();
    expectTypeOf<OriginKeyOutcome>().toEqualTypeOf<
      | { readonly ok: true; readonly key: OriginKey }
      | { readonly ok: false; readonly unusable: "origin" | "secret" }
    >();
  });
});
