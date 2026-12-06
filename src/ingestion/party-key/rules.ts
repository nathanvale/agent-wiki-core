import { createHmac } from "node:crypto";
import { z } from "zod";
import { ingestionStringShapes } from "../rules.ts";

export const partyKeyShape = z
  .string()
  .regex(new RegExp(ingestionStringShapes.partyKey))
  .brand<"PartyKey">();

export type PartyKey = z.infer<typeof partyKeyShape>;

export type PartyKeyOptions =
  | {
      readonly kind: "phone";
      readonly handle: string;
      readonly defaultCallingCode: string;
      readonly secret: Uint8Array;
    }
  | {
      readonly kind: "email" | "name";
      readonly handle: string;
      readonly secret: Uint8Array;
    };

export type PartyKeyOutcome =
  | { readonly ok: true; readonly key: PartyKey }
  | { readonly ok: false; readonly unusable: "handle" | "secret" };

const minimumSecretBytes = 32;
const canonicalPhonePattern = /^\+[0-9]{8,15}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const loneSurrogatePattern = /\p{Cs}/u;

export function parsePartyKey(value: unknown): PartyKey | null {
  const parsed = partyKeyShape.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function canonicalPhone(
  handle: string,
  defaultCallingCode: string,
): string | null {
  const stripped = handle.replaceAll(/[ .()-]/g, "");
  if (stripped.length === 0) return null;
  let normalized: string;
  if (stripped.startsWith("00")) {
    normalized = `+${stripped.slice(2)}`;
  } else if (stripped.startsWith("+")) {
    normalized = stripped;
  } else {
    const withoutLeadingZero = stripped.startsWith("0")
      ? stripped.slice(1)
      : stripped;
    normalized = `${defaultCallingCode}${withoutLeadingZero}`;
  }
  return canonicalPhonePattern.test(normalized) ? normalized : null;
}

function canonicalEmail(handle: string): string | null {
  const normalized = handle.trim().toLowerCase();
  if (hasControlCharacter(normalized)) return null;
  return emailPattern.test(normalized) ? normalized : null;
}

function canonicalName(handle: string): string | null {
  const normalized = handle.trim().toLowerCase();
  if (hasControlCharacter(normalized)) return null;
  return normalized.length > 0 ? normalized : null;
}

function canonicalHandle(options: PartyKeyOptions): string | null {
  if (loneSurrogatePattern.test(options.handle)) return null;
  switch (options.kind) {
    case "phone":
      return canonicalPhone(options.handle, options.defaultCallingCode);
    case "email":
      return canonicalEmail(options.handle);
    case "name":
      return canonicalName(options.handle);
    default: {
      const unhandled: never = options;
      void unhandled;
      return null;
    }
  }
}

export function partyKey(options: PartyKeyOptions): PartyKeyOutcome {
  if (
    !(options.secret instanceof Uint8Array) ||
    options.secret.byteLength < minimumSecretBytes
  ) {
    return { ok: false, unusable: "secret" };
  }
  const canonical = canonicalHandle(options);
  if (canonical === null) {
    return { ok: false, unusable: "handle" };
  }
  const digest = createHmac("sha256", options.secret)
    .update(`${options.kind}:${canonical}`, "utf8")
    .digest("hex");
  const key = parsePartyKey(`pk1_${digest}`);
  if (key === null) {
    return { ok: false, unusable: "handle" };
  }
  return { ok: true, key };
}
