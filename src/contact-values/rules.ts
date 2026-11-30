import { nonEmailFileSuffixes, scanEmailCandidates } from "./email/rules.ts";
import { scanPhoneValues } from "./phone/rules.ts";
import type { Span } from "./phone/rules.ts";

export type ContactValueKind = "phone" | "email";

export type ContactValue = {
  readonly kind: ContactValueKind;
  readonly value: string;
};

export type ContactValueOptions =
  | {
      readonly mode: "note-body";
      readonly adapterPrefixes?: readonly string[];
    }
  | {
      readonly mode: "strict";
    };

const day = "(?:0?[1-9]|[12]\\d|3[01])";
const month = "(?:0?[1-9]|1[0-2])";
const year = "(?:19|20)\\d{2}";
const noteBodyDatePatterns: readonly RegExp[] = [
  new RegExp(`(?<!\\p{N})${day}([-/. ])${month}\\1${year}(?!\\p{N})`, "gu"),
  new RegExp(`(?<!\\p{N})${year}([-/.])${month}\\1${day}(?!\\p{N})`, "gu"),
];
const webAddressPattern = /https?:\/\/[^\s)]+/g;

const uuidPattern =
  /(?<![0-9A-Fa-f])[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}(?![0-9A-Fa-f])/g;
const isoDateTimePattern =
  /(?<!\p{N})(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)?)?(?!\p{N})/gu;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function blanked(text: string, patterns: readonly RegExp[]): string {
  let cleaned = text;
  for (const pattern of patterns) {
    cleaned = cleaned.replace(pattern, (token) => "#".repeat(token.length));
  }
  return cleaned;
}

function contactSourceDigits(
  text: string,
  adapterPrefixes: readonly string[] | undefined,
): Span[] {
  if (adapterPrefixes === undefined) return [];
  const prefixes = adapterPrefixes.filter((prefix) => prefix.length > 0);
  if (prefixes.length === 0) return [];
  const alternation = prefixes.map(escapeRegExp).join("|");
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_-])(?:${alternation}):(\\d+)(?=[.,;:!?]?(?:[\\s)\\]]|$))`,
    "giu",
  );
  const spans: Span[] = [];
  for (const match of text.matchAll(pattern)) {
    const digits = match[1];
    if (digits === undefined) continue;
    const end = match.index + match[0].length;
    spans.push({ start: end - digits.length, end });
  }
  return spans;
}

function noteBodyValues(
  text: string,
  adapterPrefixes: readonly string[] | undefined,
): ContactValue[] {
  const contactSources = contactSourceDigits(text, adapterPrefixes);
  const cleaned = blanked(text, [webAddressPattern, ...noteBodyDatePatterns]);
  const phones = scanPhoneValues(
    text,
    cleaned,
    "note-body",
    contactSources,
  ).map((value): ContactValue => ({ kind: "phone", value }));
  const emails = scanEmailCandidates(cleaned)
    .filter(
      (candidate) => !nonEmailFileSuffixes.has(candidate.tld.toLowerCase()),
    )
    .map(
      (candidate): ContactValue => ({ kind: "email", value: candidate.value }),
    );
  return [...phones, ...emails];
}

function strictValues(text: string): ContactValue[] {
  const cleaned = blanked(text, [uuidPattern, isoDateTimePattern]);
  const phones = scanPhoneValues(text, cleaned, "strict", []).map(
    (value): ContactValue => ({ kind: "phone", value }),
  );
  const emails = scanEmailCandidates(cleaned).map(
    (candidate): ContactValue => ({ kind: "email", value: candidate.value }),
  );
  return [...phones, ...emails];
}

export function contactValues(
  text: string,
  options: ContactValueOptions,
): readonly ContactValue[] {
  if (options.mode === "strict") return strictValues(text);
  return noteBodyValues(text, options.adapterPrefixes);
}
