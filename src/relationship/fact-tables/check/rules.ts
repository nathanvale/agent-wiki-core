import type { RecordId } from "../../../note-surface/rules.ts";
import type { WeeklyLogRowRecords } from "../../weekly-log/rules.ts";
import {
  type ParsedPlansBlock,
  type PlanRow,
  type PlansCheckSource,
  plansHeader,
  plansHeading,
} from "../plans/rules.ts";
import {
  type FactTableCheckSource,
  type ParsedStandingFactsBlock,
  type StandingFactRow,
  standingFactsHeader,
  standingFactsHeading,
} from "../rules.ts";
import {
  type ParsedSupersededFactsBlock,
  type SupersededFactRow,
  type SupersededFactsCheckSource,
  supersededFactsHeader,
  supersededFactsHeading,
} from "../superseded/rules.ts";
import {
  type FactTableFinding,
  blockEntryFindingsFor,
  contactValueFindingsForRow,
  headerAndUnexpectedFindingsFor,
} from "./shared/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

const classifiedRowExample =
  "group=<group>; known-by=<known-by>; evidence=<entries>";
const planRowExample = "evidence=<entries>";

function checkFactTableBlock<
  TRow extends {
    readonly rowNumber: StandingFactRow["rowNumber"];
    readonly line: number;
  },
  TMeta extends Parameters<typeof blockEntryFindingsFor>[0]["meta"],
