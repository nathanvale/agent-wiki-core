import { contactValues } from "../../../../contact-values/rules.ts";
import type { RecordId } from "../../../../note-surface/rules.ts";
import type { SectionBodyLine } from "../../../section/body/rules.ts";
import type { EvidenceEntry } from "../../../section/claim-evidence/rules.ts";
import type { WeeklyLogRowRecords } from "../../../weekly-log/rules.ts";
import {
  type FactTableEntryFault,
  type NonEmptyEvidence,
  type TableRowNumber,
  rowEntryMismatchList,
} from "../../shared/rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

type FactTableFindingKind =
  | "fact-table-header"
  | "fact-row-shape"
  | "fact-table-order"
  | "fact-since-invalid"
  | "fact-until-invalid"
  | "fact-as-of-invalid"
  | "plan-status-invalid"
  | "fact-held-by-contact"
  | "fact-contact-value"
  | "fact-group-invalid"
  | "fact-known-by-invalid"
  | "health-fact-observed"
  | "fact-evidence-empty"
  | "evidence-log-missing"
  | "evidence-log-other-record"
  | "evidence-undeclared-source"
  | "evidence-link-malformed"
  | "evidence-unknown-entry"
  | "shape-provenance-malformed"
  | "quote-run"
  | "label-word";

export type FactTableFinding = {
  readonly kind: FactTableFindingKind;
  readonly detail: string;
  readonly line?: number;
  readonly isProvenance?: true;
};

type EvidencedRowMeta = {
  readonly rowNumber: TableRowNumber;
  readonly evidence: NonEmptyEvidence;
};

type GenericBlockEntry = {
  readonly rows: ReadonlyMap<TableRowNumber, EvidencedRowMeta>;
  readonly faults: readonly FactTableEntryFault[];
};

type VisibleRowSummary = {
  readonly rowNumber: TableRowNumber;
  readonly line: number;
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

export function contactValueFindingsForRow(input: {
  readonly tableHeading: string;
  readonly rowNumber: TableRowNumber;
  readonly line: number;
  readonly rawEntries: readonly string[];
}): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [];
  for (const entry of input.rawEntries) {
    for (const contactKind of contactKindsInText(entry)) {
      findings.push({
        kind: "fact-contact-value",
        detail: refusalLine({
          problem: `${input.tableHeading} row ${String(input.rowNumber)} contains a ${contactKind}.`,
          repair:
            "remove contact values from the table and keep them in your contact source.",
        }),
        line: input.line,
      });
    }
  }
  return findings;
}

export function headerAndUnexpectedFindingsFor(input: {
  readonly tableHeading: string;
  readonly expectedHeader: readonly string[];
  readonly headerLine: number | null;
  readonly headingLine: number;
  readonly headerValid: boolean;
  readonly separatorValid: boolean;
  readonly unexpectedLines: readonly SectionBodyLine[];
}): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [];
  if (!input.headerValid || !input.separatorValid) {
    findings.push({
      kind: "fact-table-header",
      detail: refusalLine({
        problem: `${input.tableHeading} must start with the exact Markdown header "| ${input.expectedHeader.join(" | ")} |" followed by a separator row.`,
        repair: `use the header "${input.expectedHeader.join(" | ")}".`,
      }),
      line: input.headerLine ?? input.headingLine,
    });
  }
  for (const unexpected of input.unexpectedLines) {
    findings.push({
      kind: "fact-row-shape",
      detail: refusalLine({
        problem: `${input.tableHeading} contains a non-table line.`,
        repair: `keep only Markdown table rows inside "${input.tableHeading}".`,
      }),
      line: unexpected.line,
    });
  }
  return findings;
}

