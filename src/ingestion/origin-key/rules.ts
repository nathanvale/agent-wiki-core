import { createHmac } from "node:crypto";
import { z } from "zod";
import { ingestionStringShapes } from "../rules.ts";

export const originKeyShape = z
  .string()
  .regex(new RegExp(ingestionStringShapes.originKey))
  .brand<"OriginKey">();

export type OriginKey = z.infer<typeof originKeyShape>;

export type OriginKeyOptions = {
  readonly origin: string;
  readonly secret: Uint8Array;
};

export type OriginKeyOutcome =
  | { readonly ok: true; readonly key: OriginKey }
  | { readonly ok: false; readonly unusable: "origin" | "secret" };

const minimumSecretBytes = 32;
const maximumOriginBytes = 2048;
const unusableOriginCharacterPattern = /[\p{Cc}\s]/u;
const uriSchemePrefixPattern = /^[A-Za-z][A-Za-z0-9+.-]*:/;

export function parseOriginKey(value: unknown): OriginKey | null {
  const parsed = originKeyShape.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function canonicalOrigin(origin: string): string | null {
  if (origin.length === 0 || origin.length > maximumOriginBytes) return null;
  if (!origin.isWellFormed()) return null;
  if (Buffer.byteLength(origin, "utf8") > maximumOriginBytes) return null;
  if (unusableOriginCharacterPattern.test(origin)) return null;
  const schemeMatch = uriSchemePrefixPattern.exec(origin);
  if (schemeMatch === null) return origin;
  return `${schemeMatch[0].toLowerCase()}${origin.slice(schemeMatch[0].length)}`;
}

export function originKey(options: OriginKeyOptions): OriginKeyOutcome {
  if (
    !(options.secret instanceof Uint8Array) ||
    options.secret.byteLength < minimumSecretBytes
  ) {
    return { ok: false, unusable: "secret" };
  }
  if (typeof options.origin !== "string") {
    return { ok: false, unusable: "origin" };
  }
  const canonical = canonicalOrigin(options.origin);
  if (canonical === null) {
    return { ok: false, unusable: "origin" };
  }
  const digest = createHmac("sha256", options.secret)
    .update(`origin:${canonical}`, "utf8")
    .digest("hex");
  const key = parseOriginKey(`ok1_${digest}`);
  if (key === null) {
    return { ok: false, unusable: "origin" };
  }
  return { ok: true, key };
}
