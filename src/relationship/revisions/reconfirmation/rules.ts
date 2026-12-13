import { z } from "zod";
import type { RecordId, SectionRead } from "../../../note-surface/rules.ts";
import type { ReopenRequest } from "../../../shared/item-store/reopen-requests/rules.ts";
import {
  type ChapterKey,
  type LogRowNumber,
  parseChapterKey,
} from "../../../shared/item-store/rules.ts";
import type { LocalDay } from "../../../shared/local-day/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import {
  type DetectorSpan,
  detectorSpanForDate,
  latestPatternDecisionByKind,
  sightingEvidenceOf,
} from "../../pattern/decisions/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import type { ParsedRelationshipSection } from "../../section/rules.ts";
import { chapterKeyOf } from "../../section/title/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  logRowIdOrder,
  logRowNumberOf,
} from "../../weekly-log/rules.ts";
import {
  type LaterChapterReconfirmationItem,
  type RevisedChapterReference,
  laterChapterPatternItemsFor,
} from "./later-chapters/rules.ts";

export type { RevisedChapterReference };

const patternKindNameSchema = z.string().min(1).brand<"PatternKindName">();
type PatternKindName = z.infer<typeof patternKindNameSchema>;

export type ReconfirmationItem =
  | {
      readonly kind: "pattern-confirmed-row";
      readonly rowId: LogRowId;
      readonly date: LocalDay;
      readonly patternKind: PatternKindName;
      readonly revisedChapterKey: ChapterKey;
      readonly revisedDate: LocalDay;
    }
  | LaterChapterReconfirmationItem;

