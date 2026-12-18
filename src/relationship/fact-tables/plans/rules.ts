import { z } from "zod";
import type { SectionBodyLine } from "../../section/body/rules.ts";
import {
  type AsOfDate,
  type FactTableEntryFault,
  type NonEmptyEvidence,
  type RawTableRowEntry,
  type TableRowNumber,
  extractValidRowEntries,
  parseAsOfDate,
  parseBlockEntryLines,
  parseFactTableLines,
  parseKeyValuePairs,
  parseNonEmptyEvidence,
  parseRowEntryHeader,
} from "../shared/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export const plansHeading = "Plans";

export const plansHeader = [
  "Plan",
  "As of",
  "Plan status",
] as const satisfies readonly string[];

const planStatusSchema = z.enum(["open", "done", "dropped"]);

const wirePlanRowMetaSchema = z
  .object({
    evidence: z.string(),
  })
  .strict();

type PlanStatus = z.infer<typeof planStatusSchema>;

type PlanRowMeta = {
  readonly rowNumber: TableRowNumber;
  readonly evidence: NonEmptyEvidence;
};

export type PlansBlockEntry = {
  readonly rows: ReadonlyMap<TableRowNumber, PlanRowMeta>;
  readonly faults: readonly FactTableEntryFault[];
};

export type PlansCheckSource =
  | {
      readonly kind: "with-store";
      readonly blockEntries: ReadonlyMap<string, PlansBlockEntry>;
    }
  | { readonly kind: "markdown-only" };

export type PlanRow = {
  readonly rowNumber: TableRowNumber;
  readonly line: number;
  readonly rawEntries: readonly string[];
  readonly parsed:
    | {
        readonly kind: "valid-shape";
        readonly plan: string;
        readonly asOfRaw: string;
        readonly asOf: AsOfDate | null;
        readonly planStatusRaw: string;
        readonly planStatus: PlanStatus | null;
      }
    | { readonly kind: "wrong-shape" };
};

export type ParsedPlansBlock = {
  readonly headerLine: number | null;
  readonly headerEntries: readonly string[] | null;
  readonly headerValid: boolean;
  readonly separatorValid: boolean;
  readonly unexpectedLines: readonly SectionBodyLine[];
  readonly rows: readonly PlanRow[];
};

function parsePlanStatus(raw: string): PlanStatus | null {
  const parsed = planStatusSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function parsePlanDataRow(raw: RawTableRowEntry): PlanRow {
  const entries = extractValidRowEntries(raw, plansHeader.length);
  if (entries === null) {
    return {
      rowNumber: raw.rowNumber,
      line: raw.line,
      rawEntries: raw.rawEntries ?? [],
      parsed: { kind: "wrong-shape" },
    };
  }
  const [plan = "", asOfRaw = "", planStatusRaw = ""] = entries;
  return {
    rowNumber: raw.rowNumber,
    line: raw.line,
    rawEntries: entries,
    parsed: {
      kind: "valid-shape",
      plan,
      asOfRaw,
      asOf: parseAsOfDate(asOfRaw),
      planStatusRaw,
      planStatus: parsePlanStatus(planStatusRaw),
    },
  };
}

export function parsePlansBlock(input: {
  readonly bodyLines: readonly SectionBodyLine[];
}): ParsedPlansBlock {
  const shell = parseFactTableLines({
    bodyLines: input.bodyLines,
    expectedHeader: plansHeader,
  });
  return {
    headerLine: shell.headerLine,
    headerEntries: shell.headerEntries,
    headerValid: shell.headerValid,
    separatorValid: shell.separatorValid,
    unexpectedLines: shell.unexpectedLines,
    rows: shell.rawRows.map(parsePlanDataRow),
  };
}

function parseOnePlanRowMetaSegment(input: {
  readonly segment: string;
  readonly rows: Map<TableRowNumber, PlanRowMeta>;
  readonly faults: FactTableEntryFault[];
}): void {
  const header = parseRowEntryHeader(input.segment);
  if (!header.ok) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: null,
      detail:
        header.reason === "syntax"
          ? 'Plans block entry must list rows as "row <N>: evidence=<entries>" joined by " | ".'
          : "Plans block entry has an invalid row number.",
    });
    return;
  }
  const parsedNumber = header.rowNumber;
  if (input.rows.has(parsedNumber)) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: parsedNumber,
      detail: `Plans block entry lists row ${String(parsedNumber)} more than once.`,
    });
    return;
  }
  const rawPairs = parseKeyValuePairs(header.body);
  const hasExactKeys =
    rawPairs !== null && rawPairs.size === 1 && rawPairs.has("evidence");
  const wire = hasExactKeys
    ? wirePlanRowMetaSchema.safeParse({ evidence: rawPairs.get("evidence") })
    : { success: false as const };
  if (!wire.success) {
    input.faults.push({
      kind: "shape-provenance-malformed",
      rowNumber: parsedNumber,
      detail: `Plans block entry for row ${String(parsedNumber)} must specify exactly evidence.`,
    });
    return;
  }
  const evidence = parseNonEmptyEvidence(wire.data.evidence);
  if (evidence === null) {
    input.faults.push({
      kind: "fact-evidence-empty",
      rowNumber: parsedNumber,
      detail: refusalLine({
        problem: `Plans row ${String(parsedNumber)} must carry at least one evidence entry.`,
        repair:
          "cite a source locator, chapter reference, or weekly log reference.",
      }),
    });
    return;
  }
  input.rows.set(parsedNumber, {
    rowNumber: parsedNumber,
    evidence,
  });
}

export function parsePlansBlockEntry(input: {
  readonly raw: string;
}): PlansBlockEntry {
  return parseBlockEntryLines<PlanRowMeta>({
    raw: input.raw,
    tableHeading: plansHeading,
    parseSegment: (segment, rows, faults) =>
      parseOnePlanRowMetaSegment({ segment, rows, faults }),
  });
}
