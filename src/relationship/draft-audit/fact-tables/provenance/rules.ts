import type { PlanRow } from "../../../fact-tables/plans/rules.ts";
import type { StandingFactRow } from "../../../fact-tables/rules.ts";
import {
  type FactTableEntryFault,
  type TableRowNumber,
  rowEntryMismatchList,
} from "../../../fact-tables/shared/rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";
import type {
  ParsedSupersededFactsBlock,
  SupersededFactRow,
  SupersededFactsBlockEntry,
} from "../../../fact-tables/superseded/rules.ts";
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
          detail: refusalLine({
            problem: `${input.tableHeading} row ${String(mismatch.rowNumber)} is missing metadata in the provenance: line.`,
            repair: `include "row ${String(mismatch.rowNumber)}: ${input.rowExample}" aligned 1-to-1 with every visible row.`,
          }),
        }
      : {
          check: "draft-audit",
          kind: "provenance-malformed",
          line: provenanceLine,
          detail: refusalLine({
            problem: `${input.tableHeading} provenance: line names row ${String(mismatch.rowNumber)}, which has no visible row in the table.`,
            repair: `remove row ${String(mismatch.rowNumber)} from the provenance: line or align row numbers 1-to-1 with the table.`,
          }),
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
        detail: refusalLine({
          problem: `New ${input.tableHeading} block is missing its provenance: line.`,
          repair: `end the ${input.tableHeading} block with "provenance: row 1: ${input.rowExample}".`,
        }),
      },
    ];
  }
  if (input.rowsChanged) {
    return [
      {
        check: "draft-audit",
        kind: "provenance-missing",
        line: input.draftBlock.headingLine,
        detail: refusalLine({
          problem: `${input.tableHeading} rows changed without an updated provenance: line.`,
          repair: `end the ${input.tableHeading} block with "provenance: row 1: ..." aligned 1-to-1 with every visible row.`,
        }),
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

function supersededRowTextKey(row: SupersededFactRow): string | null {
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

function supersededRowMetaKey(
  meta: SupersededFactsBlockEntry | null,
  rowNumber: TableRowNumber,
): string | null {
  const rowMeta = meta?.rows.get(rowNumber);
  if (rowMeta === undefined) return null;
  return [
    rowMeta.classification.factGroup,
    rowMeta.classification.knownBy,
    rowMeta.evidence.map((entry) => entry.raw).join("\u0001"),
  ].join("\u0000");
}

function supersededRowSignature(
  row: SupersededFactRow,
  meta: SupersededFactsBlockEntry | null,
): { readonly textKey: string; readonly fullKey: string | null } | null {
  const textKey = supersededRowTextKey(row);
  if (textKey === null) return null;
  const metaKey = supersededRowMetaKey(meta, row.rowNumber);
  return {
    textKey,
    fullKey: metaKey === null ? null : `${textKey}\u0002${metaKey}`,
  };
}

type SupersededSignatureCounts = {
  readonly textCounts: Map<string, number>;
  readonly fullCounts: Map<string, number>;
};

function incrementCount(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function decrementCount(counts: Map<string, number>, key: string): boolean {
  const remaining = counts.get(key) ?? 0;
  if (remaining <= 0) return false;
  counts.set(key, remaining - 1);
  return true;
}

function countDraftSupersededSignatures(
  draftRows: readonly SupersededFactRow[],
  draftMeta: SupersededFactsBlockEntry | null,
): SupersededSignatureCounts {
  const textCounts = new Map<string, number>();
  const fullCounts = new Map<string, number>();
  for (const row of draftRows) {
    const sig = supersededRowSignature(row, draftMeta);
    if (sig === null) continue;
    incrementCount(textCounts, sig.textKey);
    if (sig.fullKey !== null) {
      incrementCount(fullCounts, sig.fullKey);
    }
  }
  return { textCounts, fullCounts };
}

function consumeSupersededSignature(
  sig: { readonly textKey: string; readonly fullKey: string | null },
  counts: SupersededSignatureCounts,
): boolean {
  if (sig.fullKey === null) {
    return decrementCount(counts.textCounts, sig.textKey);
  }
  if (!decrementCount(counts.fullCounts, sig.fullKey)) return false;
  decrementCount(counts.textCounts, sig.textKey);
  return true;
}

function missingSupersededNoteRows(input: {
  readonly noteRows: readonly SupersededFactRow[];
  readonly noteMeta: SupersededFactsBlockEntry | null;
  readonly draftRows: readonly SupersededFactRow[];
  readonly draftMeta: SupersededFactsBlockEntry | null;
}): readonly SupersededFactRow[] {
  const counts = countDraftSupersededSignatures(
    input.draftRows,
    input.draftMeta,
  );
  const missing: SupersededFactRow[] = [];
  for (const noteRow of input.noteRows) {
    const sig = supersededRowSignature(noteRow, input.noteMeta);
    if (sig !== null && !consumeSupersededSignature(sig, counts)) {
      missing.push(noteRow);
    }
  }
  return missing;
}

export function supersededFactChangedFindings(input: {
  readonly noteSuperseded: ParsedSupersededFactsBlock | null;
  readonly noteMeta: SupersededFactsBlockEntry | null;
  readonly draftSuperseded: ParsedSupersededFactsBlock | null;
  readonly draftMeta: SupersededFactsBlockEntry | null;
  readonly fallbackLine: number;
}): readonly {
  readonly check: "draft-audit";
  readonly kind: "superseded-fact-changed";
  readonly line: number;
  readonly detail: string;
}[] {
  if (input.noteSuperseded === null || input.noteSuperseded.rows.length === 0) {
    return [];
  }
  const missingRows = missingSupersededNoteRows({
    noteRows: input.noteSuperseded.rows,
    noteMeta: input.noteMeta,
    draftRows: input.draftSuperseded?.rows ?? [],
    draftMeta: input.draftMeta,
  });
  return missingRows.map((noteRow) => {
    const label =
      noteRow.parsed.kind === "valid-shape"
        ? noteRow.parsed.fact
        : `row ${String(noteRow.rowNumber)}`;
    return {
      check: "draft-audit",
      kind: "superseded-fact-changed",
      line: input.fallbackLine,
      detail: refusalLine({
        problem: `Superseded fact "${label}" was edited or removed.`,
        repair:
          "keep every existing Superseded facts row unchanged; Superseded facts is append-only.",
      }),
    };
  });
}