export function evidenceEntryFinding(input: {
  readonly tableHeading: string;
  readonly rowNumber: TableRowNumber;
  readonly entry: EvidenceEntry;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
}): FactTableFinding | null {
  const {
    tableHeading,
    rowNumber,
    entry,
    recordId,
    declaredSources,
    logRowRecords,
  } = input;
  switch (entry.kind) {
    case "locator":
      if (declaredSources !== undefined && !declaredSources.has(entry.source)) {
        return {
          kind: "evidence-undeclared-source",
          detail: refusalLine({
            problem: `${tableHeading} row ${String(rowNumber)} cites undeclared source "${entry.source}" in "${entry.raw}".`,
            repair: `declare "${entry.source}" in ingestion.sources or cite a declared source.`,
          }),
          isProvenance: true,
        };
      }
      return null;
    case "link-malformed":
      return {
        kind: "evidence-link-malformed",
        detail: refusalLine({
          problem: `${tableHeading} row ${String(rowNumber)} carries malformed link reference "${entry.raw}".`,
          repair:
            'cite a valid link reference ("link x" followed by 24 lowercase hex digits) or remove it.',
        }),
        isProvenance: true,
      };
    case "link":
    case "contact":
    case "unknown":
      return {
        kind: "evidence-unknown-entry",
        detail: refusalLine({
          problem: `${tableHeading} row ${String(rowNumber)} carries unknown evidence entry "${entry.raw}".`,
          repair:
            "cite a source locator, chapter reference, or weekly log reference.",
        }),
        isProvenance: true,
      };
    case "log": {
      if (logRowRecords.kind === "unavailable") return null;
      const rowRecord = logRowRecords.records.get(entry.id);
      if (rowRecord === undefined) {
        return {
          kind: "evidence-log-missing",
          detail: refusalLine({
            problem: `${tableHeading} row ${String(rowNumber)} cites "${entry.raw}", which does not match any weekly log row.`,
            repair: `cite an existing weekly log row ID for "${recordId}".`,
          }),
          isProvenance: true,
        };
      }
      if (rowRecord !== recordId) {
        return {
          kind: "evidence-log-other-record",
          detail: refusalLine({
            problem: `${tableHeading} row ${String(rowNumber)} cites "${entry.raw}", which belongs to record "${rowRecord}", not "${recordId}".`,
            repair: `cite only weekly log rows belonging to "${recordId}".`,
          }),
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

function alignmentFindingsFor(input: {
  readonly tableHeading: string;
  readonly missingRowExample: string;
  readonly visibleRows: readonly VisibleRowSummary[];
  readonly meta: GenericBlockEntry;
}): readonly FactTableFinding[] {
  return rowEntryMismatchList({
    visibleRows: input.visibleRows,
    metaRowKeys: input.meta.rows.keys(),
    faults: input.meta.faults,
  }).map((mismatch) =>
    mismatch.kind === "missing-meta"
      ? {
          kind: "shape-provenance-malformed",
          detail: refusalLine({
            problem: `${input.tableHeading} row ${String(mismatch.rowNumber)} has no matching block-entry metadata.`,
            repair: `include "row ${String(mismatch.rowNumber)}: ${input.missingRowExample}" in the ${input.tableHeading} provenance line.`,
          }),
          line: mismatch.line,
          isProvenance: true,
        }
      : {
          kind: "shape-provenance-malformed",
          detail: refusalLine({
            problem: `${input.tableHeading} block-entry metadata names row ${String(mismatch.rowNumber)}, which does not exist in the visible table.`,
            repair: `remove row ${String(mismatch.rowNumber)} from the ${input.tableHeading} provenance line or align row numbers with the table.`,
          }),
          isProvenance: true,
        },
  );
}

function evidenceFindingsForMeta(input: {
  readonly tableHeading: string;
  readonly meta: GenericBlockEntry;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
}): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [];
  for (const rowMeta of input.meta.rows.values()) {
    for (const entry of rowMeta.evidence) {
      const finding = evidenceEntryFinding({
        tableHeading: input.tableHeading,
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

export function blockEntryFindingsFor(input: {
  readonly tableHeading: string;
  readonly missingRowExample: string;
  readonly visibleRows: readonly VisibleRowSummary[];
  readonly meta: GenericBlockEntry;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
}): readonly FactTableFinding[] {
  const faultFindings: FactTableFinding[] = input.meta.faults.map((fault) => ({
    kind: fault.kind,
    detail: fault.detail,
    isProvenance: true as const,
  }));
  return [
    ...faultFindings,
    ...alignmentFindingsFor(input),
    ...evidenceFindingsForMeta(input),
  ];
}
