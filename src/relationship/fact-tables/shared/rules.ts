import { z } from "zod";
import {
  type LocalDay,
  parseLocalDay,
} from "../../../shared/local-day/rules.ts";
import { hasControlCharacter } from "../../../shared/text/rules.ts";
import type { SectionBodyLine } from "../../section/body/rules.ts";
import {
  type EvidenceEntry,
  parseEvidenceEntry,
} from "../../section/claim-evidence/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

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

const wireClassifiedRowMetaSchema = z
  .object({
    group: z.string(),
    "known-by": z.string(),
    evidence: z.string(),
  })
  .strict();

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

export type NonEmptyEvidence = readonly [EvidenceEntry, ...EvidenceEntry[]];
export type AsOfDate = {
  readonly date: LocalDay;
  readonly mark: "confirmed" | "check";
};

type FactTableMetaFaultKind =
  | "fact-group-invalid"
  | "fact-known-by-invalid"
  | "health-fact-observed"
  | "fact-evidence-empty"
  | "shape-provenance-malformed";

export type FactTableEntryFault = {
  readonly kind: FactTableMetaFaultKind;
  readonly rowNumber: TableRowNumber | null;
  readonly detail: string;
};

type ClassifiedFactRowMeta = {
  readonly rowNumber: TableRowNumber;
  readonly classification: StandingFactClassification;
  readonly evidence: NonEmptyEvidence;
};

export type FactGroupBlockEntry = {
  readonly rows: ReadonlyMap<TableRowNumber, ClassifiedFactRowMeta>;
  readonly faults: readonly FactTableEntryFault[];
};

export type RawTableRowEntry = {
  readonly rowNumber: TableRowNumber;
  readonly line: number;
  readonly rawEntries: readonly string[] | null;
};

type ParsedTableShell = {
  readonly headerLine: number | null;
  readonly headerEntries: readonly string[] | null;
  readonly headerValid: boolean;
  readonly separatorValid: boolean;
  readonly unexpectedLines: readonly SectionBodyLine[];
  readonly rawRows: readonly RawTableRowEntry[];
};

const separatorEntryPattern = /^:?-{3,}:?$/;
const rowMetaHeaderPattern = /^row ([1-9]\d*): (.+)$/;

