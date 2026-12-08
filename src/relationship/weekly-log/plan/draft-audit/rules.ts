import type { RecordId } from "../../../../note-surface/rules.ts";
import type { ChapterKeySet } from "../../../chapter-keys/rules.ts";
import {
  type LocalDay,
  isoWeekOfLocalDay,
} from "../../../../shared/local-day/rules.ts";
import { auditWeeklyLog } from "../../audit/rules.ts";
import {
  type ParsedWeeklyLogFile,
  type WeeklyLogFileInput,
  parseWeeklyLogDataLine,
  seedWeeklyLogParseState,
  weeklyLogParseOutcome,
} from "../../parse/rules.ts";
import {
  type WeeklyLogFinding,
  type WeeklyLogFindingKind,
  type WeeklyLogRelativePath,
  type WeeklyLogRow,
  logRowNumberOf,
  parseLogRowId,
  parseWeeklyLogRelativePath,
} from "../../rules.ts";

type WeeklyLogDraftAuditKind =
  | "row-id-gap"
  | "row-other-record"
  | "row-date-future"
  | "locator-not-held";

type WeeklyLogDraftFinding = {
  readonly check: "weekly-log" | "draft-audit";
  readonly kind: WeeklyLogFindingKind | WeeklyLogDraftAuditKind;
  readonly line: number;
  readonly detail: string;
};

export type WeeklyLogDraftAuditAnswer =
  | {
      readonly status: "awaiting-approval";
      readonly rowCount: number;
      readonly targetFile: WeeklyLogRelativePath;
      readonly findings: readonly [];
    }
  | {
      readonly status: "findings";
      readonly rowCount: number;
      readonly targetFile: WeeklyLogRelativePath;
      readonly findings: readonly [
        WeeklyLogDraftFinding,
        ...WeeklyLogDraftFinding[],
      ];
    };

function stripFindingPrefix(
  finding: WeeklyLogFinding,
  targetFile: WeeklyLogRelativePath,
): string {
  const prefix = `${targetFile}:${String(finding.line)}: `;
  return finding.detail.startsWith(prefix)
    ? finding.detail.slice(prefix.length)
    : finding.detail;
}

function toDraftWeeklyLogFinding(
  finding: WeeklyLogFinding,
  targetFile: WeeklyLogRelativePath,
): WeeklyLogDraftFinding {
  return {
    check: "weekly-log",
    kind: finding.kind,
    line: finding.line,
    detail: stripFindingPrefix(finding, targetFile),
  };
}

function draftAuditRowFindings(input: {
  readonly rows: readonly WeeklyLogRow[];
  readonly targetRecordId: RecordId;
  readonly today: LocalDay;
  readonly heldSourceLocators: ReadonlySet<string>;
}): readonly WeeklyLogDraftFinding[] {
  const findings: WeeklyLogDraftFinding[] = [];
  for (const row of input.rows) {
    if (row.record !== input.targetRecordId) {
      findings.push({
        check: "draft-audit",
        kind: "row-other-record",
        line: row.line,
        detail: `Row belongs to record "${row.record}", not "${input.targetRecordId}".`,
      });
    }
    if (row.date > input.today) {
      findings.push({
        check: "draft-audit",
        kind: "row-date-future",
        line: row.line,
        detail: `Row date "${row.date}" is after today ("${input.today}").`,
      });
    }
    for (const entry of row.evidence) {
      if (
        entry.kind === "locator" &&
        !input.heldSourceLocators.has(entry.raw)
      ) {
        findings.push({
          check: "draft-audit",
          kind: "locator-not-held",
          line: row.line,
          detail: `Source locator is not held as an eligible item for record "${input.targetRecordId}".`,
        });
      }
    }
  }
  return findings;
}

function parseDraftLines(input: {
  readonly lines: readonly string[];
  readonly draftFile: WeeklyLogFileInput;
  readonly existingRows: readonly WeeklyLogRow[];
}): {
  readonly rows: readonly WeeklyLogRow[];
  readonly findings: readonly WeeklyLogDraftFinding[];
} {
  const state = seedWeeklyLogParseState(input.existingRows, "draft");
  const expectedFirstIdNumber = state.expectedNextIdNumber;
  const findings: WeeklyLogDraftFinding[] = [];
  for (let index = 0; index < input.lines.length; index += 1) {
    const rawLine = input.lines[index];
    if (rawLine === undefined) continue;
    const line = index + 1;
    const before = state.findings.length;
    parseWeeklyLogDataLine({
      rawLine,
      file: input.draftFile,
      line,
      state,
    });
    const firstCell = rawLine.split("\t")[0] ?? "";
    const parsedFirstId = index === 0 ? parseLogRowId(firstCell) : null;
    const isFirstIdGap =
      parsedFirstId !== null &&
      logRowNumberOf(parsedFirstId) !== expectedFirstIdNumber;
    for (const finding of state.findings.slice(before)) {
      if (isFirstIdGap && finding.kind === "log-row-id") {
        findings.push({
          check: "draft-audit",
          kind: "row-id-gap",
          line: 1,
          detail: `First draft row ID "${parsedFirstId}" must be "L${String(expectedFirstIdNumber)}".`,
        });
      } else {
        findings.push(toDraftWeeklyLogFinding(finding, input.draftFile.path));
      }
    }
  }
  const parsed = weeklyLogParseOutcome(state);
  return { rows: parsed.rows, findings };
}

