import type { PrivacyLevel, RecordId } from "../../../../note-surface/rules.ts";
import {
  type LocalDay,
  isoWeekOfLocalDay,
} from "../../../../shared/local-day/rules.ts";
import { resolveLogKind } from "../../../archetypes/log-kinds/rules.ts";
import {
  type ArchetypeTable,
  archetypeTableStateOf,
} from "../../../archetypes/table/rules.ts";
import {
  type ArchetypeName,
  parseArchetypeName,
} from "../../../archetypes/table/text/rules.ts";
import type { ChapterKeySet } from "../../../chapter-keys/rules.ts";
import {
  type LinkGuard,
  type LinkGuardAnswer,
  type LinkReference,
  checkLinkReferences,
  linkUnavailableText,
} from "../../../link-guard/rules.ts";
import {
  type PatternDecisionFindingKind,
  patternDecisionFindingsForDraft,
} from "../../../pattern/decisions/audit/rules.ts";
import type { DetectorSpan } from "../../../pattern/decisions/rules.ts";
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
import type { UnattendedRowFindingKind } from "./unattended/rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

type WeeklyLogDraftAuditKind =
  | "row-id-gap"
  | "row-other-record"
  | "row-date-future"
  | "locator-not-held"
  | "link-unavailable"
  | "row-archetype-wrong"
  | "row-level-wrong"
  | UnattendedRowFindingKind
  | PatternDecisionFindingKind;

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

function isArchetypeKindMismatch(
  rawLine: string,
  table: ArchetypeTable | null,
): boolean {
  const cells = rawLine.split("\t");
  const rawKind = cells[4] ?? "";
  const rawArchetype = cells[9] ?? "";
  const archetype =
    rawArchetype === "-"
      ? ({ kind: "core" } as const)
      : (() => {
          const parsed = parseArchetypeName(rawArchetype);
          return parsed !== null && table?.archetypes.has(parsed) === true
            ? ({ kind: "named", name: parsed } as const)
            : null;
        })();
  if (archetype === null) return false;
  const resolved = resolveLogKind({ rawKind, archetype, table });
  return (
    !resolved.ok &&
    (resolved.reason === "archetype-kind-requires-archetype" ||
      resolved.reason === "kind-not-defined-by-archetype")
  );
}

function auditSingleDraftRow(input: {
  readonly row: WeeklyLogRow;
  readonly targetRecordId: RecordId;
  readonly today: LocalDay;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly recordArchetypes: ReadonlySet<ArchetypeName>;
  readonly expectedLevel: PrivacyLevel;
  readonly linkGuardAnswers: ReadonlyMap<LinkReference, LinkGuardAnswer>;
}): readonly WeeklyLogDraftFinding[] {
  const { row } = input;
  const findings: WeeklyLogDraftFinding[] = [];
  if (row.kind.kind === "core" && row.kind.name === "owner-note") {
    findings.push({
      check: "draft-audit",
      kind: "log-row-kind",
      line: row.line,
      detail: refusalLine({
        problem: `Row "${row.id}" uses kind "owner-note", which cannot be drafted.`,
        repair: "owner-note rows are written only by brief refresh --rescue.",
      }),
    });
  }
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
  if (
    row.archetype.kind === "named" &&
    !input.recordArchetypes.has(row.archetype.name)
  ) {
    findings.push({
      check: "draft-audit",
      kind: "row-archetype-wrong",
      line: row.line,
      detail: `Archetype "${row.archetype.name}" is not in record "${input.targetRecordId}"'s current composed archetype set.`,
    });
  }
  if (row.level !== input.expectedLevel) {
    findings.push({
      check: "draft-audit",
      kind: "row-level-wrong",
      line: row.line,
      detail: `Row level "${row.level}" must equal the record's current privacy level "${input.expectedLevel}".`,
    });
  }
  for (const entry of row.evidence) {
    if (entry.kind === "locator" && !input.heldSourceLocators.has(entry.raw)) {
      findings.push({
        check: "draft-audit",
        kind: "locator-not-held",
        line: row.line,
        detail: `Source locator is not held as an eligible item for record "${input.targetRecordId}".`,
      });
    } else if (
      row.record === input.targetRecordId &&
      entry.kind === "link" &&
      (input.linkGuardAnswers.get(entry.reference) ?? "unavailable") ===
        "unavailable"
    ) {
      findings.push({
        check: "draft-audit",
        kind: "link-unavailable",
        line: row.line,
        detail: linkUnavailableText(entry.reference),
      });
    }
  }
  return findings;
}

function draftAuditRowFindings(input: {
  readonly rows: readonly WeeklyLogRow[];
  readonly targetRecordId: RecordId;
  readonly today: LocalDay;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly recordArchetypes: ReadonlySet<ArchetypeName>;
  readonly expectedLevel: PrivacyLevel;
  readonly linkGuardAnswers: ReadonlyMap<LinkReference, LinkGuardAnswer>;
}): readonly WeeklyLogDraftFinding[] {
  return input.rows.flatMap((row) =>
    auditSingleDraftRow({
      row,
      targetRecordId: input.targetRecordId,
      today: input.today,
      heldSourceLocators: input.heldSourceLocators,
      recordArchetypes: input.recordArchetypes,
      expectedLevel: input.expectedLevel,
      linkGuardAnswers: input.linkGuardAnswers,
    }),
  );
}

