import type { PlanRow } from "../../../fact-tables/plans/rules.ts";
import type { StandingFactRow } from "../../../fact-tables/rules.ts";
import {
  type FactTableEntryFault,
  type TableRowNumber,
  rowEntryMismatchList,
} from "../../../fact-tables/shared/rules.ts";
import type { SupersededFactRow } from "../../../fact-tables/superseded/rules.ts";
import type { ParsedDraftBlock } from "../../parse/rules.ts";

type FactTableProvenanceFinding = {
  readonly check: "draft-audit";
  readonly kind: "provenance-missing" | "provenance-malformed";
  readonly line: number;
  readonly detail: string;
};

type VisibleTableRow = {
  readonly rowNumber: TableRowNumber;
  readonly line: number;
};

type GenericParsedMeta = {
  readonly rows: ReadonlyMap<TableRowNumber, unknown>;
  readonly faults: readonly FactTableEntryFault[];
};

function provenanceEntryFindings(input: {
  readonly tableHeading: string;
  readonly rowExample: string;
  readonly draftBlock: ParsedDraftBlock;
  readonly visibleRows: readonly VisibleTableRow[];
  readonly parsedMeta: GenericParsedMeta;
}): readonly FactTableProvenanceFinding[] {
  const provenanceLine =
    input.draftBlock.provenanceLine ?? input.draftBlock.headingLine;
  const faultFindings: FactTableProvenanceFinding[] =
    input.parsedMeta.faults.map((fault) => ({
      check: "draft-audit",
      kind: "provenance-malformed",
      line: provenanceLine,
      detail: fault.detail,
    }));
  const alignmentFindings: FactTableProvenanceFinding[] = rowEntryMismatchList({
    visibleRows: input.visibleRows,
    metaRowKeys: input.parsedMeta.rows.keys(),
    faults: input.parsedMeta.faults,
  }).map((mismatch) =>
    mismatch.kind === "missing-meta"
      ? {
          check: "draft-audit",
          kind: "provenance-malformed",
          line: mismatch.line,
          detail: `${input.tableHeading} row ${String(mismatch.rowNumber)} is missing metadata in the provenance: line. Repair: include "row ${String(mismatch.rowNumber)}: ${input.rowExample}" aligned 1-to-1 with every visible row.`,
        }
      : {
          check: "draft-audit",
          kind: "provenance-malformed",
          line: provenanceLine,
          detail: `${input.tableHeading} provenance: line names row ${String(mismatch.rowNumber)}, which has no visible row in the table. Repair: remove row ${String(mismatch.rowNumber)} from the provenance: line or align row numbers 1-to-1 with the table.`,
        },
  );
  return [...faultFindings, ...alignmentFindings];
}

export function factTableProvenanceFindings(input: {
  readonly tableHeading: string;
  readonly rowExample: string;
  readonly draftBlock: ParsedDraftBlock;
  readonly visibleRows: readonly VisibleTableRow[];
  readonly draftBlockEntry: GenericParsedMeta | null;
  readonly hasNoteBlockEntry: boolean;
  readonly rowsChanged: boolean;
}): readonly FactTableProvenanceFinding[] {
  if (input.draftBlockEntry !== null) {
    return provenanceEntryFindings({
      tableHeading: input.tableHeading,
      rowExample: input.rowExample,
      draftBlock: input.draftBlock,
      visibleRows: input.visibleRows,
      parsedMeta: input.draftBlockEntry,
    });
  }
  if (!input.hasNoteBlockEntry) {
    return [
      {
        check: "draft-audit",
        kind: "provenance-missing",
        line: input.draftBlock.headingLine,
        detail: `New ${input.tableHeading} block is missing its provenance: line. Repair: end the ${input.tableHeading} block with "provenance: row 1: ${input.rowExample}".`,
      },
    ];
  }
  if (input.rowsChanged) {
    return [
      {
        check: "draft-audit",
        kind: "provenance-missing",
        line: input.draftBlock.headingLine,
        detail: `${input.tableHeading} rows changed without an updated provenance: line. Repair: end the ${input.tableHeading} block with "provenance: row 1: ..." aligned 1-to-1 with every visible row.`,
      },
    ];
  }
  return [];
}

function rowsChangedBy<TRow>(
  noteRows: readonly TRow[],
  draftRows: readonly TRow[],
  signatureOf: (row: TRow) => string | null,
): boolean {
  if (noteRows.length !== draftRows.length) return true;
  for (let index = 0; index < noteRows.length; index += 1) {
    const noteRow = noteRows[index];
    const draftRow = draftRows[index];
    if (noteRow === undefined || draftRow === undefined) return true;
    const noteSig = signatureOf(noteRow);
    const draftSig = signatureOf(draftRow);
    if (noteSig === null || draftSig === null || noteSig !== draftSig) {
      return true;
    }
  }
  return false;
}

export function standingFactsRowsChanged(
  noteRows: readonly StandingFactRow[],
  draftRows: readonly StandingFactRow[],
): boolean {
  return rowsChangedBy(noteRows, draftRows, (row) => {
    if (row.parsed.kind !== "valid-shape" || row.parsed.asOf === null) {
      return null;
    }
    return [
      row.parsed.fact.trim(),
      row.parsed.value.trim(),
      row.parsed.sinceRaw.trim(),
      row.parsed.asOf.date,
    ].join("\u0000");
  });
}

export function plansRowsChanged(
  noteRows: readonly PlanRow[],
  draftRows: readonly PlanRow[],
): boolean {
  return rowsChangedBy(noteRows, draftRows, (row) => {
    if (row.parsed.kind !== "valid-shape") return null;
    return [
      row.parsed.plan.trim(),
      row.parsed.asOfRaw.trim(),
      row.parsed.planStatusRaw.trim(),
    ].join("\u0000");
  });
}

export function supersededRowTextKey(row: SupersededFactRow): string | null {
  if (row.parsed.kind !== "valid-shape") return null;
  return [
    row.parsed.fact.trim(),
    row.parsed.value.trim(),
    row.parsed.sinceRaw.trim(),
    row.parsed.untilRaw.trim(),
  ].join("\u0000");
}

export function supersededFactsRowsChanged(
  noteRows: readonly SupersededFactRow[],
  draftRows: readonly SupersededFactRow[],
): boolean {
  return rowsChangedBy(noteRows, draftRows, supersededRowTextKey);
}