>(input: {
  readonly tableHeading: string;
  readonly expectedHeader: readonly string[];
  readonly missingRowExample: string;
  readonly parsed: {
    readonly headerLine: number | null;
    readonly headerValid: boolean;
    readonly separatorValid: boolean;
    readonly unexpectedLines: Parameters<
      typeof headerAndUnexpectedFindingsFor
    >[0]["unexpectedLines"];
    readonly rows: readonly TRow[];
  };
  readonly headingLine: number;
  readonly recordId: RecordId;
  readonly source:
    | {
        readonly kind: "with-store";
        readonly blockEntries: ReadonlyMap<string, TMeta>;
      }
    | { readonly kind: "markdown-only" };
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly checkRow: (row: TRow) => readonly FactTableFinding[];
}): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [
    ...headerAndUnexpectedFindingsFor({
      tableHeading: input.tableHeading,
      expectedHeader: input.expectedHeader,
      headerLine: input.parsed.headerLine,
      headingLine: input.headingLine,
      headerValid: input.parsed.headerValid,
      separatorValid: input.parsed.separatorValid,
      unexpectedLines: input.parsed.unexpectedLines,
    }),
  ];
  for (const row of input.parsed.rows) {
    findings.push(...input.checkRow(row));
  }
  if (input.source.kind === "with-store") {
    const meta = input.source.blockEntries.get(input.tableHeading);
    if (meta !== undefined) {
      findings.push(
        ...blockEntryFindingsFor({
          tableHeading: input.tableHeading,
          missingRowExample: input.missingRowExample,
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

function pushFactRowBaseFindings(input: {
  readonly findings: FactTableFinding[];
  readonly tableHeading: string;
  readonly rowNumber: number;
  readonly line: number;
  readonly fact: string;
  readonly value: string;
  readonly since: unknown;
}): void {
  const { findings, tableHeading, rowNumber, line, fact, value, since } = input;
  if (
    fact.trim() === "" ||
    fact === "-" ||
    value.trim() === "" ||
    value === "-"
  ) {
    findings.push({
      kind: "fact-row-shape",
      detail: refusalLine({
        problem: `${tableHeading} row ${String(rowNumber)} must have non-empty Fact and Value entries.`,
        repair: `provide both Fact and Value for row ${String(rowNumber)}.`,
      }),
      line,
    });
  }
  if (fact.trim().toLowerCase() === "birthday") {
    findings.push({
      kind: "fact-held-by-contact",
      detail: refusalLine({
        problem: `${tableHeading} row ${String(rowNumber)} records a Birthday, which belongs in your contact source rather than the table.`,
        repair: `remove the Birthday row from ${tableHeading}.`,
      }),
      line,
    });
  }
  if (since === null) {
    findings.push({
      kind: "fact-since-invalid",
      detail: refusalLine({
        problem: `${tableHeading} row ${String(rowNumber)} has a malformed Since value.`,
        repair:
          'use "-", YYYY, YYYY-MM, YYYY-MM-DD, or a "<from>..<through>" span.',
      }),
      line,
    });
  }
}

function standingFactRowFindingsFor(
  row: StandingFactRow,
  hasQuoteRun: (text: string) => boolean,
): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [
    ...contactValueFindingsForRow({
      tableHeading: standingFactsHeading,
      rowNumber: row.rowNumber,
      line: row.line,
      rawEntries: row.rawEntries,
    }),
  ];
  if (row.parsed.kind === "wrong-shape") {
    findings.push({
      kind: "fact-row-shape",
      detail: refusalLine({
        problem: `Standing facts row ${String(row.rowNumber)} has ${String(row.rawEntries.length)} entries; expected ${String(standingFactsHeader.length)} (${standingFactsHeader.join(" | ")}).`,
        repair: "keep exactly four pipe-separated entries on one line.",
      }),
      line: row.line,
    });
    return findings;
  }
  const { fact, value, since, asOf } = row.parsed;
  pushFactRowBaseFindings({
    findings,
    tableHeading: "Standing facts",
    rowNumber: row.rowNumber,
    line: row.line,
    fact,
    value,
    since,
  });
  if (asOf === null) {
    findings.push({
      kind: "fact-as-of-invalid",
      detail: refusalLine({
        problem: `Standing facts row ${String(row.rowNumber)} has a malformed As of value.`,
        repair: 'use a real YYYY-MM-DD date, optionally followed by " check".',
      }),
      line: row.line,
    });
  }
  if (hasQuoteRun(fact) || hasQuoteRun(value)) {
    findings.push({
      kind: "quote-run",
      detail: refusalLine({
        problem: `Standing facts row ${String(row.rowNumber)} carries a double-quoted run of four or more words.`,
        repair: "paraphrase the fact in plain words.",
      }),
      line: row.line,
    });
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
  return checkFactTableBlock({
    tableHeading: standingFactsHeading,
    expectedHeader: standingFactsHeader,
    missingRowExample: classifiedRowExample,
    parsed: input.parsed,
    headingLine: input.headingLine,
    recordId: input.recordId,
    source: input.source,
    ...(input.declaredSources === undefined
      ? {}
      : { declaredSources: input.declaredSources }),
    logRowRecords: input.logRowRecords,
    checkRow: (row) => standingFactRowFindingsFor(row, input.hasQuoteRun),
  });
}

function planRowFindingsFor(input: {
  readonly row: PlanRow;
  readonly hasQuoteRun: (text: string) => boolean;
  readonly labelPattern: RegExp | null;
}): readonly FactTableFinding[] {
  const { row, hasQuoteRun, labelPattern } = input;
  const findings: FactTableFinding[] = [
    ...contactValueFindingsForRow({
      tableHeading: plansHeading,
      rowNumber: row.rowNumber,
      line: row.line,
      rawEntries: row.rawEntries,
    }),
  ];
  if (row.parsed.kind === "wrong-shape") {
    findings.push({
      kind: "fact-row-shape",
      detail: refusalLine({
        problem: `Plans row ${String(row.rowNumber)} has ${String(row.rawEntries.length)} entries; expected ${String(plansHeader.length)} (${plansHeader.join(" | ")}).`,
        repair: "keep exactly three pipe-separated entries on one line.",
      }),
      line: row.line,
    });
    return findings;
  }
  const { plan, asOf, planStatus } = row.parsed;
  if (plan.trim() === "" || plan === "-") {
    findings.push({
      kind: "fact-row-shape",
      detail: refusalLine({
        problem: `Plans row ${String(row.rowNumber)} must have a non-empty Plan entry.`,
        repair: `provide a Plan description for row ${String(row.rowNumber)}.`,
      }),
      line: row.line,
    });
  }
  if (asOf === null) {
    findings.push({
      kind: "fact-as-of-invalid",
      detail: refusalLine({
        problem: `Plans row ${String(row.rowNumber)} has a malformed As of value.`,
        repair: 'use a real YYYY-MM-DD date, optionally followed by " check".',
      }),
      line: row.line,
    });
  }
  if (planStatus === null) {
    findings.push({
      kind: "plan-status-invalid",
      detail: refusalLine({
        problem: `Plans row ${String(row.rowNumber)} has an invalid Plan status value.`,
        repair: "use open, done, or dropped.",
      }),
      line: row.line,
    });
  }
  if (hasQuoteRun(plan)) {
    findings.push({
      kind: "quote-run",
      detail: refusalLine({
        problem: `Plans row ${String(row.rowNumber)} carries a double-quoted run of four or more words.`,
        repair: "paraphrase the plan in plain words.",
      }),
      line: row.line,
    });
  }
  if (labelPattern !== null && labelPattern.test(plan)) {
    findings.push({
      kind: "label-word",
      detail: refusalLine({
        problem: `Plans row ${String(row.rowNumber)} carries a label word.`,
        repair:
          "describe the plan in plain actions without labelling the person.",
      }),
      line: row.line,
    });
  }
  return findings;
}

export function plansFindings(input: {
  readonly parsed: ParsedPlansBlock;
  readonly headingLine: number;
  readonly recordId: RecordId;
  readonly source: PlansCheckSource;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly hasQuoteRun: (text: string) => boolean;
  readonly labelPattern: RegExp | null;
}): readonly FactTableFinding[] {
  return checkFactTableBlock({
    tableHeading: plansHeading,
    expectedHeader: plansHeader,
    missingRowExample: planRowExample,
    parsed: input.parsed,
    headingLine: input.headingLine,
    recordId: input.recordId,
    source: input.source,
    ...(input.declaredSources === undefined
      ? {}
      : { declaredSources: input.declaredSources }),
    logRowRecords: input.logRowRecords,
    checkRow: (row) =>
      planRowFindingsFor({
        row,
        hasQuoteRun: input.hasQuoteRun,
        labelPattern: input.labelPattern,
      }),
  });
}

function supersededFactRowFindingsFor(
  row: SupersededFactRow,
  hasQuoteRun: (text: string) => boolean,
): readonly FactTableFinding[] {
  const findings: FactTableFinding[] = [
    ...contactValueFindingsForRow({
      tableHeading: supersededFactsHeading,
      rowNumber: row.rowNumber,
      line: row.line,
      rawEntries: row.rawEntries,
    }),
  ];
  if (row.parsed.kind === "wrong-shape") {
    findings.push({
      kind: "fact-row-shape",
      detail: refusalLine({
        problem: `Superseded facts row ${String(row.rowNumber)} has ${String(row.rawEntries.length)} entries; expected ${String(supersededFactsHeader.length)} (${supersededFactsHeader.join(" | ")}).`,
        repair: "keep exactly four pipe-separated entries on one line.",
      }),
      line: row.line,
    });
    return findings;
  }
  const { fact, value, since, until } = row.parsed;
  pushFactRowBaseFindings({
    findings,
    tableHeading: "Superseded facts",
    rowNumber: row.rowNumber,
    line: row.line,
    fact,
    value,
    since,
  });
  if (until === null) {
    findings.push({
      kind: "fact-until-invalid",
      detail: refusalLine({
        problem: `Superseded facts row ${String(row.rowNumber)} has a malformed Until value.`,
        repair:
          'use "-", YYYY, YYYY-MM, YYYY-MM-DD, or a "<from>..<through>" span.',
      }),
      line: row.line,
    });
  }
  if (hasQuoteRun(fact) || hasQuoteRun(value)) {
    findings.push({
      kind: "quote-run",
      detail: refusalLine({
        problem: `Superseded facts row ${String(row.rowNumber)} carries a double-quoted run of four or more words.`,
        repair: "paraphrase the fact in plain words.",
      }),
      line: row.line,
    });
  }
  return findings;
}

export function supersededFactsFindings(input: {
  readonly parsed: ParsedSupersededFactsBlock;
  readonly headingLine: number;
  readonly recordId: RecordId;
  readonly source: SupersededFactsCheckSource;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
  readonly hasQuoteRun: (text: string) => boolean;
}): readonly FactTableFinding[] {
  return checkFactTableBlock({
    tableHeading: supersededFactsHeading,
    expectedHeader: supersededFactsHeader,
    missingRowExample: classifiedRowExample,
    parsed: input.parsed,
    headingLine: input.headingLine,
    recordId: input.recordId,
    source: input.source,
    ...(input.declaredSources === undefined
      ? {}
      : { declaredSources: input.declaredSources }),
    logRowRecords: input.logRowRecords,
    checkRow: (row) => supersededFactRowFindingsFor(row, input.hasQuoteRun),
  });
}
