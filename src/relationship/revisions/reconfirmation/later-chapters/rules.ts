import { z } from "zod";
import type { RecordId } from "../../../../note-surface/rules.ts";
import {
  type ChapterKey,
  parseChapterKey,
} from "../../../../shared/item-store/rules.ts";
import type { LocalDay } from "../../../../shared/local-day/rules.ts";
import { textOrder } from "../../../../shared/text/rules.ts";
import {
  type DetectorSpan,
  type latestPatternDecisionByKind,
  patternDecisionKindOf,
} from "../../../pattern/decisions/rules.ts";
import type { EvidenceEntry } from "../../../section/claim-evidence/rules.ts";
import {
  type ParsedRelationshipSection,
  chapterClaimsOf,
  recordedClaimEvidenceOf,
} from "../../../section/rules.ts";
import { chapterKeyOf } from "../../../section/title/rules.ts";
import type { LogRowId, WeeklyLogRow } from "../../../weekly-log/rules.ts";
import type { LogRowNumber } from "../../../../shared/item-store/rules.ts";

const claimPositionSchema = z.int().min(1).brand<"ClaimPosition">();
type ClaimPosition = z.infer<typeof claimPositionSchema>;

export type RevisedChapterReference = {
  readonly chapterKey: ChapterKey;
  readonly revisedDate: LocalDay;
  readonly revisedAfterLogRow: LogRowNumber | null;
};

type LaterChapterPatternReference =
  | { readonly kind: "chapter-ref"; readonly chapterKey: ChapterKey }
  | { readonly kind: "confirmed-row"; readonly rowId: LogRowId };

export type LaterChapterReconfirmationItem = {
  readonly kind: "later-chapter-pattern";
  readonly chapterKey: ChapterKey;
  readonly claimPosition: ClaimPosition;
  readonly revisedChapterKey: ChapterKey;
  readonly revisedDate: LocalDay;
  readonly reference: LaterChapterPatternReference;
};

