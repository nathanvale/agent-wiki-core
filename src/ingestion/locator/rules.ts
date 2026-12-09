import { z } from "zod";
import type { BatchFindingKind } from "../batch/findings/rules.ts";
import { ingestionStringShapes } from "../rules.ts";

const nameSegment = ingestionStringShapes.name.slice(1, -1);

const locatorSchemeReferenceShape = `^(?:${nameSegment}(?:/${nameSegment}){0,2}/)?v([1-9][0-9]*)\\.[a-z][a-z0-9]{0,199}$`;

const locatorSchemeReferencePattern = new RegExp(locatorSchemeReferenceShape);

export const locatorSchemeParserOnlyRule =
  "when the batch's source declares a locator scheme, each item's locator follows the locator scheme grammar and names a declared version";

const maxOpaqueBytes = 124;
const maxOpaqueCodeLength = 200;
const base32Alphabet = "abcdefghijklmnopqrstuvwxyz234567";
const base32Values: ReadonlyMap<string, number> = new Map(
  [...base32Alphabet].map((character, index) => [character, index]),
);

const opaqueCodeShape = z
  .string()
  .regex(/^b[a-z2-7]{0,199}$/)
  .brand<"OpaqueCode">();

export type OpaqueCode = z.infer<typeof opaqueCodeShape>;

export type OpaqueCodeOutcome =
  | { readonly ok: true; readonly code: OpaqueCode }
  | { readonly ok: false; readonly reason: "over-limit" };

export type OpaqueBytesOutcome =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | {
      readonly ok: false;
      readonly reason:
        | "prefix"
        | "alphabet"
        | "remainder"
        | "non-canonical"
        | "over-limit";
    };

export type OriginalAccess = "open" | "ask-owner" | "none";

export type OriginalOutcome =
  | { readonly status: "found"; readonly text: string }
  | { readonly status: "not-found" }
  | { readonly status: "unavailable" }
  | { readonly status: "version-unknown" };

export type OriginalResolver = (locator: string) => Promise<OriginalOutcome>;

export function opaqueCode(bytes: Uint8Array): OpaqueCodeOutcome {
  if (bytes.byteLength > maxOpaqueBytes) {
    return { ok: false, reason: "over-limit" };
  }
  let encoded = "b";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += base32Alphabet.charAt((buffer >>> bits) & 31);
      buffer &= (1 << bits) - 1;
    }
  }
  if (bits > 0) {
    encoded += base32Alphabet.charAt((buffer << (5 - bits)) & 31);
  }
  const parsed = opaqueCodeShape.safeParse(encoded);
  if (!parsed.success) {
    return { ok: false, reason: "over-limit" };
  }
  return { ok: true, code: parsed.data };
}

function decodeBase32Payload(code: string): Uint8Array | null {
  const payloadLength = code.length - 1;
  const bytes = new Uint8Array(Math.floor((payloadLength * 5) / 8));
  let buffer = 0;
  let bits = 0;
  let offset = 0;
  for (let index = 1; index < code.length; index += 1) {
    const digit = base32Values.get(code.charAt(index));
    if (digit === undefined) return null;
    buffer = (buffer << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes[offset] = (buffer >>> bits) & 255;
      offset += 1;
      buffer &= (1 << bits) - 1;
    }
  }
  return buffer === 0 ? bytes : null;
}

export function opaqueBytes(code: string): OpaqueBytesOutcome {
  if (!code.startsWith("b")) {
    return { ok: false, reason: "prefix" };
  }
  if (code.length > maxOpaqueCodeLength) {
    return { ok: false, reason: "over-limit" };
  }
  for (let index = 1; index < code.length; index += 1) {
    if (!base32Values.has(code.charAt(index))) {
      return { ok: false, reason: "alphabet" };
    }
  }
  const remainder = (code.length - 1) % 8;
  if (remainder === 1 || remainder === 3 || remainder === 6) {
    return { ok: false, reason: "remainder" };
  }
  const bytes = decodeBase32Payload(code);
  if (bytes === null) {
    return { ok: false, reason: "non-canonical" };
  }
  return { ok: true, bytes };
}

export function locatorSchemeVersion(reference: string): number | null {
  const match = locatorSchemeReferencePattern.exec(reference);
  const versionText = match?.[1];
  if (versionText === undefined) return null;
  const version = Number(versionText);
  return Number.isSafeInteger(version) ? version : null;
}

export function locatorSchemeFinding(
  reference: string,
  declaredVersions: readonly [number, ...number[]],
): BatchFindingKind | null {
  const version = locatorSchemeVersion(reference);
  if (version === null || !declaredVersions.includes(version)) {
    return "locator-scheme";
  }
  return null;
}