function mapParsedDraftFinding(input: {
  readonly finding: WeeklyLogFinding;
  readonly rawLine: string;
  readonly targetFile: WeeklyLogRelativePath;
  readonly archetypeTable: ArchetypeTable | null;
  readonly parsedFirstId: ReturnType<typeof parseLogRowId>;
  readonly expectedFirstIdNumber: number;
}): WeeklyLogDraftFinding {
  const { finding } = input;
  const isFirstIdGap =
    input.parsedFirstId !== null &&
    logRowNumberOf(input.parsedFirstId) !== input.expectedFirstIdNumber;
  if (isFirstIdGap && finding.kind === "log-row-id") {
    return {
      check: "draft-audit",
      kind: "row-id-gap",
      line: 1,
      detail: `First draft row ID "${input.parsedFirstId}" must be "L${String(input.expectedFirstIdNumber)}".`,
    };
  }
  if (
    finding.kind === "log-row-kind" &&
    isArchetypeKindMismatch(input.rawLine, input.archetypeTable)
  ) {
    return {
      check: "draft-audit",
      kind: "row-archetype-wrong",
      line: finding.line,
      detail: stripFindingPrefix(finding, input.targetFile),
    };
  }
  return toDraftWeeklyLogFinding(finding, input.targetFile);
}

function parseDraftLines(input: {
  readonly lines: readonly string[];
  readonly draftFile: WeeklyLogFileInput;
  readonly existingRows: readonly WeeklyLogRow[];
  readonly archetypeTable: ArchetypeTable | null;
}): {
  readonly rows: readonly WeeklyLogRow[];
  readonly findings: readonly WeeklyLogDraftFinding[];
} {
  const state = seedWeeklyLogParseState(
    input.existingRows,
    "draft",
    archetypeTableStateOf(input.archetypeTable),
  );
  const expectedFirstIdNumber = state.expectedNextIdNumber;
  const findings: WeeklyLogDraftFinding[] = [];
  for (let index = 0; index < input.lines.length; index += 1) {
    const rawLine = input.lines[index];
    if (rawLine === undefined) continue;
    const before = state.findings.length;
    parseWeeklyLogDataLine({
      rawLine,
      file: input.draftFile,
      line: index + 1,
      state,
    });
    const firstCell = rawLine.split("\t")[0] ?? "";
    const parsedFirstId = index === 0 ? parseLogRowId(firstCell) : null;
    for (const finding of state.findings.slice(before)) {
      findings.push(
        mapParsedDraftFinding({
          finding,
          rawLine,
          targetFile: input.draftFile.path,
          archetypeTable: input.archetypeTable,
          parsedFirstId,
          expectedFirstIdNumber,
        }),
      );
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

const emptyArchetypeSet: ReadonlySet<ArchetypeName> = new Set();

export async function auditWeeklyLogDraft(input: {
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
  readonly archetypeTable: ArchetypeTable | null;
  readonly recordArchetypes: ReadonlySet<ArchetypeName>;
  readonly expectedLevel: PrivacyLevel;
  readonly detectorSpans: readonly DetectorSpan[];
  readonly unattendedRowFindings: (
    rows: readonly WeeklyLogRow[],
  ) => readonly WeeklyLogDraftFinding[];
  readonly linkGuard?: LinkGuard;
  readonly linkGuardTimeoutMs?: number;
}): Promise<WeeklyLogDraftAuditAnswer> {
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
    archetypeTable: input.archetypeTable,
  });
  findings.push(...parsed.findings);
  const semanticFindings = auditWeeklyLog({
    rows: parsed.rows,
    existingRows: input.existingRows,
    resolveRecord: input.resolveRecord,
    chapterKeysForRecord: input.chapterKeysForRecord,
    declaredSources: input.declaredSources,
    labelWords: input.labelWords,
    archetypeTable: input.archetypeTable,
    activeArchetypesForRecord: (recordId) =>
      recordId === input.targetRecordId
        ? input.recordArchetypes
        : emptyArchetypeSet,
  }).map((finding) => toDraftWeeklyLogFinding(finding, targetFile));
  findings.push(...semanticFindings);
  const linkReferences = parsed.rows
    .filter((row) => row.record === input.targetRecordId)
    .flatMap((row) =>
      row.evidence.flatMap((entry) =>
        entry.kind === "link" ? [entry.reference] : [],
      ),
    );
  const linkGuardAnswers = await checkLinkReferences({
    references: linkReferences,
    citingRecord: input.targetRecordId,
    purpose: "audit",
    ...(input.linkGuard === undefined ? {} : { guard: input.linkGuard }),
    ...(input.linkGuardTimeoutMs === undefined
      ? {}
      : { timeoutMs: input.linkGuardTimeoutMs }),
  });
  findings.push(
    ...draftAuditRowFindings({
      rows: parsed.rows,
      targetRecordId: input.targetRecordId,
      today: input.today,
      heldSourceLocators: input.heldSourceLocators,
      recordArchetypes: input.recordArchetypes,
      expectedLevel: input.expectedLevel,
      linkGuardAnswers,
    }),
    ...patternDecisionFindingsForDraft({
      draftRows: parsed.rows,
      existingRows: input.existingRows,
      targetRecordId: input.targetRecordId,
      expectedLevel: input.expectedLevel,
      spans: input.detectorSpans,
    }).map(
      (finding): WeeklyLogDraftFinding => ({
        check: "draft-audit",
        kind: finding.kind,
        line: finding.line,
        detail: finding.detail,
      }),
    ),
    ...input.unattendedRowFindings(parsed.rows),
  );
  return draftAuditOutcomeFor(split.lines.length, targetFile, findings);
}