type LaterChapterLookup = {
  readonly recordId: RecordId;
  readonly parsedSection: ParsedRelationshipSection;
  readonly spans: readonly DetectorSpan[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
  readonly revisedChapters: readonly RevisedChapterReference[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly latestByKind: ReturnType<typeof latestPatternDecisionByKind>;
  readonly invalidatedByRowId: ReadonlyMap<
    LogRowId,
    readonly RevisedChapterReference[]
  >;
  readonly isStrictlyAfterRevision: (input: {
    readonly rowId: LogRowId;
    readonly rowDate: LocalDay;
    readonly revision: RevisedChapterReference;
  }) => boolean;
};

function citedPatternKindOf(input: {
  readonly row: WeeklyLogRow;
  readonly recordId: RecordId;
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly spans: readonly DetectorSpan[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
}): string | null {
  if (input.row.kind.kind !== "core") return null;
  if (
    input.row.kind.name !== "pattern-confirmed" &&
    input.row.kind.name !== "pattern-dismissed"
  ) {
    return null;
  }
  const outcome = patternDecisionKindOf({
    recordId: input.recordId,
    refs: input.row.refs,
    rowsById: input.rowsById,
    spans: input.spans,
    withheldIds: input.withheldIds,
    withdrawnIds: input.withdrawnIds,
  });
  return outcome.kind === "decided" ? outcome.logKind : null;
}

function laterClaimSettledByDecision(input: {
  readonly entries: readonly EvidenceEntry[];
  readonly revised: RevisedChapterReference;
  readonly lookup: LaterChapterLookup;
}): boolean {
  const { lookup } = input;
  for (const entry of input.entries) {
    if (entry.kind !== "log") continue;
    const row = lookup.rowsById.get(entry.id);
    if (row === undefined) continue;
    const kind = citedPatternKindOf({
      row,
      recordId: lookup.recordId,
      rowsById: lookup.rowsById,
      spans: lookup.spans,
      withheldIds: lookup.withheldIds,
      withdrawnIds: lookup.withdrawnIds,
    });
    if (kind === null) continue;
    const latest = lookup.latestByKind.get(kind);
    if (
      latest !== undefined &&
      lookup.isStrictlyAfterRevision({
        rowId: latest.rowId,
        rowDate: latest.date,
        revision: input.revised,
      })
    ) {
      return true;
    }
  }
  return false;
}

function laterClaimReferenceFor(input: {
  readonly entries: readonly EvidenceEntry[];
  readonly revised: RevisedChapterReference;
  readonly invalidatedByRowId: ReadonlyMap<
    LogRowId,
    readonly RevisedChapterReference[]
  >;
}): LaterChapterPatternReference | null {
  for (const entry of input.entries) {
    if (entry.kind === "chapter" && entry.key === input.revised.chapterKey) {
      return { kind: "chapter-ref", chapterKey: input.revised.chapterKey };
    }
  }
  for (const entry of input.entries) {
    if (entry.kind !== "log") continue;
    const invalidated = input.invalidatedByRowId.get(entry.id);
    if (
      invalidated?.some(
        (revision) => revision.chapterKey === input.revised.chapterKey,
      ) === true
    ) {
      return { kind: "confirmed-row", rowId: entry.id };
    }
  }
  return null;
}

function laterItemsForClaim(input: {
  readonly chapterKey: ChapterKey;
  readonly claimPosition: ClaimPosition;
  readonly entries: readonly EvidenceEntry[];
  readonly lookup: LaterChapterLookup;
}): readonly LaterChapterReconfirmationItem[] {
  const items: LaterChapterReconfirmationItem[] = [];
  for (const revised of input.lookup.revisedChapters) {
    if (input.chapterKey <= revised.chapterKey) continue;
    const reference = laterClaimReferenceFor({
      entries: input.entries,
      revised,
      invalidatedByRowId: input.lookup.invalidatedByRowId,
    });
    if (reference === null) continue;
    if (
      laterClaimSettledByDecision({
        entries: input.entries,
        revised,
        lookup: input.lookup,
      })
    ) {
      continue;
    }
    items.push({
      kind: "later-chapter-pattern",
      chapterKey: input.chapterKey,
      claimPosition: input.claimPosition,
      revisedChapterKey: revised.chapterKey,
      revisedDate: revised.revisedDate,
      reference,
    });
  }
  return items;
}

function laterItemsForChapterBlock(input: {
  readonly block: Extract<
    ParsedRelationshipSection["blocks"][number],
    { readonly kind: "chapter" }
  >;
  readonly lookup: LaterChapterLookup;
}): readonly LaterChapterReconfirmationItem[] {
  const { block, lookup } = input;
  const rawKey = block.title.key ?? chapterKeyOf(block.heading);
  const chapterKey = rawKey === null ? null : parseChapterKey(rawKey);
  const claimEvidence = recordedClaimEvidenceOf(block);
  if (chapterKey === null || claimEvidence === null) return [];
  const items: LaterChapterReconfirmationItem[] = [];
  const claims = chapterClaimsOf(block);
  for (let index = 0; index < claims.length; index += 1) {
    const claim = claims[index];
    if (claim === undefined || claim.mark !== "Pattern") continue;
    const position = claimPositionSchema.safeParse(index + 1);
    const entries = position.success
      ? claimEvidence.get(position.data)
      : undefined;
    if (!position.success || entries === undefined || entries.length === 0) {
      continue;
    }
    items.push(
      ...laterItemsForClaim({
        chapterKey,
        claimPosition: position.data,
        entries,
        lookup,
      }),
    );
  }
  return items;
}

export function laterChapterPatternItemsFor(
  lookup: LaterChapterLookup,
): readonly LaterChapterReconfirmationItem[] {
  const items: LaterChapterReconfirmationItem[] = [];
  for (const block of lookup.parsedSection.blocks) {
    if (
      block.kind !== "chapter" ||
      block.isDraft ||
      block.entry === null ||
      block.provenance?.approved !== true
    ) {
      continue;
    }
    items.push(...laterItemsForChapterBlock({ block, lookup }));
  }
  return items.toSorted(
    (left, right) =>
      textOrder(left.chapterKey, right.chapterKey) ||
      left.claimPosition - right.claimPosition ||
      textOrder(left.revisedChapterKey, right.revisedChapterKey),
  );
}
