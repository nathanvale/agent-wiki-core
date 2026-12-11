import { ingestionStringShapes } from "../../../../ingestion/rules.ts";
import { parseTimeZoneName } from "../../../../shared/local-day/rules.ts";
import { isRealIsoDay } from "../../../../shared/rules.ts";
import { hasControlCharacter } from "../../../../shared/text/rules.ts";
import {
  isValidAttribution,
  kindsInOrder,
  parseCountedEntry,
} from "../../summary-line/rules.ts";
import type { CountedKindEntry } from "../../summary-line/rules.ts";

export type ChapterWindowSpan = {
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
};

export type ParsedProvenanceWindow = ChapterWindowSpan & {
  readonly timeZone: string;
};

const sourceNamePattern = new RegExp(ingestionStringShapes.name);
const nonNegativeIntegerPattern = /^(?:0|[1-9]\d*)$/;
const positiveIntegerPattern = /^[1-9]\d*$/;
const windowPattern = /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}) (\S+)$/;
const skippedPattern = /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/;
const coverageGapRangePattern =
  /^([a-z][a-z0-9-]*) (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/;
const coverageGapSingleDayPattern = /^([a-z][a-z0-9-]*) (\d{4}-\d{2}-\d{2})$/;
const evidenceBasisPattern = /^v[12]:sha256:[0-9a-f]{64}$/;
const archetypeVersionEntryPattern = /^([^@]+)@([1-9]\d*)$/;
const recalledIdeasItemPattern = /^([^:]+): ([^/]+) \/ ([^/]+) \/ ([^/]+)$/;
const approvedPattern = /^(\d{4}-\d{2}-\d{2}) by (.+)$/;

export function isValidProvenanceCount(value: string): boolean {
  if (!nonNegativeIntegerPattern.test(value)) return false;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && String(parsed) === value;
}

export function isValidLinksProvenanceCount(value: string): boolean {
  if (!positiveIntegerPattern.test(value)) return false;
  const parsed = Number(value);
  return (
    Number.isSafeInteger(parsed) && parsed >= 1 && String(parsed) === value
  );
}

export function parseProvenanceWindow(
  value: string,
): ParsedProvenanceWindow | null {
  const matched = windowPattern.exec(value);
  if (matched === null) return null;
  const firstLocalDate = matched[1] ?? "";
  const lastLocalDate = matched[2] ?? "";
  const timeZone = matched[3] ?? "";
  return isRealIsoDay(firstLocalDate) &&
    isRealIsoDay(lastLocalDate) &&
    firstLocalDate <= lastLocalDate &&
    parseTimeZoneName(timeZone) !== null
    ? { firstLocalDate, lastLocalDate, timeZone }
    : null;
}

export function parseProvenanceSkipped(
  value: string,
): ChapterWindowSpan | null {
  const matched = skippedPattern.exec(value);
  if (matched === null) return null;
  const firstLocalDate = matched[1] ?? "";
  const lastLocalDate = matched[2] ?? "";
  return isRealIsoDay(firstLocalDate) &&
    isRealIsoDay(lastLocalDate) &&
    firstLocalDate <= lastLocalDate
    ? { firstLocalDate, lastLocalDate }
    : null;
}

export function parseProvenanceCounted(
  value: string,
): readonly CountedKindEntry[] | null {
  if (value === "none") return [];
  const parts = value.split(", ");
  const entries: CountedKindEntry[] = [];
  for (const part of parts) {
    const entry = parseCountedEntry(part);
    if (entry === null) return null;
    entries.push(entry);
  }
  return entries.length > 0 && kindsInOrder(entries) ? entries : null;
}

function isValidCoverageGapEntry(item: string): boolean {
  const rangeMatch = coverageGapRangePattern.exec(item);
  if (rangeMatch !== null) {
    const source = rangeMatch[1] ?? "";
    const first = rangeMatch[2] ?? "";
    const last = rangeMatch[3] ?? "";
    return (
      sourceNamePattern.test(source) &&
      isRealIsoDay(first) &&
      isRealIsoDay(last) &&
      first < last
    );
  }
  const singleMatch = coverageGapSingleDayPattern.exec(item);
  if (singleMatch !== null) {
    const source = singleMatch[1] ?? "";
    const day = singleMatch[2] ?? "";
    return sourceNamePattern.test(source) && isRealIsoDay(day);
  }
  return false;
}

export function parseCoverageGapCount(value: string): number | null {
  if (value === "none") return 0;
  const parts = value.split(", ");
  return parts.length > 0 &&
    parts.every((part) => isValidCoverageGapEntry(part))
    ? parts.length
    : null;
}

export function isValidEvidenceBasis(value: string): boolean {
  return evidenceBasisPattern.test(value);
}

export function parseRecalledIdeasBooks(
  value: string,
): readonly string[] | null {
  if (value.includes(";") || hasControlCharacter(value)) return null;
  const items = value.split(" | ");
  if (items.length === 0) return null;
  const books: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (item.includes("|")) return null;
    const matched = recalledIdeasItemPattern.exec(item);
    if (matched === null) return null;
    const book = matched[1];
    const parts = [book, matched[2], matched[3], matched[4]];
    if (
      book === undefined ||
      parts.some(
        (part) =>
          part === undefined ||
          part.trim().length === 0 ||
          part.trim() !== part,
      )
    ) {
      return null;
    }
    if (!seen.has(book)) {
      seen.add(book);
      books.push(book);
    }
  }
  return books;
}

