import { z } from "zod";
import type { SectionBodyLine } from "../section/body/rules.ts";
import { type LogEventDate, parseEventDate } from "../weekly-log/rules.ts";
import {
  type AsOfDate,
  type FactGroup,
  type FactGroupBlockEntry,
  type RawTableRowEntry,
  type TableRowNumber,
  extractValidRowEntries,
  parseAsOfDate,
  parseFactGroupBlockEntry,
  parseFactTableLines,
} from "./shared/rules.ts";

export type { FactGroup, TableRowNumber };

export const standingFactsHeading = "Standing facts";

export const standingFactsHeader = [
  "Fact",
  "Value",
  "Since",
  "As of",
] as const satisfies readonly string[];

const ageLimitDaysSchema = z.int().min(1).brand<"AgeLimitDays">();

export type AgeLimitDays = z.infer<typeof ageLimitDaysSchema>;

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

export type StandingFactsBlockEntry = FactGroupBlockEntry;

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

function parseStandingFactDataRow(raw: RawTableRowEntry): StandingFactRow {
  const entries = extractValidRowEntries(raw, standingFactsHeader.length);
  if (entries === null) {
    return {
      rowNumber: raw.rowNumber,
      line: raw.line,
      rawEntries: raw.rawEntries ?? [],
      parsed: { kind: "wrong-shape" },
    };
  }
  const [fact = "", value = "", sinceRaw = "", asOfRaw = ""] = entries;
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
      asOfRaw,
      asOf: parseAsOfDate(asOfRaw),
    },
  };
}

export function parseStandingFactsBlock(input: {
  readonly bodyLines: readonly SectionBodyLine[];
}): ParsedStandingFactsBlock {
  const shell = parseFactTableLines({
    bodyLines: input.bodyLines,
    expectedHeader: standingFactsHeader,
  });
  return {
    headerLine: shell.headerLine,
    headerEntries: shell.headerEntries,
    headerValid: shell.headerValid,
    separatorValid: shell.separatorValid,
    unexpectedLines: shell.unexpectedLines,
    rows: shell.rawRows.map(parseStandingFactDataRow),
  };
}

export function parseStandingFactsBlockEntry(input: {
  readonly raw: string;
}): StandingFactsBlockEntry {
  return parseFactGroupBlockEntry({
    raw: input.raw,
    tableHeading: standingFactsHeading,
  });
}
