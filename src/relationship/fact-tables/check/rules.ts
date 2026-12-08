import { contactValues } from "../../../contact-values/rules.ts";
import type { RecordId } from "../../../note-surface/rules.ts";
import type { EvidenceEntry } from "../../section/claim-evidence/rules.ts";
import type { WeeklyLogRowRecords } from "../../weekly-log/rules.ts";
import {
  type FactTableCheckSource,
  type ParsedStandingFactsBlock,
  type StandingFactRow,
  type StandingFactsBlockEntry,
  type TableRowNumber,
  standingFactsHeader,
  standingFactsHeading,
} from "../rules.ts";

type FactTableFindingKind =
  | "fact-table-header"
  | "fact-row-shape"
  | "fact-table-order"
  | "fact-since-invalid"
  | "fact-as-of-invalid"
  | "fact-held-by-contact"
  | "fact-contact-value"
  | "fact-group-invalid"
  | "fact-known-by-invalid"
  | "health-fact-observed"
  | "fact-evidence-empty"
  | "evidence-log-missing"
  | "evidence-log-other-record"
  | "evidence-undeclared-source"
  | "evidence-unknown-entry"
  | "shape-provenance-malformed"
  | "quote-run";

type FactTableFinding = {
  readonly kind: FactTableFindingKind;
  readonly detail: string;
  readonly line?: number;
  readonly isProvenance?: true;
};

const streetSuffixes = [
  "Street",
  "St",
  "Road",
  "Rd",
  "Avenue",
  "Ave",
  "Lane",
  "Ln",
  "Drive",
  "Dr",
  "Court",
  "Ct",
  "Way",
  "Place",
  "Pl",
  "Boulevard",
  "Blvd",
  "Crescent",
  "Cres",
  "Terrace",
  "Tce",
  "Close",
  "Parade",
  "Pde",
  "Highway",
  "Hwy",
].join("|");