export function isValidRecalledIdeas(value: string): boolean {
  return parseRecalledIdeasBooks(value) !== null;
}

export function parseApprovedField(
  value: string,
): { readonly date: string; readonly attribution: string } | null {
  const matched = approvedPattern.exec(value);
  if (matched === null) return null;
  const date = matched[1] ?? "";
  const attribution = matched[2] ?? "";
  return isRealIsoDay(date) && isValidAttribution(attribution)
    ? { date, attribution }
    : null;
}

export function isValidReservedProvenanceField(value: string): boolean {
  return (
    value.length > 0 &&
    value.trim() === value &&
    !value.includes(";") &&
    !hasControlCharacter(value)
  );
}

export type ProvenanceCoverageGap = {
  readonly source: string;
  readonly firstLocalDate: string;
  readonly lastLocalDate: string;
};

export function formatProvenanceCountedPart(
  counted: readonly CountedKindEntry[],
): string {
  if (counted.length === 0) return "none";
  return counted
    .map((entry) => `${String(entry.count)} ${entry.name}`)
    .join(", ");
}

export type ArchetypeVersionEntry = {
  readonly name: string;
  readonly version: number;
};

type ArchetypeVersionsRefusal =
  | "empty"
  | "padded"
  | "entry-shape"
  | "source-name"
  | "repeated-name"
  | "unsafe-version";

type ArchetypeVersionsParseOutcome =
  | {
      readonly kind: "ok";
      readonly entries: readonly ArchetypeVersionEntry[];
    }
  | { readonly kind: "refused"; readonly refusal: ArchetypeVersionsRefusal };

export function parseArchetypeVersions(
  value: string,
): ArchetypeVersionsParseOutcome {
  if (value.length === 0) return { kind: "refused", refusal: "empty" };
  if (value.trim() !== value) return { kind: "refused", refusal: "padded" };
  const seen = new Set<string>();
  const entries: ArchetypeVersionEntry[] = [];
  for (const part of value.split(", ")) {
    const matched = archetypeVersionEntryPattern.exec(part);
    if (matched === null) return { kind: "refused", refusal: "entry-shape" };
    const name = matched[1] ?? "";
    if (!sourceNamePattern.test(name)) {
      return { kind: "refused", refusal: "source-name" };
    }
    if (seen.has(name)) return { kind: "refused", refusal: "repeated-name" };
    const version = Number(matched[2]);
    if (!Number.isSafeInteger(version)) {
      return { kind: "refused", refusal: "unsafe-version" };
    }
    seen.add(name);
    entries.push({ name, version });
  }
  return { kind: "ok", entries };
}

export function formatArchetypeVersions(
  versions: readonly ArchetypeVersionEntry[],
): string | null {
  if (versions.length === 0) return null;
  const entries = versions.map(
    (entry) => `${entry.name}@${String(entry.version)}`,
  );
  return `archetype versions ${entries.join(", ")}`;
}

export function formatProvenanceCoverageGap(
  gap: ProvenanceCoverageGap,
): string {
  return gap.firstLocalDate === gap.lastLocalDate
    ? `${gap.source} ${gap.firstLocalDate}`
    : `${gap.source} ${gap.firstLocalDate} to ${gap.lastLocalDate}`;
}
