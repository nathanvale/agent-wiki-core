import type { BlockEntry } from "../../../note-surface/rules.ts";
import { parseLocalDay } from "../../../shared/local-day/rules.ts";
import type {
  BlockBodyItem,
  SectionBodyLine,
} from "../../section/body/rules.ts";
import {
  type ParsedProvenance,
  parseComingUpProvenance,
} from "../../section/provenance/rules.ts";

export const comingUpHeading = "Coming up";

type ComingUpShapeFault = {
  readonly kind: string;
  readonly detail: string;
  readonly isProvenance?: true;
};

type ParsedComingUpRow = {
  readonly position: number;
  readonly line: number;
  readonly raw: string;
  readonly dateCell: string;
  readonly whatCell: string;
  readonly validDate: boolean;
};

export type ParsedComingUpBlock = {
  readonly kind: "coming-up";
  readonly entry: BlockEntry | null;
  readonly provenance: ParsedProvenance | null;
  readonly heading: string;
  readonly headingLine: number;
  readonly rows: readonly ParsedComingUpRow[];
  readonly shapeFaults: readonly ComingUpShapeFault[];
  readonly items: readonly BlockBodyItem[];
};

const separatorCellPattern = /^:?-{3,}:?$/;

function splitMarkdownTableRow(line: string): readonly string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;
  const inner = trimmed.slice(1, -1);
  const cells: string[] = [];
  let current = "";
  for (let index = 0; index < inner.length; index += 1) {
    const ch = inner[index];
    if (ch === "\\" && inner[index + 1] === "|") {
      current += "\\|";
      index += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch ?? "";
  }
  cells.push(current.trim());
  return cells;
}

function isValidComingUpDateCell(dateCell: string): boolean {
  return dateCell === "no date" || parseLocalDay(dateCell) !== null;
}

function hasValidComingUpHeader(
  contentLines: readonly SectionBodyLine[],
): boolean {
  const headerCells = splitMarkdownTableRow(contentLines[0]?.text ?? "");
  const separatorCells = splitMarkdownTableRow(contentLines[1]?.text ?? "");
  return (
    headerCells !== null &&
    headerCells.length === 2 &&
    headerCells[0] === "Date" &&
    headerCells[1] === "What" &&
    separatorCells !== null &&
    separatorCells.length === 2 &&
    separatorCells.every((cell) => separatorCellPattern.test(cell))
  );
}

function parseComingUpDataRows(contentLines: readonly SectionBodyLine[]): {
  readonly rows: readonly ParsedComingUpRow[];
  readonly faults: readonly ComingUpShapeFault[];
} {
  const faults: ComingUpShapeFault[] = [];
  const rows: ParsedComingUpRow[] = [];
  let dataRowNumber = 0;
  for (let index = 2; index < contentLines.length; index += 1) {
    const bodyLine = contentLines[index];
    if (bodyLine === undefined) continue;
    dataRowNumber += 1;
    const cells = splitMarkdownTableRow(bodyLine.text);
    if (cells === null || cells.length !== 2) {
      faults.push({
        kind: "shape-coming-up-table",
        detail: `"Coming up" row ${String(dataRowNumber)} must have exactly two columns (Date | What).`,
      });
      continue;
    }
    const dateCell = cells[0] ?? "";
    const whatCell = cells[1] ?? "";
    const validDate = isValidComingUpDateCell(dateCell);
    if (!validDate) {
      faults.push({
        kind: "shape-coming-up-date",
        detail: `"Coming up" row ${String(dataRowNumber)} has invalid date "${dateCell}"; expected YYYY-MM-DD or "no date".`,
      });
    }
    if (whatCell.length === 0) {
      faults.push({
        kind: "shape-coming-up-table",
        detail: `"Coming up" row ${String(dataRowNumber)} has an empty What cell.`,
      });
    }
    rows.push({
      position: dataRowNumber,
      line: bodyLine.line,
      raw: bodyLine.text,
      dateCell,
      whatCell,
      validDate,
    });
  }
  return { rows, faults };
}

export function parseComingUpBlock(input: {
  readonly heading: string;
  readonly headingLine: number;
  readonly bodyLines: readonly SectionBodyLine[];
  readonly entry: BlockEntry | null;
}): ParsedComingUpBlock {
  const provenance =
    input.entry === null ? null : parseComingUpProvenance(input.entry.fields);
  const contentLines = input.bodyLines.filter(
    (entry) => entry.text.trim() !== "",
  );
  if (contentLines.length < 2) {
    return {
      kind: "coming-up",
      entry: input.entry,
      provenance,
      heading: input.heading,
      headingLine: input.headingLine,
      rows: [],
      shapeFaults: [
        {
          kind: "shape-coming-up-table",
          detail:
            '"Coming up" must hold a two-column Markdown table with header "| Date | What |".',
        },
      ],
      items: [],
    };
  }
  if (!hasValidComingUpHeader(contentLines)) {
    return {
      kind: "coming-up",
      entry: input.entry,
      provenance,
      heading: input.heading,
      headingLine: input.headingLine,
      rows: [],
      shapeFaults: [
        {
          kind: "shape-coming-up-table",
          detail:
            '"Coming up" must open with a two-column Markdown table header "| Date | What |" and separator row.',
        },
      ],
      items: [],
    };
  }
  const parsedRows = parseComingUpDataRows(contentLines);
  return {
    kind: "coming-up",
    entry: input.entry,
    provenance,
    heading: input.heading,
    headingLine: input.headingLine,
    rows: parsedRows.rows,
    shapeFaults: parsedRows.faults,
    items: [],
  };
}

export function comingUpShapeFindings(
  block: ParsedComingUpBlock,
): readonly ComingUpShapeFault[] {
  return [
    ...(block.provenance?.faults ?? []).map((fault) => ({
      ...fault,
      isProvenance: true as const,
    })),
    ...block.shapeFaults,
  ];
}
