import type { RecordId, SectionRead } from "../../../note-surface/rules.ts";
import type { ReopenRequest } from "../../../shared/item-store/reopen-requests/rules.ts";
import type { ChapterKey } from "../../../shared/item-store/rules.ts";
import type { LocalDay } from "../../../shared/local-day/rules.ts";
import { approvedChaptersOf } from "../../chapter-plan/rules.ts";
import type { ParsedDraftBlock } from "../../draft-audit/parse/rules.ts";
import {
  type RevisedChapterReference,
  reconfirmationItemsFor,
} from "../../revisions/reconfirmation/rules.ts";
import type { EvidenceEntry } from "../../section/claim-evidence/rules.ts";
import type { ChapterWindowSpan } from "../../section/provenance/fields/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import { parseRelationshipSection } from "../../section/rules.ts";
import type { LogRowId, WeeklyLogRow } from "../../weekly-log/rules.ts";
import {
  type DetectorSpan,
  detectorSpansFor,
  isPatternDecisionLogRow,
  latestPatternDecisionByKind,
  patternDecisionKindOf,
} from "../decisions/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

type PatternClaimAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: "pattern-not-in-force";
  readonly line: number;
  readonly detail: string;
};

type ConfirmedPatternRowStatus =
  | { readonly kind: "in-force" }
  | {
      readonly kind: "invalidated-by-revision";
      readonly rowId: LogRowId;
      readonly revisedChapterKey: ChapterKey;
      readonly revisedDate: LocalDay;
    }
  | { readonly kind: "not-in-force" };

function citedLogIdsOf(entries: readonly EvidenceEntry[]): readonly LogRowId[] {
  const ids: LogRowId[] = [];
  for (const entry of entries) {
    switch (entry.kind) {
      case "log":
        ids.push(entry.id);
        break;
      case "locator":
      case "chapter":
      case "link":
      case "contact":
      case "link-malformed":
      case "unknown":
        break;
      default: {
        const unhandled: never = entry;
        void unhandled;
      }
    }
  }
  return ids;
}

function hasOtherRecordLogRef(
  logIds: readonly LogRowId[],
  logRowRecords: ReadonlyMap<LogRowId, RecordId>,
  recordId: RecordId,
): boolean {
  for (const id of logIds) {
    const owner = logRowRecords.get(id);
    if (owner !== undefined && owner !== recordId) {
      return true;
    }
  }
  return false;
}