function draftAuditOutcomeFor(
  rowCount: number,
  targetFile: WeeklyLogRelativePath,
  findings: readonly WeeklyLogDraftFinding[],
): WeeklyLogDraftAuditAnswer {
  const ordered = findings.toSorted((left, right) => left.line - right.line);
  const [firstFinding, ...restFindings] = ordered;
  if (firstFinding === undefined) {
    return {
      status: "awaiting-approval",
      rowCount,
      targetFile,
      findings: [],
    };
  }
  return {
    status: "findings",
    rowCount,
    targetFile,
    findings: [firstFinding, ...restFindings],
  };
}

function splitDraftText(
  draftText: string,
  targetFile: WeeklyLogRelativePath,
):
  | {
      readonly ok: true;
      readonly lines: readonly string[];
      readonly shapeFindings: readonly WeeklyLogDraftFinding[];
    }
  | { readonly ok: false; readonly answer: WeeklyLogDraftAuditAnswer } {
  if (draftText.startsWith("\uFEFF")) {
    return {
      ok: false,
      answer: draftAuditOutcomeFor(0, targetFile, [
        {
          check: "weekly-log",
          kind: "log-file-shape",
          line: 1,
          detail: "Draft file starts with a UTF-8 BOM.",
        },
      ]),
    };
  }
  const hasTrailingNewline = draftText.endsWith("\n");
  const trimmedEnd = hasTrailingNewline ? draftText.slice(0, -1) : draftText;
  const lines = trimmedEnd === "" ? [] : trimmedEnd.split("\n");
  if (lines.length === 0) {
    return {
      ok: false,
      answer: draftAuditOutcomeFor(0, targetFile, [
        {
          check: "weekly-log",
          kind: "log-file-shape",
          line: 1,
          detail: "Draft file has no rows to append.",
        },
      ]),
    };
  }
  const shapeFindings: WeeklyLogDraftFinding[] = hasTrailingNewline
    ? []
    : [
        {
          check: "weekly-log",
          kind: "log-file-shape",
          line: lines.length,
          detail: "Draft file must end with a single LF newline.",
        },
      ];
  return { ok: true, lines, shapeFindings };
}

export function auditWeeklyLogDraft(input: {
  readonly draftText: string;
  readonly today: LocalDay;
  readonly targetRecordId: RecordId;
  readonly existingFiles: readonly ParsedWeeklyLogFile[];
  readonly existingRows: readonly WeeklyLogRow[];
  readonly resolveRecord: (recordId: RecordId) => "found" | "missing";
  readonly chapterKeysForRecord: (recordId: RecordId) => ChapterKeySet | null;
  readonly declaredSources: ReadonlySet<string>;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly labelWords: readonly string[];
}): WeeklyLogDraftAuditAnswer {
  const todayIso = isoWeekOfLocalDay(input.today);
  const targetFile = parseWeeklyLogRelativePath(
    `weekly-log/${todayIso.fileKey}.tsv`,
  );
  if (targetFile === null) {
    throw new Error("Target weekly log file path is invalid.");
  }
  const split = splitDraftText(input.draftText, targetFile);
  if (!split.ok) return split.answer;
  const findings: WeeklyLogDraftFinding[] = [...split.shapeFindings];
  if (input.existingFiles.some((file) => file.fileKey > todayIso.fileKey)) {
    findings.push({
      check: "weekly-log",
      kind: "log-file-shape",
      line: 1,
      detail: `Existing weekly log already has a file later than ISO week-year ${todayIso.fileKey}.`,
    });
  }
  const parsed = parseDraftLines({
    lines: split.lines,
    draftFile: {
      path: targetFile,
      fileKey: todayIso.fileKey,
      text: input.draftText,
    },
    existingRows: input.existingRows,
  });
  findings.push(...parsed.findings);
  const semanticFindings = auditWeeklyLog({
    rows: parsed.rows,
    resolveRecord: input.resolveRecord,
    chapterKeysForRecord: input.chapterKeysForRecord,
    declaredSources: input.declaredSources,
    labelWords: input.labelWords,
  }).map((finding) => toDraftWeeklyLogFinding(finding, targetFile));
  findings.push(...semanticFindings);
  findings.push(
    ...draftAuditRowFindings({
      rows: parsed.rows,
      targetRecordId: input.targetRecordId,
      today: input.today,
      heldSourceLocators: input.heldSourceLocators,
    }),
  );
  return draftAuditOutcomeFor(split.lines.length, targetFile, findings);
}
