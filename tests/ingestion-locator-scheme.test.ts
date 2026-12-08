import { describe, expect, expectTypeOf, test } from "bun:test";
import { rmSync } from "node:fs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import { stateReportIdentity, wikiCoreFor } from "agent-wiki-core/commands";
import {
  batchContract,
  checkBatch,
  opaqueBytes,
  opaqueCode,
} from "agent-wiki-core/ingestion";
import type {
  BatchFinding,
  IngestionDeclarations,
  OpaqueBytesOutcome,
  OpaqueCode,
  OpaqueCodeOutcome,
  OriginalOutcome,
  OriginalResolver,
} from "agent-wiki-core/ingestion";
import { contactValues } from "agent-wiki-core/notes";
import {
  chatBatch,
  chatItem,
  exampleDeclarationsOracle,
  fixtureNames,
  readFixture,
} from "./support/ingestion.ts";
import { testFolder } from "./support/test-folder.ts";

type KnownBatchFindingKindFromPublic = BatchFinding["kind"] extends infer Kind
  ? Kind extends string
    ? string extends Kind
      ? never
      : Kind
    : never
  : never;

const schemeDeclarations: IngestionDeclarations = {
  ...exampleDeclarationsOracle,
  sources: {
    ...exampleDeclarationsOracle.sources,
    chat: {
      channels: ["direct", "group"],
      countName: { one: "text", many: "texts" },
      locator: { identity: "source-id", versions: [1, 2] },
    },
  },
};

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function nextUint32(state: number): number {
  let value = state | 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  return value >>> 0;
}

function deterministicBytes(length: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = seed === 0 ? 1 : seed;
  for (let index = 0; index < length; index += 1) {
    state = nextUint32(state);
    bytes[index] = state & 255;
  }
  return bytes;
}

describe("spec R ticket 1: public contract types on ./ingestion", () => {
  test("locator is optional on source declarations, versions requires non-empty tuple, and BatchFinding includes locator-scheme", () => {
    const withoutScheme: IngestionDeclarations = {
      sources: { chat: { channels: ["direct"] } },
      kinds: { interaction: { text: false } },
      families: ["person"],
    };
    const withContentScheme: IngestionDeclarations = {
      sources: {
        audio: {
          channels: [],
          locator: { identity: "content", versions: [1] },
        },
      },
      kinds: { interaction: { text: false } },
      families: ["person"],
    };
    type SourceLocator = NonNullable<
      IngestionDeclarations["sources"][string]["locator"]
    >;
    expect(withoutScheme.sources["chat"]?.locator).toBeUndefined();
    expect(withContentScheme.sources["audio"]?.locator?.identity).toBe(
      "content",
    );
    expectTypeOf<readonly []>().not.toExtend<SourceLocator["versions"]>();
    expectTypeOf<readonly [1]>().toExtend<SourceLocator["versions"]>();
    expectTypeOf<"locator-scheme">().toExtend<BatchFinding["kind"]>();
    expectTypeOf<"locator-scheme">().toExtend<KnownBatchFindingKindFromPublic>();
  });

  test("OpaqueCode is branded and OriginalResolver returns Promise<OriginalOutcome>", () => {
    expectTypeOf<string>().not.toExtend<OpaqueCode>();
    expectTypeOf<OpaqueCode>().toExtend<string>();

    const foundOutcome: OriginalOutcome = { status: "found", text: "hello" };
    const notFoundOutcome: OriginalOutcome = { status: "not-found" };
    const unavailableOutcome: OriginalOutcome = { status: "unavailable" };
    const versionUnknownOutcome: OriginalOutcome = {
      status: "version-unknown",
    };
    const resolver: OriginalResolver = async () =>
      Promise.resolve(foundOutcome);
    expectTypeOf(resolver).toEqualTypeOf<
      (locator: string) => Promise<OriginalOutcome>
    >();
    expect([
      foundOutcome.status,
      notFoundOutcome.status,
      unavailableOutcome.status,
      versionUnknownOutcome.status,
    ]).toEqual(["found", "not-found", "unavailable", "version-unknown"]);
    expectTypeOf<OpaqueCodeOutcome>().toExtend<
      | { readonly ok: true; readonly code: OpaqueCode }
      | { readonly ok: false; readonly reason: "over-limit" }
    >();
    expectTypeOf<OpaqueBytesOutcome>().toExtend<
      | { readonly ok: true; readonly bytes: Uint8Array }
      | {
          readonly ok: false;
          readonly reason:
            | "prefix"
            | "alphabet"
            | "remainder"
            | "non-canonical"
            | "over-limit";
        }
    >();
  });
});

