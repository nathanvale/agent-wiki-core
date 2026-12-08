import { z } from "zod";
import { type LocalDay, parseLocalDay } from "../../shared/local-day/rules.ts";
import { hasControlCharacter } from "../../shared/text/rules.ts";
import type { SectionBodyLine } from "../section/body/rules.ts";
import {
  type EvidenceEntry,
  parseEvidenceEntry,
} from "../section/claim-evidence/rules.ts";
import { type LogEventDate, parseEventDate } from "../weekly-log/rules.ts";

export const standingFactsHeading = "Standing facts";

export const standingFactsHeader = [
  "Fact",
  "Value",
  "Since",
  "As of",
] as const satisfies readonly string[];

const ageLimitDaysSchema = z.int().min(1).brand<"AgeLimitDays">();
const tableRowNumberSchema = z.int().min(1).brand<"TableRowNumber">();

const factGroupSchema = z.enum([
  "identity",
  "people-and-animals",
  "health",
  "dates",
  "situation",
  "preferences",
]);

const factKnownBySchema = z.enum(["said", "observed", "document"]);

const wireRowMetaSchema = z
  .object({
    group: z.string(),
    "known-by": z.string(),
    evidence: z.string(),
  })
  .strict();

export type AgeLimitDays = z.infer<typeof ageLimitDaysSchema>;
export type TableRowNumber = z.infer<typeof tableRowNumberSchema>;
export type FactGroup = z.infer<typeof factGroupSchema>;
type FactKnownBy = z.infer<typeof factKnownBySchema>;

type StandingFactClassification =
  | {
      readonly factGroup: "health";
      readonly knownBy: "said" | "document";
    }
  | {
      readonly factGroup: Exclude<FactGroup, "health">;
      readonly knownBy: FactKnownBy;
    };

type NonEmptyEvidence = readonly [EvidenceEntry, ...EvidenceEntry[]];

type AsOfDate = {
  readonly date: LocalDay;
  readonly mark: "confirmed" | "check";
};

type FactAgePolicy =
  | { readonly kind: "expires"; readonly limitDays: AgeLimitDays }
  | { readonly kind: "never-stale" };

const situationAgeLimitDays: AgeLimitDays = ageLimitDaysSchema.parse(183);
const standardAgeLimitDays: AgeLimitDays = ageLimitDaysSchema.parse(365);

export const standingFactAgeLimits: Readonly<Record<FactGroup, FactAgePolicy>> =
  {
    identity: { kind: "expires", limitDays: standardAgeLimitDays },
    "people-and-animals": { kind: "expires", limitDays: standardAgeLimitDays },
    health: { kind: "expires", limitDays: standardAgeLimitDays },
    dates: { kind: "never-stale" },
    situation: { kind: "expires", limitDays: situationAgeLimitDays },
    preferences: { kind: "expires", limitDays: standardAgeLimitDays },
  };

