import { contactValues } from "../../../contact-values/rules.ts";
import type { RecordId } from "../../../note-surface/rules.ts";
import type { ArchetypeTable } from "../../archetypes/table/rules.ts";
import type { ArchetypeName } from "../../archetypes/table/text/rules.ts";
import type { ChapterKeySet } from "../../chapter-keys/rules.ts";
import { patternDecisionFindingForRow } from "../../pattern/decisions/audit/rules.ts";
import {
  type DetectorSpan,
  isPatternDecisionLogRow,
} from "../../pattern/decisions/rules.ts";
import { projectLogRowsByPrivacy } from "../../privacy/rules.ts";
import { hasRelationshipWordRun, wordsPattern } from "../../rules.ts";
import { kindRuleFindings } from "../kind-rules/rules.ts";
import {
  type LogRowId,
  type WeeklyLogFinding,
  type WeeklyLogRow,
  logKindLabelRule,
} from "../rules.ts";

type AuditWeeklyLogInput = {
  readonly rows: readonly WeeklyLogRow[];
  readonly existingRows?: readonly WeeklyLogRow[];
  readonly resolveRecord: (recordId: RecordId) => "found" | "missing";
  readonly chapterKeysForRecord: (recordId: RecordId) => ChapterKeySet | null;
  readonly detectorSpansForRecord?: (
    recordId: RecordId,
  ) => readonly DetectorSpan[] | null;
  readonly declaredSources?: ReadonlySet<string>;
  readonly labelWords: readonly string[];
  readonly archetypeTable?: ArchetypeTable | null;
  readonly activeArchetypesForRecord?: (
    recordId: RecordId,
  ) => ReadonlySet<ArchetypeName>;
};

const emptyRowsById: ReadonlyMap<LogRowId, WeeklyLogRow> = new Map();
const emptyArchetypeSet: ReadonlySet<ArchetypeName> = new Set();

function redactContactValues(value: string): string {
  const matches = contactValues(value, { mode: "strict" });
  if (matches.length === 0) return value;
  let redacted = value;
  for (const match of matches) {
    redacted = redacted.replaceAll(match.value, `[redacted-${match.kind}]`);
  }
  return redacted;
}

function auditRowEvidence(options: {
  readonly row: WeeklyLogRow;
  readonly recordState: "found" | "missing";
  readonly input: AuditWeeklyLogInput;
}): WeeklyLogFinding[] {
  const { row, recordState, input } = options;
  const findings: WeeklyLogFinding[] = [];
  const chapterKeys =
    recordState === "found" ? input.chapterKeysForRecord(row.record) : null;
  for (const entry of row.evidence) {
    switch (entry.kind) {
      case "locator":
        if (
          input.declaredSources !== undefined &&
          !input.declaredSources.has(entry.source)
        ) {
          findings.push({
            path: row.file,
            line: row.line,
            kind: "log-evidence-undeclared-source",
            detail: `${row.file}:${String(row.line)}: Source locator names undeclared source "${redactContactValues(entry.source)}".`,
          });
        }
        break;
      case "chapter":
        if (
          recordState === "found" &&
          (chapterKeys === null || !chapterKeys.has(entry.key))
        ) {
          findings.push({
            path: row.file,
            line: row.line,
            kind: "log-evidence-chapter-missing",
            detail: `${row.file}:${String(row.line)}: Chapter reference "chapter ${entry.key}" does not match any chapter in record "${row.record}".`,
          });
        }
        break;
      case "link":
        break;
      default: {
        const unhandled: never = entry;
        void unhandled;
      }
    }
  }
  return findings;
}

function auditRowWords(
  row: WeeklyLogRow,
  labelPattern: RegExp | null,
): WeeklyLogFinding[] {
  const findings: WeeklyLogFinding[] = [];
  if (hasRelationshipWordRun(row.what)) {
    findings.push({
      path: row.file,
      line: row.line,
      kind: "log-quote-run",
      detail: `${row.file}:${String(row.line)}: Row summary contains a double-quoted run of four or more words.`,
    });
  }
  const contacts = contactValues(row.what, { mode: "note-body" });
  if (contacts.length > 0) {
    const kinds = [...new Set(contacts.map((item) => item.kind))].join(", ");
    findings.push({
      path: row.file,
      line: row.line,
      kind: "log-contact-value",
      detail: `${row.file}:${String(row.line)}: Row summary contains a contact value (${kinds}).`,
    });
  }
  const labelRule =
    row.kind.kind === "core" ? logKindLabelRule(row.kind.name) : "checked";
  if (
    labelRule === "checked" &&
    labelPattern !== null &&
    labelPattern.test(row.what)
  ) {
    findings.push({
      path: row.file,
      line: row.line,
      kind: "log-label-word",
      detail: `${row.file}:${String(row.line)}: Row summary contains a label word.`,
    });
  }
  return findings;
}