describe("spec R ticket 1: opaqueCode and opaqueBytes codecs", () => {
  const goldenVectors: readonly (readonly [string, Uint8Array, string])[] = [
    ["empty bytes", utf8(""), "b"],
    ["RFC 4648 f", utf8("f"), "bmy"],
    ["RFC 4648 fo", utf8("fo"), "bmzxq"],
    ["RFC 4648 foo", utf8("foo"), "bmzxw6"],
    ["RFC 4648 foob", utf8("foob"), "bmzxw6yq"],
    ["RFC 4648 fooba", utf8("fooba"), "bmzxw6ytb"],
    ["RFC 4648 foobar", utf8("foobar"), "bmzxw6ytboi"],
    ["8-digit ASCII", utf8("12345678"), "bgezdgnbvgy3tq"],
    ["15-digit ASCII", utf8("123456789012345"), "bgezdgnbvgy3tqojqgezdgnbv"],
    ["5 all-0xff bytes", new Uint8Array(5).fill(0xff), "b77777777"],
    [
      "124 all-0xff bytes (200-char ceiling)",
      new Uint8Array(124).fill(0xff),
      `b${"7".repeat(198)}y`,
    ],
  ];

  test.each(goldenVectors)(
    "independent golden vector (%s) encodes and decodes exactly",
    (_label, input, expectedCode) => {
      const encoded = opaqueCode(input);
      expect<unknown>(encoded).toEqual({
        ok: true,
        code: expectedCode,
      });
      if (!encoded.ok) return;
      expect(encoded.code.length).toBeLessThanOrEqual(200);
      const decoded = opaqueBytes(encoded.code);
      expect(decoded).toEqual({ ok: true, bytes: input });
    },
  );

  test("125 bytes returns over-limit from opaqueCode", () => {
    const tooLarge = new Uint8Array(125).fill(0xff);
    expect(opaqueCode(tooLarge)).toEqual({ ok: false, reason: "over-limit" });
  });

  test("generated round-trip across every length 0..124 bytes preserves exact bytes", () => {
    let mismatches = 0;
    let maxLengthSeen = 0;
    for (let length = 0; length <= 124; length += 1) {
      const sample = deterministicBytes(length, length * 2654435761 + 17);
      const encoded = opaqueCode(sample);
      if (!encoded.ok) {
        mismatches += 1;
        continue;
      }
      if (encoded.code.length > maxLengthSeen) {
        maxLengthSeen = encoded.code.length;
      }
      const decoded = opaqueBytes(encoded.code);
      if (
        !decoded.ok ||
        decoded.bytes.byteLength !== sample.byteLength ||
        decoded.bytes.some((byte, index) => byte !== sample[index])
      ) {
        mismatches += 1;
      }
    }
    expect(mismatches).toBe(0);
    expect(maxLengthSeen).toBe(200);
  });

  const invalidDecodeCases: readonly (readonly [
    string,
    string,
    "prefix" | "alphabet" | "remainder" | "non-canonical" | "over-limit",
  ])[] = [
    ["empty string", "", "prefix"],
    ["wrong prefix a", "a", "prefix"],
    ["uppercase prefix B", "B", "prefix"],
    ["uppercase payload bMY", "bMY", "alphabet"],
    ["padded base32 bmy======", "bmy======", "alphabet"],
    ["digit 0 in alphabet", "b0a", "alphabet"],
    ["digit 1 in alphabet", "b1a", "alphabet"],
    ["digit 8 in alphabet", "b8a", "alphabet"],
    ["digit 9 in alphabet", "b9a", "alphabet"],
    ["hyphen in alphabet", "ba-", "alphabet"],
    ["remainder 1 mod 8", "ba", "remainder"],
    ["remainder 3 mod 8", "baaa", "remainder"],
    ["remainder 6 mod 8", "baaaaaa", "remainder"],
    ["non-canonical trailing bits (2-char group)", "bmb", "non-canonical"],
    ["non-canonical trailing bits (4-char group)", "bmzxr", "non-canonical"],
    ["non-canonical trailing bits (5-char group)", "bmzxw7", "non-canonical"],
    ["non-canonical trailing bits (7-char group)", "bmzxw6yr", "non-canonical"],
    ["201-character code", `b${"a".repeat(200)}`, "over-limit"],
  ];

  test.each(invalidDecodeCases)(
    "opaqueBytes rejects %s with exact reason",
    (_label, candidate, expectedReason) => {
      expect(opaqueBytes(candidate)).toEqual({
        ok: false,
        reason: expectedReason,
      });
    },
  );
});