function parseTableRowNumber(value: unknown): TableRowNumber | null {
  const parsed = tableRowNumberSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function splitTableInner(inner: string): readonly string[] | null {
  const parts: string[] = [];
  let current = "";
  for (let index = 0; index < inner.length; index += 1) {
    const ch = inner[index] ?? "";
    if (ch === "\\") {
      const next = inner[index + 1];
      if (next === undefined) return null;
      current += next === "|" || next === "\\" ? next : `\\${next}`;
      index += 1;
      continue;
    }
    if (ch === "|") {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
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

export function parseAsOfDate(raw: string): AsOfDate | null {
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

function isHeaderMatching(
  entries: readonly string[],
  expectedHeader: readonly string[],
): boolean {
  return (
    entries.length === expectedHeader.length &&
    entries.every((entry, index) => entry === expectedHeader[index])
  );
}

function isSeparatorRow(
  entries: readonly string[] | null,
  expectedLength: number,
): boolean {
  return (
    entries !== null &&
    entries.length === expectedLength &&
    entries.every((entry) => separatorEntryPattern.test(entry))
  );
}

export function parseFactTableLines(input: {
  readonly bodyLines: readonly SectionBodyLine[];
  readonly expectedHeader: readonly string[];
}): ParsedTableShell {
  const nonEmpty = input.bodyLines.filter((entry) => entry.text.trim() !== "");
  const first = nonEmpty[0];
  if (first === undefined) {
    return {
      headerLine: null,
      headerEntries: null,
      headerValid: false,
      separatorValid: false,
      unexpectedLines: [],
      rawRows: [],
    };
  }
  const headerEntries = splitTableRow(first.text);
  const headerValid =
    headerEntries !== null &&
    isHeaderMatching(headerEntries, input.expectedHeader);
  const second = nonEmpty[1];
  const separatorEntries =
    second === undefined ? null : splitTableRow(second.text);
  const expectedLength = headerEntries?.length ?? input.expectedHeader.length;
  const separatorValid = isSeparatorRow(separatorEntries, expectedLength);
  const dataStartIndex = separatorValid ? 2 : 1;
  const rawRows: RawTableRowEntry[] = [];
  const unexpectedLines: SectionBodyLine[] = [];
  let rowIndex = 0;

  for (let index = dataStartIndex; index < nonEmpty.length; index += 1) {
    const entry = nonEmpty[index];
    if (entry === undefined) continue;
    if (!entry.text.trim().startsWith("|")) {
      unexpectedLines.push(entry);
      continue;
    }
    rowIndex += 1;
    const rowNumber = tableRowNumberSchema.parse(rowIndex);
    rawRows.push({
      rowNumber,
      line: entry.line,
      rawEntries: splitTableRow(entry.text),
    });
  }

  return {
    headerLine: first.line,
    headerEntries,
    headerValid,
    separatorValid,
    unexpectedLines,
    rawRows,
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

export function parseNonEmptyEvidence(raw: string): NonEmptyEvidence | null {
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
  return first === undefined ? null : [first, ...parsed.slice(1)];
}

export function parseKeyValuePairs(
  body: string,
): ReadonlyMap<string, string> | null {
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

export function parseRowEntryHeader(segment: string):
  | {
      readonly ok: true;
      readonly rowNumber: TableRowNumber;
      readonly body: string;
    }
  | { readonly ok: false; readonly reason: "syntax" | "number" } {
  const matched = rowMetaHeaderPattern.exec(segment);
  if (matched === null) return { ok: false, reason: "syntax" };
  const rowNumber = parseTableRowNumber(Number.parseInt(matched[1] ?? "", 10));
  return rowNumber === null
    ? { ok: false, reason: "number" }
    : { ok: true, rowNumber, body: matched[2] ?? "" };
}

function parseOneClassifiedRowMetaSegment(input: {
  readonly tableHeading: string;
  readonly segment: string;
  readonly rows: Map<TableRowNumber, ClassifiedFactRowMeta>;
  readonly faults: FactTableEntryFault[];
}): void {
  const header = parseRowEntryHeader(input.segment);
  if (!header.ok) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: null,
      detail:
        header.reason === "syntax"
          ? `${input.tableHeading} block entry must list rows as "row <N>: group=<group>; known-by=<known-by>; evidence=<entries>" joined by " | ".`
          : `${input.tableHeading} block entry has an invalid row number.`,
    });
    return;
  }
  const parsedNumber = header.rowNumber;
  if (input.rows.has(parsedNumber)) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: parsedNumber,
      detail: `${input.tableHeading} block entry lists row ${String(parsedNumber)} more than once.`,
    });
    return;
  }
  const rawPairs = parseKeyValuePairs(header.body);
  const hasExactKeys =
    rawPairs !== null &&
    rawPairs.size === 3 &&
    rawPairs.has("group") &&
    rawPairs.has("known-by") &&
    rawPairs.has("evidence");
  const wire = hasExactKeys
    ? wireClassifiedRowMetaSchema.safeParse({
        group: rawPairs.get("group"),
        "known-by": rawPairs.get("known-by"),
        evidence: rawPairs.get("evidence"),
      })
    : { success: false as const };
  if (!wire.success) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: parsedNumber,
      detail: `${input.tableHeading} block entry for row ${String(parsedNumber)} must specify exactly group, known-by, and evidence.`,
    });
    return;
  }
  const rawGroup = wire.data.group;
  const rawKnownBy = wire.data["known-by"];
  const rawEvidence = wire.data.evidence;

  const groupResult = factGroupSchema.safeParse(rawGroup);
  const knownByResult = factKnownBySchema.safeParse(rawKnownBy);
  const evidence = parseNonEmptyEvidence(rawEvidence);
  const addFault = (
    kind: FactTableEntryFault["kind"],
    problem: string,
    repair: string,
  ): void => {
    input.faults.push({
      kind,
      rowNumber: parsedNumber,
      detail: refusalLine({ problem, repair }),
    });
  };

  if (!groupResult.success)
    addFault(
      "fact-group-invalid",
      `${input.tableHeading} row ${String(parsedNumber)} has unknown fact group "${rawGroup}".`,
      "use one of identity, people-and-animals, health, dates, situation, or preferences.",
    );
  if (!knownByResult.success)
    addFault(
      "fact-known-by-invalid",
      `${input.tableHeading} row ${String(parsedNumber)} has unknown known-by value "${rawKnownBy}".`,
      "use said, observed, or document.",
    );
  if (evidence === null)
    addFault(
      "fact-evidence-empty",
      `${input.tableHeading} row ${String(parsedNumber)} must carry at least one evidence entry.`,
      "cite a source locator, chapter reference, or weekly log reference.",
    );
  if (!groupResult.success || !knownByResult.success) return;

  const classification = classifyStandingFact({
    factGroup: groupResult.data,
    knownBy: knownByResult.data,
  });
  if (classification === null) {
    addFault(
      "health-fact-observed",
      `${input.tableHeading} row ${String(parsedNumber)} has fact group "health" with known-by "observed".`,
      'record a health fact only with known-by "said" or "document" after owner confirmation.',
    );
    return;
  }
  if (evidence === null) return;

  input.rows.set(parsedNumber, {
    rowNumber: parsedNumber,
    classification,
    evidence,
  });
}