function confirmedPatternRowStatusOf(input: {
  readonly rowId: LogRowId;
  readonly recordId: RecordId;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
  readonly latestByKind: ReturnType<typeof latestPatternDecisionByKind>;
  readonly invalidatedByRowId: ReadonlyMap<
    LogRowId,
    readonly RevisedChapterReference[]
  >;
}): ConfirmedPatternRowStatus {
  if (
    input.withheldIds.has(input.rowId) ||
    input.withdrawnIds.has(input.rowId)
  ) {
    return { kind: "not-in-force" };
  }
  const row = input.rowsById.get(input.rowId);
  if (row === undefined || !isPatternDecisionLogRow({ row })) {
    return { kind: "not-in-force" };
  }
  if (row.kind.kind !== "core" || row.kind.name !== "pattern-confirmed") {
    return { kind: "not-in-force" };
  }
  const outcome = patternDecisionKindOf({
    recordId: input.recordId,
    refs: row.refs,
    rowsById: input.rowsById,
    spans: input.spans,
    withheldIds: input.withheldIds,
    withdrawnIds: input.withdrawnIds,
  });
  switch (outcome.kind) {
    case "invalid":
      return { kind: "not-in-force" };
    case "decided": {
      const winning = input.latestByKind.get(outcome.logKind);
      if (
        winning === undefined ||
        winning.decision !== "confirmed" ||
        winning.rowId !== row.id
      ) {
        return { kind: "not-in-force" };
      }
      const invalidated = input.invalidatedByRowId.get(row.id)?.[0];
      if (invalidated !== undefined) {
        return {
          kind: "invalidated-by-revision",
          rowId: row.id,
          revisedChapterKey: invalidated.chapterKey,
          revisedDate: invalidated.revisedDate,
        };
      }
      return { kind: "in-force" };
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

function patternClaimFindingForLine(input: {
  readonly chapter: ParsedDraftBlock;
  readonly index: number;
  readonly entries: readonly EvidenceEntry[] | undefined;
  readonly recordId: RecordId;
  readonly logRowRecords: ReadonlyMap<LogRowId, RecordId>;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
  readonly latestByKind: ReturnType<typeof latestPatternDecisionByKind>;
  readonly invalidatedByRowId: ReadonlyMap<
    LogRowId,
    readonly RevisedChapterReference[]
  >;
}): PatternClaimAuditFinding | null {
  if (input.entries === undefined || input.entries.length === 0) return null;
  const logIds = citedLogIdsOf(input.entries);
  if (hasOtherRecordLogRef(logIds, input.logRowRecords, input.recordId)) {
    return null;
  }
  if (logIds.some((id) => input.withheldIds.has(id))) {
    return null;
  }
  let invalidatedStatus: Extract<
    ConfirmedPatternRowStatus,
    { readonly kind: "invalidated-by-revision" }
  > | null = null;
  for (const id of logIds) {
    const status = confirmedPatternRowStatusOf({
      rowId: id,
      recordId: input.recordId,
      rowsById: input.rowsById,
      spans: input.spans,
      withheldIds: input.withheldIds,
      withdrawnIds: input.withdrawnIds,
      latestByKind: input.latestByKind,
      invalidatedByRowId: input.invalidatedByRowId,
    });
    switch (status.kind) {
      case "in-force":
        return null;
      case "invalidated-by-revision":
        invalidatedStatus ??= status;
        break;
      case "not-in-force":
        break;
      default: {
        const unhandled: never = status;
        return unhandled;
      }
    }
  }
  const position = input.index + 1;
  const line =
    input.chapter.claimLines[input.index] ??
    input.chapter.provenanceLine ??
    input.chapter.headingLine;
  if (invalidatedStatus !== null) {
    return {
      check: "draft-audit",
      kind: "pattern-not-in-force",
      line,
      detail: refusalLine({
        problem: `Chapter "${input.chapter.heading}" pattern line ${String(position)} cites pattern-confirmed row "${invalidatedStatus.rowId}", which rested on chapter "${invalidatedStatus.revisedChapterKey}" revised on ${invalidatedStatus.revisedDate}.`,
        repair:
          "append a new pattern-confirmed weekly log row after the chapter revision via weekly-log apply and cite it in claim evidence, or remove the Pattern: claim.",
      }),
    };
  }
  return {
    check: "draft-audit",
    kind: "pattern-not-in-force",
    line,
    detail: refusalLine({
      problem: `Chapter "${input.chapter.heading}" pattern line ${String(position)} has no in-force pattern-confirmed log row in claim evidence.`,
      repair:
        'append a pattern-confirmed weekly log row for this pattern via weekly-log apply and cite "log <id>" in claim evidence, or remove the Pattern: claim.',
    }),
  };
}

export function patternClaimAuditFindings(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly openWindow: ChapterWindowSpan;
  readonly recordId: RecordId;
  readonly logRowRecords: ReadonlyMap<LogRowId, RecordId>;
  readonly recordLogRows: readonly WeeklyLogRow[];
  readonly reopenRequests: readonly ReopenRequest[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
}): readonly PatternClaimAuditFinding[] {
  const { singleNewChapter } = input;
  if (singleNewChapter === null || singleNewChapter.provenanceRaw === null) {
    return [];
  }
  if (!singleNewChapter.claims.some((claim) => claim.mark === "Pattern")) {
    return [];
  }
  const parsed = parseChapterProvenance(singleNewChapter.provenanceRaw, false);
  if (parsed.claimEvidence === null) {
    return [];
  }
  const parsedSection = parseRelationshipSection(
    input.section,
    input.sectionHeading,
  );
  const spans = detectorSpansFor({
    approvedChapters: approvedChaptersOf(parsedSection, input.section.leftNote),
    openWindow: input.openWindow,
  });
  const latestByKind = latestPatternDecisionByKind({
    recordId: input.recordId,
    rows: input.recordLogRows,
    spans,
  });
  const { invalidatedByRowId } = reconfirmationItemsFor({
    recordId: input.recordId,
    parsedSection,
    leftNote: input.section.leftNote,
    recordRows: input.recordLogRows,
    spans,
    reopenRequests: input.reopenRequests,
    withheldIds: input.withheldIds,
    withdrawnIds: input.withdrawnIds,
  });
  const rowsById = new Map<LogRowId, WeeklyLogRow>(
    input.recordLogRows.map((row) => [row.id, row]),
  );
  const findings: PatternClaimAuditFinding[] = [];
  for (let index = 0; index < singleNewChapter.claims.length; index += 1) {
    const claim = singleNewChapter.claims[index];
    if (claim === undefined || claim.mark !== "Pattern") continue;
    const finding = patternClaimFindingForLine({
      chapter: singleNewChapter,
      index,
      entries: parsed.claimEvidence.get(index + 1),
      recordId: input.recordId,
      logRowRecords: input.logRowRecords,
      rowsById,
      spans,
      withheldIds: input.withheldIds,
      withdrawnIds: input.withdrawnIds,
      latestByKind,
      invalidatedByRowId,
    });
    if (finding !== null) findings.push(finding);
  }
  return findings;
}