function auditPatternDecisionRow(input: {
  readonly row: WeeklyLogRow;
  readonly recordRows: readonly WeeklyLogRow[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
}): WeeklyLogFinding | null {
  const { withheldIds, withdrawnIds } = projectLogRowsByPrivacy({
    rows: input.recordRows,
    noteLevel: input.row.level,
  });
  if (withdrawnIds.has(input.row.id)) return null;
  const finding = patternDecisionFindingForRow({
    row: input.row,
    rowsById: input.rowsById,
    spans: input.spans,
    withheldIds,
    withdrawnIds,
    mode: "audit",
  });
  if (finding === null) return null;
  return {
    path: input.row.file,
    line: input.row.line,
    kind: finding.kind,
    detail: `${input.row.file}:${String(input.row.line)}: ${finding.detail}`,
  };
}

function indexRowsByRecord(rows: readonly WeeklyLogRow[]): {
  readonly rowsByRecord: ReadonlyMap<RecordId, readonly WeeklyLogRow[]>;
  readonly rowsByIdByRecord: ReadonlyMap<
    RecordId,
    ReadonlyMap<LogRowId, WeeklyLogRow>
  >;
} {
  const rowsByRecord = new Map<RecordId, WeeklyLogRow[]>();
  const rowsByIdByRecord = new Map<RecordId, Map<LogRowId, WeeklyLogRow>>();
  for (const row of rows) {
    const list = rowsByRecord.get(row.record) ?? [];
    list.push(row);
    rowsByRecord.set(row.record, list);
    const byId =
      rowsByIdByRecord.get(row.record) ?? new Map<LogRowId, WeeklyLogRow>();
    byId.set(row.id, row);
    rowsByIdByRecord.set(row.record, byId);
  }
  return { rowsByRecord, rowsByIdByRecord };
}

function decisionFindingIfApplicable(input: {
  readonly row: WeeklyLogRow;
  readonly recordState: "found" | "missing";
  readonly detectorSpansForRecord: AuditWeeklyLogInput["detectorSpansForRecord"];
  readonly rowsByRecord: ReadonlyMap<RecordId, readonly WeeklyLogRow[]>;
  readonly rowsByIdByRecord: ReadonlyMap<
    RecordId,
    ReadonlyMap<LogRowId, WeeklyLogRow>
  >;
}): WeeklyLogFinding | null {
  if (
    input.recordState !== "found" ||
    input.detectorSpansForRecord === undefined ||
    !isPatternDecisionLogRow({ row: input.row })
  ) {
    return null;
  }
  const recordRows = input.rowsByRecord.get(input.row.record);
  const rowsById = input.rowsByIdByRecord.get(input.row.record);
  if (recordRows === undefined || rowsById === undefined) {
    return null;
  }
  const spans = input.detectorSpansForRecord(input.row.record);
  if (spans === null) {
    return null;
  }
  return auditPatternDecisionRow({
    row: input.row,
    recordRows,
    rowsById,
    spans,
  });
}

export function auditWeeklyLog(
  input: AuditWeeklyLogInput,
): readonly WeeklyLogFinding[] {
  const labelPattern = wordsPattern(input.labelWords);
  const findings: WeeklyLogFinding[] = [];
  const indexedRows =
    input.existingRows === undefined
      ? input.rows
      : [...input.existingRows, ...input.rows];
  const { rowsByRecord, rowsByIdByRecord } = indexRowsByRecord(indexedRows);
  for (const row of input.rows) {
    const recordState = input.resolveRecord(row.record);
    if (recordState === "missing") {
      findings.push({
        path: row.file,
        line: row.line,
        kind: "log-record-missing",
        detail: `${row.file}:${String(row.line)}: Record "${row.record}" does not resolve to one filed record.`,
      });
    }
    const kindFindings =
      recordState === "missing" &&
      row.kind.kind === "core" &&
      row.kind.name === "suggestion"
        ? []
        : kindRuleFindings({
            row,
            rowsById: rowsByIdByRecord.get(row.record) ?? emptyRowsById,
            archetypeTable: input.archetypeTable ?? null,
            activeArchetypes:
              input.activeArchetypesForRecord?.(row.record) ??
              emptyArchetypeSet,
          });
    findings.push(
      ...auditRowEvidence({ row, recordState, input }),
      ...auditRowWords(row, labelPattern),
      ...kindFindings,
    );
    const decisionFinding = decisionFindingIfApplicable({
      row,
      recordState,
      detectorSpansForRecord: input.detectorSpansForRecord,
      rowsByRecord,
      rowsByIdByRecord,
    });
    if (decisionFinding !== null) findings.push(decisionFinding);
  }
  return findings;
}