type RowAlignmentMismatch =
  | {
      readonly kind: "missing-meta";
      readonly rowNumber: TableRowNumber;
      readonly line: number;
    }
  | { readonly kind: "extra-meta"; readonly rowNumber: TableRowNumber };

export function rowEntryMismatchList(input: {
  readonly visibleRows: readonly {
    readonly rowNumber: TableRowNumber;
    readonly line: number;
  }[];
  readonly metaRowKeys: Iterable<TableRowNumber>;
  readonly faults: readonly FactTableEntryFault[];
}): readonly RowAlignmentMismatch[] {
  const visibleRowNumbers = new Set(
    input.visibleRows.map((row) => row.rowNumber),
  );
  const metaRowNumbers = new Set<TableRowNumber>(input.metaRowKeys);
  for (const fault of input.faults)
    if (fault.rowNumber !== null) metaRowNumbers.add(fault.rowNumber);
  const mismatches: RowAlignmentMismatch[] = [];
  for (const row of input.visibleRows)
    if (!metaRowNumbers.has(row.rowNumber))
      mismatches.push({
        kind: "missing-meta",
        rowNumber: row.rowNumber,
        line: row.line,
      });
  for (const rowNumber of metaRowNumbers)
    if (!visibleRowNumbers.has(rowNumber))
      mismatches.push({ kind: "extra-meta", rowNumber });
  return mismatches;
}

export function extractValidRowEntries(
  raw: RawTableRowEntry,
  expectedLength: number,
): readonly string[] | null {
  return raw.rawEntries !== null && raw.rawEntries.length === expectedLength
    ? raw.rawEntries
    : null;
}

export function parseBlockEntryLines<TMeta>(input: {
  readonly raw: string;
  readonly tableHeading: string;
  readonly parseSegment: (
    segment: string,
    rows: Map<TableRowNumber, TMeta>,
    faults: FactTableEntryFault[],
  ) => void;
}): {
  readonly rows: ReadonlyMap<TableRowNumber, TMeta>;
  readonly faults: readonly FactTableEntryFault[];
} {
  const trimmed = input.raw.trim();
  if (trimmed === "none") return { rows: new Map(), faults: [] };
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
          detail: `${input.tableHeading} block entry must be a non-empty single line with no surrounding whitespace or control characters.`,
        },
      ],
    };
  }
  const rows = new Map<TableRowNumber, TMeta>();
  const faults: FactTableEntryFault[] = [];
  for (const segment of trimmed.split(" | "))
    input.parseSegment(segment, rows, faults);
  return { rows, faults };
}

export function parseFactGroupBlockEntry(input: {
  readonly raw: string;
  readonly tableHeading: string;
}): FactGroupBlockEntry {
  return parseBlockEntryLines<ClassifiedFactRowMeta>({
    raw: input.raw,
    tableHeading: input.tableHeading,
    parseSegment: (segment, rows, faults) =>
      parseOneClassifiedRowMetaSegment({
        tableHeading: input.tableHeading,
        segment,
        rows,
        faults,
      }),
  });
}