const streetAddressPattern = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:Unit|Apt|Flat|Suite)\\s+\\d+[A-Za-z]?[\\s,]+)?\\d+[A-Za-z]?(?:\\/\\d+[A-Za-z]?)?\\s+[A-Z][A-Za-z'-]+(?:\\s+[A-Z][A-Za-z'-]+){0,3}\\s+(?:${streetSuffixes})\\.?(?![\\p{L}\\p{N}])`,
  "u",
);

const poBoxPattern =
  /(?<![\p{L}\p{N}])P\.?\s*O\.?\s*Box\s+\d+(?![\p{L}\p{N}])/iu;

function hasPostalAddress(text: string): boolean {
  return streetAddressPattern.test(text) || poBoxPattern.test(text);
}

function contactKindsInText(
  text: string,
): readonly ("phone" | "email" | "postal address")[] {
  const found: ("phone" | "email" | "postal address")[] = [];
  const detected = contactValues(text, { mode: "note-body" });
  if (detected.some((item) => item.kind === "phone")) {
    found.push("phone");
  }
  if (detected.some((item) => item.kind === "email")) {
    found.push("email");
  }
  if (hasPostalAddress(text)) {
    found.push("postal address");
  }
  return found;
}

function rowFindingsFor(
  row: StandingFactRow,
  hasQuoteRun: (text: string) => boolean,
): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [];
  for (const entry of row.rawEntries) {
    for (const contactKind of contactKindsInText(entry)) {
      findings.push({
        kind: "fact-contact-value",
        detail: `Standing facts row ${String(row.rowNumber)} contains a ${contactKind}. Repair: remove contact values from the table and keep them in your contact source.`,
        line: row.line,
      });
    }
  }
  if (row.parsed.kind === "wrong-shape") {
    findings.push({
      kind: "fact-row-shape",
      detail: `Standing facts row ${String(row.rowNumber)} has ${String(row.rawEntries.length)} entries; expected ${String(standingFactsHeader.length)} (${standingFactsHeader.join(" | ")}). Repair: keep exactly four pipe-separated entries on one line.`,
      line: row.line,
    });
    return findings;
  }
  const { fact, value, since, asOf } = row.parsed;
  if (
    fact.trim() === "" ||
    fact === "-" ||
    value.trim() === "" ||
    value === "-"
  ) {
    findings.push({
      kind: "fact-row-shape",
      detail: `Standing facts row ${String(row.rowNumber)} must have non-empty Fact and Value entries. Repair: provide both Fact and Value for row ${String(row.rowNumber)}.`,
      line: row.line,
    });
  }
  if (fact.trim().toLowerCase() === "birthday") {
    findings.push({
      kind: "fact-held-by-contact",
      detail: `Standing facts row ${String(row.rowNumber)} records a Birthday, which belongs in your contact source rather than the table. Repair: remove the Birthday row from Standing facts.`,
      line: row.line,
    });
  }
  if (since === null) {
    findings.push({
      kind: "fact-since-invalid",
      detail: `Standing facts row ${String(row.rowNumber)} has a malformed Since value. Repair: use "-", YYYY, YYYY-MM, YYYY-MM-DD, or a "<from>..<through>" span.`,
      line: row.line,
    });
  }
  if (asOf === null) {
    findings.push({
      kind: "fact-as-of-invalid",
      detail: `Standing facts row ${String(row.rowNumber)} has a malformed As of value. Repair: use a real YYYY-MM-DD date, optionally followed by " check".`,
      line: row.line,
    });
  }
  if (hasQuoteRun(fact) || hasQuoteRun(value)) {
    findings.push({
      kind: "quote-run",
      detail: `Standing facts row ${String(row.rowNumber)} carries a double-quoted run of four or more words. Repair: paraphrase the fact in plain words.`,
      line: row.line,
    });
  }
  return findings;
}

function evidenceEntryFinding(input: {
  readonly rowNumber: TableRowNumber;
  readonly entry: EvidenceEntry;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
}): FactTableFinding | null {
  const { rowNumber, entry, recordId, declaredSources, logRowRecords } = input;
  switch (entry.kind) {
    case "locator":
      if (declaredSources !== undefined && !declaredSources.has(entry.source)) {
        return {
          kind: "evidence-undeclared-source",
          detail: `Standing facts row ${String(rowNumber)} cites undeclared source "${entry.source}" in "${entry.raw}". Repair: declare "${entry.source}" in ingestion.sources or cite a declared source.`,
          isProvenance: true,
        };
      }
      return null;
    case "unknown":
      return {
        kind: "evidence-unknown-entry",
        detail: `Standing facts row ${String(rowNumber)} carries unknown evidence entry "${entry.raw}". Repair: cite a source locator, chapter reference, or weekly log reference.`,
        isProvenance: true,
      };
    case "log": {
      if (logRowRecords.kind === "unavailable") return null;
      const rowRecord = logRowRecords.records.get(entry.id);
      if (rowRecord === undefined) {
        return {
          kind: "evidence-log-missing",
          detail: `Standing facts row ${String(rowNumber)} cites "${entry.raw}", which does not match any weekly log row. Repair: cite an existing weekly log row ID for "${recordId}".`,
          isProvenance: true,
        };
      }
      if (rowRecord !== recordId) {
        return {
          kind: "evidence-log-other-record",
          detail: `Standing facts row ${String(rowNumber)} cites "${entry.raw}", which belongs to record "${rowRecord}", not "${recordId}". Repair: cite only weekly log rows belonging to "${recordId}".`,
          isProvenance: true,
        };
      }
      return null;
    }
    case "chapter":
      return null;
    default: {
      const unhandled: never = entry;
      return unhandled;
    }
  }
}

function rowAlignmentFindingsFor(input: {
  readonly visibleRows: readonly StandingFactRow[];
  readonly meta: StandingFactsBlockEntry;
}): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [];
  const visibleRowNumbers = new Set(
    input.visibleRows.map((row) => row.rowNumber),
  );
  const metaRowNumbers = new Set<TableRowNumber>(input.meta.rows.keys());
  for (const fault of input.meta.faults) {
    if (fault.rowNumber !== null) {
      metaRowNumbers.add(fault.rowNumber);
    }
  }
  for (const row of input.visibleRows) {
    if (!metaRowNumbers.has(row.rowNumber)) {
      findings.push({
        kind: "shape-provenance-malformed",
        detail: `Standing facts row ${String(row.rowNumber)} has no matching block-entry metadata. Repair: include "row ${String(row.rowNumber)}: group=<group>; known-by=<known-by>; evidence=<entries>" in the Standing facts provenance line.`,
        line: row.line,
        isProvenance: true,
      });
    }
  }
  for (const rowNumber of metaRowNumbers) {
    if (!visibleRowNumbers.has(rowNumber)) {
      findings.push({
        kind: "shape-provenance-malformed",
        detail: `Standing facts block-entry metadata names row ${String(rowNumber)}, which does not exist in the visible table. Repair: remove row ${String(rowNumber)} from the Standing facts provenance line or align row numbers with the table.`,
        isProvenance: true,
      });
    }
  }
  return findings;
}

function blockMetaFindingsFor(input: {
  readonly visibleRows: readonly StandingFactRow[];
  readonly meta: StandingFactsBlockEntry;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
}): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [
    ...input.meta.faults.map((fault) => ({
      kind: fault.kind,
      detail: fault.detail,
      isProvenance: true as const,
    })),
    ...rowAlignmentFindingsFor({
      visibleRows: input.visibleRows,
      meta: input.meta,
    }),
  ];
  for (const rowMeta of input.meta.rows.values()) {
    for (const entry of rowMeta.evidence) {
      const finding = evidenceEntryFinding({
        rowNumber: rowMeta.rowNumber,
        entry,
        recordId: input.recordId,
        ...(input.declaredSources === undefined
          ? {}
          : { declaredSources: input.declaredSources }),
        logRowRecords: input.logRowRecords,
      });
      if (finding !== null) findings.push(finding);
    }
  }
  return findings;
}

export function standingFactsFindings(input: {
  readonly parsed: ParsedStandingFactsBlock;
  readonly headingLine: number;
  readonly recordId: RecordId;
  readonly source: FactTableCheckSource;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly hasQuoteRun: (text: string) => boolean;
}): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [];
  if (!input.parsed.headerValid || !input.parsed.separatorValid) {
    findings.push({
      kind: "fact-table-header",
      detail: `Standing facts must start with the exact Markdown header "| ${standingFactsHeader.join(" | ")} |" followed by a separator row. Repair: use the four-part header "${standingFactsHeader.join(" | ")}".`,
      line: input.parsed.headerLine ?? input.headingLine,
    });
  }
  for (const unexpected of input.parsed.unexpectedLines) {
    findings.push({
      kind: "fact-row-shape",
      detail: `Standing facts contains a non-table line. Repair: keep only Markdown table rows inside "${standingFactsHeading}".`,
      line: unexpected.line,
    });
  }
  for (const row of input.parsed.rows) {
    findings.push(...rowFindingsFor(row, input.hasQuoteRun));
  }
  if (input.source.kind === "with-store") {
    const meta = input.source.blockEntries.get(standingFactsHeading);
    if (meta !== undefined) {
      findings.push(
        ...blockMetaFindingsFor({
          visibleRows: input.parsed.rows,
          meta,
          recordId: input.recordId,
          ...(input.declaredSources === undefined
            ? {}
            : { declaredSources: input.declaredSources }),
          logRowRecords: input.logRowRecords,
        }),
      );
    }
  }
  return findings;
}