describe("spec R ticket 1: strict contact safety of opaqueCode", () => {
  test("positive control: raw 10-digit string triggers strict contact check on its own", () => {
    const rawHits = contactValues("chat:v1.1234567890", { mode: "strict" });
    expect(rawHits.length).toBeGreaterThan(0);
  });

  test("digit-only identities (8 to 15 digits) and all-0xff bytes pass strict contact check inside every contact-clean grammar wrapper", () => {
    const payloads: readonly Uint8Array[] = [
      utf8("12345678"),
      utf8("123456789"),
      utf8("1234567890"),
      utf8("12345678901"),
      utf8("123456789012"),
      utf8("1234567890123"),
      utf8("12345678901234"),
      utf8("123456789012345"),
      new Uint8Array(1).fill(0xff),
      new Uint8Array(5).fill(0xff),
      new Uint8Array(124).fill(0xff),
    ];
    const wrappers: readonly string[] = [
      "chat:v1.",
      "chat:thread/v2.",
      "chat:org/team/thread/v42.",
    ];
    const violations: string[] = [];
    for (const payload of payloads) {
      const encoded = opaqueCode(payload);
      if (!encoded.ok) {
        violations.push("encode-failed");
        continue;
      }
      for (const prefix of wrappers) {
        const locator = `${prefix}${encoded.code}`;
        if (contactValues(locator, { mode: "strict" }).length > 0) {
          violations.push(locator);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

describe("spec R ticket 1: checkBatch locator-scheme rule", () => {
  const validLocators: readonly (readonly [string, string])[] = [
    ["0 path segments, 1-char code", "chat:v1.a"],
    ["1 path segment", "chat:thread/v1.bmzxw6"],
    ["3 path segments, version 2", "chat:org/team/thread/v2.bmzxw6"],
    ["200-char code ceiling", `chat:v1.a${"7".repeat(199)}`],
  ];

  test.each(validLocators)(
    "valid locator under declared scheme (%s) passes checkBatch",
    (_label, locator) => {
      const batch = chatBatch([chatItem("m1", { locator })]);
      expect(checkBatch(batch, schemeDeclarations).ok).toBe(true);
    },
  );

  const invalidLocators: readonly (readonly [string, string])[] = [
    ["missing version", "chat:thread/bmzxw6"],
    ["version 0", "chat:v0.bmzxw6"],
    ["version 01 with leading zero", "chat:v01.bmzxw6"],
    ["undeclared version", "chat:v3.bmzxw6"],
    ["uppercase letter in code", "chat:v1.bMZXW6"],
    ["hyphen in code", "chat:v1.bm-xw6"],
    ["digit-leading code", "chat:v1.1mzxw6"],
    ["4 path segments", "chat:a/b/c/d/v1.bmzxw6"],
    ["201-char code", `chat:v1.a${"7".repeat(200)}`],
  ];

  test.each(invalidLocators)(
    "invalid locator (%s) emits locator-scheme at items.0.locator without echoing the value",
    (_label, locator) => {
      const batch = chatBatch([chatItem("m1", { locator })]);
      const checked = checkBatch(batch, schemeDeclarations);
      expect(checked.ok).toBe(false);
      if (checked.ok) return;
      expect(checked.findings).toEqual([
        { position: "items.0.locator", kind: "locator-scheme", id: "m1" },
      ]);
      const printed = JSON.stringify(checked.findings);
      expect(printed.includes(locator)).toBe(false);
      expect(printed.includes("bmzxw6")).toBe(false);
    },
  );

  const wrongSourceLocators: readonly (readonly [string, string])[] = [
    ["same-length wrong source", "mail:legacy-id-1"],
    ["different-length wrong source", "reflection:legacy-id-1"],
  ];

  test.each(wrongSourceLocators)(
    "scheme-invalid wrong-source locator (%s) emits locator-prefix rather than locator-scheme",
    (_label, locator) => {
      const batch = chatBatch([chatItem("m1", { locator })]);
      const checked = checkBatch(batch, schemeDeclarations);
      expect(checked.ok).toBe(false);
      if (checked.ok) return;
      expect(checked.findings).toEqual([
        { position: "items.0.locator", kind: "locator-prefix", id: "m1" },
      ]);
    },
  );

  test("same batch passes under declarations with no locator scheme, and Spec A fixtures stay valid", () => {
    const batch = chatBatch([chatItem("m1", { locator: "chat:legacy-id-1" })]);
    expect(checkBatch(batch, exampleDeclarationsOracle).ok).toBe(true);
    expect<unknown>(batchContract).toEqual({ version: 1, addition: 3 });
    for (const name of fixtureNames("valid")) {
      expect([
        name,
        checkBatch(readFixture("valid", name), exampleDeclarationsOracle).ok,
      ]).toEqual([name, true]);
    }
  });
});

describe("spec R ticket 1: invalid locator declarations throw with Repair and zero echoed names", () => {
  test("runtime declaration with explicit locator: undefined is accepted by checkBatch and wikiCoreFor", () => {
    const declarationsWithUndefinedLocator = {
      sources: {
        chat: {
          channels: ["direct"],
          locator: undefined,
        },
      },
      kinds: { interaction: { text: false } },
      families: ["person"],
    };
    const batch = chatBatch([chatItem("m1", { locator: "chat:legacy-id-1" })]);
    const checked: unknown = Reflect.apply(checkBatch, undefined, [
      batch,
      declarationsWithUndefinedLocator,
    ]);
    expect(checked).toMatchObject({ ok: true });

    const stateDirectory = testFolder("locator-scheme-state-");
    try {
      const state = stateAddon({
        root: stateDirectory,
        report: stateReportIdentity("wiki"),
      });
      const commands: unknown = Reflect.apply(wikiCoreFor, undefined, [
        "wiki",
        { ingestion: { ...declarationsWithUndefinedLocator, state } },
      ]);
      expect(Array.isArray(commands)).toBe(true);
    } finally {
      rmSync(stateDirectory, { recursive: true, force: true });
    }
  });

  const invalidLocatorDeclarations: readonly (readonly [string, unknown])[] = [
    ["null locator", null],
    ["empty versions", { identity: "source-id", versions: [] }],
    ["duplicate versions", { identity: "source-id", versions: [1, 1] }],
    ["version 0", { identity: "source-id", versions: [0] }],
    ["negative version", { identity: "source-id", versions: [-1] }],
    ["float version", { identity: "source-id", versions: [1.5] }],
    ["NaN version", { identity: "source-id", versions: [Number.NaN] }],
    [
      "unsafe integer version",
      { identity: "source-id", versions: [Number.MAX_SAFE_INTEGER + 1] },
    ],
    ["unknown identity", { identity: "secret-identity", versions: [1] }],
    [
      "unknown key",
      { identity: "source-id", versions: [1], secretKey: "secret-val" },
    ],
  ];

  test.each(invalidLocatorDeclarations)(
    "checkBatch and wikiCoreFor throw with Repair and echo no source name or value (%s)",
    (_label, badLocator) => {
      const badDeclarations = {
        sources: {
          "secret-source": {
            channels: ["direct"],
            locator: badLocator,
          },
        },
        kinds: { interaction: { text: false } },
        families: ["person"],
      };

      let checkBatchMessage = "";
      try {
        Reflect.apply(checkBatch, undefined, [chatBatch(), badDeclarations]);
      } catch (error) {
        checkBatchMessage =
          error instanceof Error ? error.message : String(error);
      }
      expect(checkBatchMessage).toContain("Repair:");
      expect(checkBatchMessage).not.toContain("secret-source");
      expect(checkBatchMessage).not.toContain("secret-identity");
      expect(checkBatchMessage).not.toContain("secretKey");
      expect(checkBatchMessage).not.toContain("secret-val");

      const stateDirectory = testFolder("locator-scheme-state-");
      let wikiCoreMessage = "";
      try {
        const state = stateAddon({
          root: stateDirectory,
          report: stateReportIdentity("wiki"),
        });
        Reflect.apply(wikiCoreFor, undefined, [
          "wiki",
          { ingestion: { ...badDeclarations, state } },
        ]);
      } catch (error) {
        wikiCoreMessage =
          error instanceof Error ? error.message : String(error);
      } finally {
        rmSync(stateDirectory, { recursive: true, force: true });
      }
      expect(wikiCoreMessage).toContain("Repair:");
      expect(wikiCoreMessage).not.toContain("secret-source");
      expect(wikiCoreMessage).not.toContain("secret-identity");
      expect(wikiCoreMessage).not.toContain("secretKey");
      expect(wikiCoreMessage).not.toContain("secret-val");
    },
  );
});
