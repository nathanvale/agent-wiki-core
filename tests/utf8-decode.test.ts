import { describe, expect, test } from "bun:test";
import { decodeUtf8 } from "../src/shared/strict-text.ts";

const utf8MarkBytes = new Uint8Array([0xef, 0xbb, 0xbf]);

describe("strict UTF-8 decoding", () => {
  test("round-trips valid UTF-8 strings across ASCII, multibyte, and emoji planes", () => {
    const encoder = new TextEncoder();
    const cases = [
      "",
      "plain ascii",
      "café naïve résumé",
      "日本語テキスト",
      "emoji 🌍🚀✨",
      "line1\r\nline2\nline3",
    ];
    for (const expected of cases) {
      const bytes = encoder.encode(expected);
      expect(decodeUtf8(bytes)).toEqual({ kind: "ok", text: expected });
      expect(decodeUtf8(bytes, { stripByteOrderMark: true })).toEqual({
        kind: "ok",
        text: expected,
      });
    }
  });

  test("preserves leading UTF-8 byte order mark by default and strips it when requested", () => {
    const body = new TextEncoder().encode("hello");
    const withMark = new Uint8Array(utf8MarkBytes.length + body.length);
    withMark.set(utf8MarkBytes, 0);
    withMark.set(body, utf8MarkBytes.length);

    expect(decodeUtf8(withMark)).toEqual({
      kind: "ok",
      text: "\uFEFFhello",
    });
    expect(decodeUtf8(withMark, { stripByteOrderMark: true })).toEqual({
      kind: "ok",
      text: "hello",
    });
  });

  test("refuses every class of invalid UTF-8 byte sequence with a TypeError cause", () => {
    const invalidSequences: readonly (readonly [string, Uint8Array])[] = [
      ["lone continuation byte", new Uint8Array([0x80])],
      ["truncated 2-byte sequence", new Uint8Array([0xc2])],
      ["truncated 3-byte sequence", new Uint8Array([0xe2, 0x82])],
      ["truncated 4-byte sequence", new Uint8Array([0xf0, 0x9f, 0x98])],
      ["overlong 2-byte ASCII", new Uint8Array([0xc0, 0xaf])],
      ["UTF-16 surrogate half in UTF-8", new Uint8Array([0xed, 0xa0, 0x80])],
      ["code point above U+10FFFF", new Uint8Array([0xf4, 0x90, 0x80, 0x80])],
      ["illegal 0xFE byte", new Uint8Array([0x61, 0xfe, 0x62])],
      ["illegal 0xFF byte", new Uint8Array([0x61, 0xff, 0x62])],
    ];
    for (const [label, bytes] of invalidSequences) {
      const preserved = decodeUtf8(bytes);
      expect(preserved.kind, label).toBe("not-utf8");
      if (preserved.kind === "not-utf8") {
        expect(preserved.cause, label).toBeInstanceOf(TypeError);
      }
      const stripped = decodeUtf8(bytes, { stripByteOrderMark: true });
      expect(stripped.kind, label).toBe("not-utf8");
    }
  });
});
