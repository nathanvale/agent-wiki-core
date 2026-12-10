import { ingestionStringShapes } from "../../../ingestion/rules.ts";
import {
  type ContactSourceName,
  parseContactSourceName,
} from "../../../shared/generated-blocks/rules.ts";
import { hasControlCharacter } from "../../../shared/text/rules.ts";
import {
  type LinkReference,
  parseLinkReference,
} from "../../link-guard/rules.ts";
import { type LogRowId, parseLogRowId } from "../../weekly-log/rules.ts";
import { parseCountNumber } from "../summary-line/rules.ts";

export type EvidenceEntry =
  | {
      readonly kind: "locator";
      readonly source: string;
      readonly reference: string;
      readonly raw: string;
    }
  | {
      readonly kind: "chapter";
      readonly key: string;
      readonly raw: string;
    }
  | {
      readonly kind: "log";
      readonly id: LogRowId;
      readonly raw: string;
    }
  | {
      readonly kind: "link";
      readonly reference: LinkReference;
      readonly raw: string;
    }
  | {
      readonly kind: "contact";
      readonly source: ContactSourceName;
      readonly raw: string;
    }
  | {
      readonly kind: "link-malformed";
      readonly raw: string;
    }
  | {
      readonly kind: "unknown";
      readonly raw: string;
    };

export type ClaimEvidenceMap = ReadonlyMap<number, readonly EvidenceEntry[]>;

const locatorPattern = new RegExp(ingestionStringShapes.locator);
const claimEvidenceEntryPattern = /^([1-9]\d*):(.*)$/;
const chapterReferencePattern = /^chapter (\d{4})-(\d{2})$/;
const logReferencePrefix = "log ";
const linkReferencePrefix = "link ";
const contactReferencePrefix = "contact ";

function parseLinkEvidenceEntry(raw: string): EvidenceEntry | null {
  if (raw !== "link" && !raw.startsWith(linkReferencePrefix)) return null;
  const candidate = raw === "link" ? "" : raw.slice(linkReferencePrefix.length);
  const reference = parseLinkReference(candidate);
  return reference === null
    ? { kind: "link-malformed", raw }
    : { kind: "link", reference, raw };
}

export function parseEvidenceEntry(raw: string): EvidenceEntry {
  const chapterMatch = chapterReferencePattern.exec(raw);
  if (chapterMatch !== null) {
    const monthNumber = Number.parseInt(chapterMatch[2] ?? "0", 10);
    if (monthNumber >= 1 && monthNumber <= 12) {
      return {
        kind: "chapter",
        key: `${chapterMatch[1] ?? ""}-${chapterMatch[2] ?? ""}`,
        raw,
      };
    }
    return { kind: "unknown", raw };
  }
  if (raw.startsWith(logReferencePrefix)) {
    const id = parseLogRowId(raw.slice(logReferencePrefix.length));
    return id === null ? { kind: "unknown", raw } : { kind: "log", id, raw };
  }
  if (raw.startsWith(contactReferencePrefix)) {
    const source = parseContactSourceName(
      raw.slice(contactReferencePrefix.length),
    );
    return source === null
      ? { kind: "unknown", raw }
      : { kind: "contact", source, raw };
  }
  const linkEntry = parseLinkEvidenceEntry(raw);
  if (linkEntry !== null) return linkEntry;
  if (locatorPattern.test(raw)) {
    const colonIndex = raw.indexOf(":");
    return {
      kind: "locator",
      source: raw.slice(0, colonIndex),
      reference: raw.slice(colonIndex + 1),
      raw,
    };
  }
  return { kind: "unknown", raw };
}

function parseClaimEvidenceEntries(
  rest: string,
): readonly EvidenceEntry[] | null {
  if (rest === "") return [];
  if (!rest.startsWith(" ")) return null;
  const rawEntries = rest.slice(1).split(", ");
  const entries: EvidenceEntry[] = [];
  for (const rawEntry of rawEntries) {
    if (
      rawEntry.length === 0 ||
      rawEntry.trim() !== rawEntry ||
      rawEntry.includes("|") ||
      rawEntry.includes(";") ||
      hasControlCharacter(rawEntry)
    ) {
      return null;
    }
    entries.push(parseEvidenceEntry(rawEntry));
  }
  return entries;
}

export function parseClaimEvidence(value: string): ClaimEvidenceMap | null {
  if (value === "none") return new Map();
  const segments = value.split(" | ");
  const map = new Map<number, readonly EvidenceEntry[]>();
  let previousPosition = 0;

  for (const segment of segments) {
    if (
      segment.includes("|") ||
      segment.includes(";") ||
      hasControlCharacter(segment)
    ) {
      return null;
    }
    const matched = claimEvidenceEntryPattern.exec(segment);
    if (matched === null) return null;
    const position = parseCountNumber(matched[1] ?? "");
    if (position === null || position <= previousPosition) return null;
    previousPosition = position;
    const entries = parseClaimEvidenceEntries(matched[2] ?? "");
    if (entries === null) return null;
    map.set(position, entries);
  }
  return map;
}
