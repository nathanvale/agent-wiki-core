import { contactValues } from "../../../contact-values/rules.ts";
import type { RecordId } from "../../../note-surface/rules.ts";
import type { ChapterKeySet } from "../../chapter-keys/rules.ts";
import { hasRelationshipWordRun, wordsPattern } from "../../rules.ts";
import {
  type WeeklyLogFinding,
  type WeeklyLogRow,
  logKindLabelRule,
} from "../rules.ts";

type AuditWeeklyLogInput = {
  readonly rows: readonly WeeklyLogRow[];
  readonly resolveRecord: (recordId: RecordId) => "found" | "missing";
  readonly chapterKeysForRecord: (recordId: RecordId) => ChapterKeySet | null;
  readonly declaredSources?: ReadonlySet<string>;
  readonly labelWords: readonly string[];
};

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

export function auditWeeklyLog(
  input: AuditWeeklyLogInput,
): readonly WeeklyLogFinding[] {
  const labelPattern = wordsPattern(input.labelWords);
  const findings: WeeklyLogFinding[] = [];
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
    for (const finding of auditRowEvidence({ row, recordState, input })) {
      findings.push(finding);
    }
    for (const finding of auditRowWords(row, labelPattern)) {
      findings.push(finding);
    }
  }
  return findings;
}