function parseTableRowNumber(value: unknown): TableRowNumber | null {
  const parsed = tableRowNumberSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

type StandingFactRowMeta = {
  readonly rowNumber: TableRowNumber;
  readonly classification: StandingFactClassification;
  readonly evidence: NonEmptyEvidence;
};

type FactTableMetaFaultKind =
  | "fact-group-invalid"
  | "fact-known-by-invalid"
  | "health-fact-observed"
  | "fact-evidence-empty"
  | "shape-provenance-malformed";

type FactTableMetaFault = {
  readonly kind: FactTableMetaFaultKind;
  readonly rowNumber: TableRowNumber | null;
  readonly detail: string;
};

export type StandingFactsBlockEntry = {
  readonly rows: ReadonlyMap<TableRowNumber, StandingFactRowMeta>;
  readonly faults: readonly FactTableMetaFault[];
};

export type FactTableCheckSource =
  | {
      readonly kind: "with-store";
      readonly blockEntries: ReadonlyMap<string, StandingFactsBlockEntry>;
    }
  | { readonly kind: "markdown-only" };

export type StandingFactRow = {
  readonly rowNumber: TableRowNumber;
  readonly line: number;
  readonly rawEntries: readonly string[];
  readonly parsed:
    | {
        readonly kind: "valid-shape";
        readonly fact: string;
        readonly value: string;
        readonly sinceRaw: string;
        readonly since: LogEventDate | null;
        readonly asOfRaw: string;
        readonly asOf: AsOfDate | null;
      }
    | { readonly kind: "wrong-shape" };
};

export type ParsedStandingFactsBlock = {
  readonly headerLine: number | null;
  readonly headerEntries: readonly string[] | null;
  readonly headerValid: boolean;
  readonly separatorValid: boolean;
  readonly unexpectedLines: readonly SectionBodyLine[];
  readonly rows: readonly StandingFactRow[];
};

const separatorEntryPattern = /^:?-{3,}:?$/;
const rowMetaHeaderPattern = /^row ([1-9]\d*): (.+)$/;

function splitTableInner(inner: string): readonly string[] | null {
  const parts: string[] = [];
  let current = "";
  let index = 0;
  while (index < inner.length) {
    const ch = inner[index] ?? "";
    if (ch === "\\") {
      const next = inner[index + 1];
      if (next === undefined) return null;
      current += next === "|" || next === "\\" ? next : `\\${next}`;
      index += 2;
      continue;
    }
    if (ch === "|") {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
    index += 1;
  }
  parts.push(current.trim());
  return parts;
}

function splitTableRow(rawLine: string): readonly string[] | null {
  if (rawLine.includes("\n") || rawLine.includes("\r")) return null;
  if (hasControlCharacter(rawLine)) return null;
  const trimmed = rawLine.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;
  return splitTableInner(trimmed.slice(1, -1));
}

function parseAsOfDate(raw: string): AsOfDate | null {
  const trimmed = raw.trim();
  if (trimmed !== raw || trimmed.length === 0) return null;
  const spaceIndex = trimmed.indexOf(" ");
  if (spaceIndex === -1) {
    const day = parseLocalDay(trimmed);
    return day === null ? null : { date: day, mark: "confirmed" };
  }
  const datePart = trimmed.slice(0, spaceIndex);
  const markPart = trimmed.slice(spaceIndex + 1);
  if (markPart !== "check") return null;
  const day = parseLocalDay(datePart);
  return day === null ? null : { date: day, mark: "check" };
}

function isHeaderMatching(entries: readonly string[]): boolean {
  if (entries.length !== standingFactsHeader.length) return false;
  for (let index = 0; index < standingFactsHeader.length; index += 1) {
    if (entries[index] !== standingFactsHeader[index]) return false;
  }
  return true;
}

function isSeparatorRow(
  entries: readonly string[] | null,
  expectedLength: number,
): boolean {
  if (entries === null || entries.length !== expectedLength) return false;
  return entries.every((entry) => separatorEntryPattern.test(entry));
}

function parseTableDataRow(input: {
  readonly line: SectionBodyLine;
  readonly rowNumber: TableRowNumber;
}): StandingFactRow {
  const entries = splitTableRow(input.line.text);
  if (entries === null) {
    return {
      rowNumber: input.rowNumber,
      line: input.line.line,
      rawEntries: [],
      parsed: { kind: "wrong-shape" },
    };
  }
  if (entries.length !== standingFactsHeader.length) {
    return {
      rowNumber: input.rowNumber,
      line: input.line.line,
      rawEntries: entries,
      parsed: { kind: "wrong-shape" },
    };
  }
  const fact = entries[0] ?? "";
  const value = entries[1] ?? "";
  const sinceRaw = entries[2] ?? "";
  const asOfRaw = entries[3] ?? "";
  return {
    rowNumber: input.rowNumber,
    line: input.line.line,
    rawEntries: entries,
    parsed: {
      kind: "valid-shape",
      fact,
      value,
      sinceRaw,
      since: parseEventDate(sinceRaw),
      asOfRaw,
      asOf: parseAsOfDate(asOfRaw),
    },
  };
}

export function parseStandingFactsBlock(input: {
  readonly bodyLines: readonly SectionBodyLine[];
}): ParsedStandingFactsBlock {
  const nonEmpty = input.bodyLines.filter((entry) => entry.text.trim() !== "");
  const first = nonEmpty[0];
  if (first === undefined) {
    return {
      headerLine: null,
      headerEntries: null,
      headerValid: false,
      separatorValid: false,
      unexpectedLines: [],
      rows: [],
    };
  }
  const headerEntries = splitTableRow(first.text);
  const headerValid = headerEntries !== null && isHeaderMatching(headerEntries);
  const second = nonEmpty[1];
  const separatorEntries =
    second === undefined ? null : splitTableRow(second.text);
  const expectedLength = headerEntries?.length ?? standingFactsHeader.length;
  const separatorValid = isSeparatorRow(separatorEntries, expectedLength);
  const dataStartIndex = separatorValid ? 2 : 1;
  const rows: StandingFactRow[] = [];
  const unexpectedLines: SectionBodyLine[] = [];
  let rowIndex = 0;

  for (let index = dataStartIndex; index < nonEmpty.length; index += 1) {
    const entry = nonEmpty[index];
    if (entry === undefined) continue;
    const trimmed = entry.text.trim();
    if (!trimmed.startsWith("|")) {
      unexpectedLines.push(entry);
      continue;
    }
    rowIndex += 1;
    const rowNumber = tableRowNumberSchema.parse(rowIndex);
    rows.push(parseTableDataRow({ line: entry, rowNumber }));
  }

  return {
    headerLine: first.line,
    headerEntries,
    headerValid,
    separatorValid,
    unexpectedLines,
    rows,
  };
}

function classifyStandingFact(input: {
  readonly factGroup: FactGroup;
  readonly knownBy: FactKnownBy;
}): StandingFactClassification | null {
  if (input.factGroup === "health") {
    if (input.knownBy === "observed") return null;
    return { factGroup: "health", knownBy: input.knownBy };
  }
  return { factGroup: input.factGroup, knownBy: input.knownBy };
}

function parseNonEmptyEvidence(raw: string): NonEmptyEvidence | null {
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed === "-" ||
    trimmed === "none" ||
    hasControlCharacter(trimmed)
  ) {
    return null;
  }
  const parts = trimmed.split(", ");
  const parsed: EvidenceEntry[] = [];
  for (const part of parts) {
    if (
      part.length === 0 ||
      part.trim() !== part ||
      part.includes("|") ||
      part.includes(";")
    ) {
      return null;
    }
    parsed.push(parseEvidenceEntry(part));
  }
  const first = parsed[0];
  if (first === undefined) return null;
  return [first, ...parsed.slice(1)];
}

function parseKeyValuePairs(body: string): ReadonlyMap<string, string> | null {
  const pairs = new Map<string, string>();
  for (const part of body.split("; ")) {
    const equalsIndex = part.indexOf("=");
    if (equalsIndex <= 0) return null;
    const key = part.slice(0, equalsIndex).trim();
    const value = part.slice(equalsIndex + 1).trim();
    if (key.length === 0 || pairs.has(key)) return null;
    pairs.set(key, value);
  }
  return pairs;
}

function parseOneRowMetaSegment(input: {
  readonly segment: string;
  readonly rows: Map<TableRowNumber, StandingFactRowMeta>;
  readonly faults: FactTableMetaFault[];
}): void {
  const matched = rowMetaHeaderPattern.exec(input.segment);
  if (matched === null) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: null,
      detail:
        'Standing facts block entry must list rows as "row <N>: group=<group>; known-by=<known-by>; evidence=<entries>" joined by " | ".',
    });
    return;
  }
  const parsedNumber = parseTableRowNumber(
    Number.parseInt(matched[1] ?? "", 10),
  );
  if (parsedNumber === null) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: null,
      detail: "Standing facts block entry has an invalid row number.",
    });
    return;
  }
  if (input.rows.has(parsedNumber)) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: parsedNumber,
      detail: `Standing facts block entry lists row ${String(parsedNumber)} more than once.`,
    });
    return;
  }
  const rawPairs = parseKeyValuePairs(matched[2] ?? "");
  const hasExactKeys =
    rawPairs !== null &&
    rawPairs.size === 3 &&
    rawPairs.has("group") &&
    rawPairs.has("known-by") &&
    rawPairs.has("evidence");
  const wire = hasExactKeys
    ? wireRowMetaSchema.safeParse({
        group: rawPairs.get("group"),
        "known-by": rawPairs.get("known-by"),
        evidence: rawPairs.get("evidence"),
      })
    : { success: false as const };
  if (!wire.success) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: parsedNumber,
      detail: `Standing facts block entry for row ${String(parsedNumber)} must specify exactly group, known-by, and evidence.`,
    });
    return;
  }
  const rawGroup = wire.data.group;
  const rawKnownBy = wire.data["known-by"];
  const rawEvidence = wire.data.evidence;

  const groupResult = factGroupSchema.safeParse(rawGroup);
  const knownByResult = factKnownBySchema.safeParse(rawKnownBy);
  const evidence = parseNonEmptyEvidence(rawEvidence);

  if (!groupResult.success) {
    input.faults.push({
      kind: "fact-group-invalid",
      rowNumber: parsedNumber,
      detail: `Standing facts row ${String(parsedNumber)} has unknown fact group "${rawGroup}". Repair: use one of identity, people-and-animals, health, dates, situation, or preferences.`,
    });
  }
  if (!knownByResult.success) {
    input.faults.push({
      kind: "fact-known-by-invalid",
      rowNumber: parsedNumber,
      detail: `Standing facts row ${String(parsedNumber)} has unknown known-by value "${rawKnownBy}". Repair: use said, observed, or document.`,
    });
  }
  if (evidence === null) {
    input.faults.push({
      kind: "fact-evidence-empty",
      rowNumber: parsedNumber,
      detail: `Standing facts row ${String(parsedNumber)} must carry at least one evidence entry. Repair: cite a source locator, chapter reference, or weekly log reference.`,
    });
  }
  if (!groupResult.success || !knownByResult.success) return;

  const classification = classifyStandingFact({
    factGroup: groupResult.data,
    knownBy: knownByResult.data,
  });
  if (classification === null) {
    input.faults.push({
      kind: "health-fact-observed",
      rowNumber: parsedNumber,
      detail: `Standing facts row ${String(parsedNumber)} has fact group "health" with known-by "observed". Repair: record a health fact only with known-by "said" or "document" after owner confirmation.`,
    });
    return;
  }
  if (evidence === null) return;

  input.rows.set(parsedNumber, {
    rowNumber: parsedNumber,
    classification,
    evidence,
  });
}

export function parseStandingFactsBlockEntry(input: {
  readonly raw: string;
}): StandingFactsBlockEntry {
  const trimmed = input.raw.trim();
  if (trimmed === "none") {
    return { rows: new Map(), faults: [] };
  }
  if (
    trimmed.length === 0 ||
    trimmed !== input.raw ||
    hasControlCharacter(trimmed)
  ) {
    return {
      rows: new Map(),
      faults: [
        {
          kind: "shape-provenance-malformed",
          rowNumber: null,
          detail:
            "Standing facts block entry must be a non-empty single line with no surrounding whitespace or control characters.",
        },
      ],
    };
  }
  const rows = new Map<TableRowNumber, StandingFactRowMeta>();
  const faults: FactTableMetaFault[] = [];
  for (const segment of trimmed.split(" | ")) {
    parseOneRowMetaSegment({ segment, rows, faults });
  }
  return { rows, faults };
}
