import type { SectionBodyLine } from "../../section/body/rules.ts";
import { type LogEventDate, parseEventDate } from "../../weekly-log/rules.ts";
import {
  type FactGroupBlockEntry,
  type RawTableRowEntry,
  type TableRowNumber,
  extractValidRowEntries,
  parseFactGroupBlockEntry,
  parseFactTableLines,
} from "../shared/rules.ts";

export const supersededFactsHeading = "Superseded facts";

export const supersededFactsHeader = [
  "Fact",
  "Value",
  "Since",
  "Until",
] as const satisfies readonly string[];

export type SupersededFactsBlockEntry = FactGroupBlockEntry;

export type SupersededFactsCheckSource =
  | {
      readonly kind: "with-store";
      readonly blockEntries: ReadonlyMap<string, SupersededFactsBlockEntry>;
    }
  | { readonly kind: "markdown-only" };

export type SupersededFactRow = {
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
        readonly untilRaw: string;
        readonly until: LogEventDate | null;
      }
    | { readonly kind: "wrong-shape" };
};

export type ParsedSupersededFactsBlock = {
  readonly headerLine: number | null;
  readonly headerEntries: readonly string[] | null;
  readonly headerValid: boolean;
  readonly separatorValid: boolean;
  readonly unexpectedLines: readonly SectionBodyLine[];
  readonly rows: readonly SupersededFactRow[];
};

function parseSupersededFactDataRow(raw: RawTableRowEntry): SupersededFactRow {
  const entries = extractValidRowEntries(raw, supersededFactsHeader.length);
  if (entries === null) {
    return {
      rowNumber: raw.rowNumber,
      line: raw.line,
      rawEntries: raw.rawEntries ?? [],
      parsed: { kind: "wrong-shape" },
    };
  }
  const [fact = "", value = "", sinceRaw = "", untilRaw = ""] = entries;
  return {
    rowNumber: raw.rowNumber,
    line: raw.line,
    rawEntries: entries,
    parsed: {
      kind: "valid-shape",
      fact,
      value,
      sinceRaw,
      since: parseEventDate(sinceRaw),
      untilRaw,
      until: parseEventDate(untilRaw),
    },
  };
}

export function parseSupersededFactsBlock(input: {
  readonly bodyLines: readonly SectionBodyLine[];
}): ParsedSupersededFactsBlock {
  const shell = parseFactTableLines({
    bodyLines: input.bodyLines,
    expectedHeader: supersededFactsHeader,
  });
  return {
    headerLine: shell.headerLine,
    headerEntries: shell.headerEntries,
    headerValid: shell.headerValid,
    separatorValid: shell.separatorValid,
    unexpectedLines: shell.unexpectedLines,
    rows: shell.rawRows.map(parseSupersededFactDataRow),
  };
}

export function parseSupersededFactsBlockEntry(input: {
  readonly raw: string;
}): SupersededFactsBlockEntry {
  return parseFactGroupBlockEntry({
    raw: input.raw,
    tableHeading: supersededFactsHeading,
  });
}