type ReconfirmationContext = {
  readonly recordId: RecordId;
  readonly parsedSection: ParsedRelationshipSection;
  readonly leftNote: SectionRead["leftNote"];
  readonly recordRows: readonly WeeklyLogRow[];
  readonly spans: readonly DetectorSpan[];
  readonly reopenRequests: readonly ReopenRequest[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
};

type ConfirmedRowReconfirmation = Extract<
  ReconfirmationItem,
  { readonly kind: "pattern-confirmed-row" }
>;

function revisedAfterLogRowByChapter(
  recordId: RecordId,
  reopenRequests: readonly ReopenRequest[],
): ReadonlyMap<ChapterKey, LogRowNumber> {
  const byChapter = new Map<ChapterKey, LogRowNumber>();
  for (const request of reopenRequests) {
    if (
      request.recordId === recordId &&
      request.state === "closed" &&
      request.resolution.kind === "revised"
    ) {
      byChapter.set(request.chapterKey, request.resolution.revisedAfterLogRow);
    }
  }
  return byChapter;
}

function revisedChapterEntryOf(input: {
  readonly rawKey: string | null;
  readonly version: number;
  readonly fields: string;
  readonly afterByChapter: ReadonlyMap<ChapterKey, LogRowNumber>;
}): RevisedChapterReference | null {
  if (input.version < 2 || input.rawKey === null) return null;
  const chapterKey = parseChapterKey(input.rawKey);
  if (chapterKey === null) return null;
  const provenance = parseChapterProvenance(input.fields, false);
  if (!provenance.approved || provenance.revision.kind !== "revised") {
    return null;
  }
  return {
    chapterKey,
    revisedDate: provenance.revision.revisedDate,
    revisedAfterLogRow: input.afterByChapter.get(chapterKey) ?? null,
  };
}

function collectRevisedChapters(input: {
  readonly recordId: RecordId;
  readonly parsedSection: ParsedRelationshipSection;
  readonly leftNote: SectionRead["leftNote"];
  readonly reopenRequests: readonly ReopenRequest[];
}): readonly RevisedChapterReference[] {
  const afterByChapter = revisedAfterLogRowByChapter(
    input.recordId,
    input.reopenRequests,
  );
  const byKey = new Map<ChapterKey, RevisedChapterReference>();
  for (const block of input.parsedSection.blocks) {
    if (block.kind !== "chapter" || block.isDraft || block.entry === null) {
      continue;
    }
    const entry = revisedChapterEntryOf({
      rawKey: block.title.key ?? chapterKeyOf(block.heading),
      version: block.entry.version,
      fields: block.entry.fields,
      afterByChapter,
    });
    if (entry !== null) byKey.set(entry.chapterKey, entry);
  }
  for (const left of input.leftNote) {
    const entry = revisedChapterEntryOf({
      rawKey: chapterKeyOf(left.key),
      version: left.entry.version,
      fields: left.entry.fields,
      afterByChapter,
    });
    if (entry !== null && !byKey.has(entry.chapterKey)) {
      byKey.set(entry.chapterKey, entry);
    }
  }
  return [...byKey.values()].toSorted((left, right) =>
    textOrder(left.chapterKey, right.chapterKey),
  );
}

function isRowBeforeOrAtRevision(input: {
  readonly rowId: LogRowId;
  readonly rowDate: LocalDay;
  readonly revision: RevisedChapterReference;
}): boolean {
  if (input.revision.revisedAfterLogRow !== null) {
    const rowNumber = logRowNumberOf(input.rowId);
    if (rowNumber === null) return false;
    return rowNumber <= input.revision.revisedAfterLogRow;
  }
  return input.rowDate <= input.revision.revisedDate;
}

function isStrictlyAfterRevision(input: {
  readonly rowId: LogRowId;
  readonly rowDate: LocalDay;
  readonly revision: RevisedChapterReference;
}): boolean {
  if (input.revision.revisedAfterLogRow !== null) {
    const rowNumber = logRowNumberOf(input.rowId);
    return rowNumber !== null && rowNumber > input.revision.revisedAfterLogRow;
  }
  return input.rowDate > input.revision.revisedDate;
}

function rowRestsOnChapter(input: {
  readonly row: WeeklyLogRow;
  readonly chapterKey: ChapterKey;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
}): boolean {
  if (
    input.row.evidence.some(
      (entry) => entry.kind === "chapter" && entry.key === input.chapterKey,
    )
  ) {
    return true;
  }
  const sightings: WeeklyLogRow[] = [];
  for (const refId of input.row.refs) {
    const cited = input.rowsById.get(refId);
    if (cited !== undefined) sightings.push(cited);
  }
  if (
    sightingEvidenceOf({ sightings }).some(
      (entry) => entry.kind === "chapter" && entry.key === input.chapterKey,
    )
  ) {
    return true;
  }
  for (const sighting of sightings) {
    const span = detectorSpanForDate({
      date: sighting.date,
      spans: input.spans,
    });
    if (
      span !== null &&
      span.kind === "approved-chapter" &&
      span.chapterKey === input.chapterKey
    ) {
      return true;
    }
  }
  return false;
}

function invalidatedItemsForDecision(input: {
  readonly decision: {
    readonly rowId: LogRowId;
    readonly date: LocalDay;
    readonly patternKind: PatternKindName;
  };
  readonly row: WeeklyLogRow;
  readonly revisedChapters: readonly RevisedChapterReference[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
  readonly invalidatedByRowId: Map<LogRowId, RevisedChapterReference[]>;
}): readonly ConfirmedRowReconfirmation[] {
  const items: ConfirmedRowReconfirmation[] = [];
  for (const revised of input.revisedChapters) {
    if (
      !isRowBeforeOrAtRevision({
        rowId: input.decision.rowId,
        rowDate: input.decision.date,
        revision: revised,
      }) ||
      !rowRestsOnChapter({
        row: input.row,
        chapterKey: revised.chapterKey,
        rowsById: input.rowsById,
        spans: input.spans,
      })
    ) {
      continue;
    }
    items.push({
      kind: "pattern-confirmed-row",
      rowId: input.decision.rowId,
      date: input.decision.date,
      patternKind: input.decision.patternKind,
      revisedChapterKey: revised.chapterKey,
      revisedDate: revised.revisedDate,
    });
    const existing = input.invalidatedByRowId.get(input.decision.rowId);
    if (existing === undefined) {
      input.invalidatedByRowId.set(input.decision.rowId, [revised]);
    } else if (
      !existing.some((entry) => entry.chapterKey === revised.chapterKey)
    ) {
      existing.push(revised);
    }
  }
  return items;
}

function invalidatedConfirmedRowsFor(input: {
  readonly revisedChapters: readonly RevisedChapterReference[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
  readonly latestByKind: ReturnType<typeof latestPatternDecisionByKind>;
  readonly withheldIds: ReadonlySet<LogRowId>;
}): {
  readonly items: readonly ConfirmedRowReconfirmation[];
  readonly invalidatedByRowId: ReadonlyMap<
    LogRowId,
    readonly RevisedChapterReference[]
  >;
} {
  const items: ConfirmedRowReconfirmation[] = [];
  const invalidatedByRowId = new Map<LogRowId, RevisedChapterReference[]>();
  for (const decision of input.latestByKind.values()) {
    if (
      decision.decision !== "confirmed" ||
      input.withheldIds.has(decision.rowId)
    ) {
      continue;
    }
    const row = input.rowsById.get(decision.rowId);
    const parsedKind = patternKindNameSchema.safeParse(decision.logKind);
    if (row === undefined || !parsedKind.success) continue;
    items.push(
      ...invalidatedItemsForDecision({
        decision: {
          rowId: decision.rowId,
          date: decision.date,
          patternKind: parsedKind.data,
        },
        row,
        revisedChapters: input.revisedChapters,
        rowsById: input.rowsById,
        spans: input.spans,
        invalidatedByRowId,
      }),
    );
  }
  return {
    items: items.toSorted(
      (left, right) =>
        textOrder(left.revisedChapterKey, right.revisedChapterKey) ||
        textOrder(left.patternKind, right.patternKind) ||
        logRowIdOrder(left.rowId, right.rowId),
    ),
    invalidatedByRowId,
  };
}

export function reconfirmationItemsFor(input: ReconfirmationContext): {
  readonly items: readonly ReconfirmationItem[];
  readonly invalidatedByRowId: ReadonlyMap<
    LogRowId,
    readonly RevisedChapterReference[]
  >;
} {
  const revisedChapters = collectRevisedChapters({
    recordId: input.recordId,
    parsedSection: input.parsedSection,
    leftNote: input.leftNote,
    reopenRequests: input.reopenRequests,
  });
  if (revisedChapters.length === 0) {
    return { items: [], invalidatedByRowId: new Map() };
  }
  const rowsById = new Map<LogRowId, WeeklyLogRow>(
    input.recordRows.map((row) => [row.id, row]),
  );
  const latestByKind = latestPatternDecisionByKind({
    recordId: input.recordId,
    rows: input.recordRows,
    spans: input.spans,
  });
  const confirmed = invalidatedConfirmedRowsFor({
    revisedChapters,
    rowsById,
    spans: input.spans,
    latestByKind,
    withheldIds: input.withheldIds,
  });
  const laterItems = laterChapterPatternItemsFor({
    recordId: input.recordId,
    parsedSection: input.parsedSection,
    spans: input.spans,
    withheldIds: input.withheldIds,
    withdrawnIds: input.withdrawnIds,
    revisedChapters,
    rowsById,
    latestByKind,
    invalidatedByRowId: confirmed.invalidatedByRowId,
    isStrictlyAfterRevision,
  });
  return {
    items: [...confirmed.items, ...laterItems],
    invalidatedByRowId: confirmed.invalidatedByRowId,
  };
}
