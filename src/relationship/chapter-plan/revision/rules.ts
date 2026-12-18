import {
  type ObservedBlock,
  type PlainBlock,
  type RecordId,
  type SectionRead,
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../../note-surface/rules.ts";
import type {
  OpenReopenRequest,
  ProposedReopenLine,
  ReopenReason,
  ReopenRequest,
} from "../../../shared/item-store/reopen-requests/rules.ts";
import type {
  BlockSeal,
  ChapterKey,
} from "../../../shared/item-store/rules.ts";
import {
  type LocalDay,
  addLocalDays,
  parseLocalDay,
} from "../../../shared/local-day/rules.ts";
import { resolveApprovedChapterForRevision } from "../../revisions/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import {
  formatProvenanceRevisionTail,
  formatSummaryRevisionTail,
} from "../../section/revision/rules.ts";
import { parseChapterTitle } from "../../section/title/rules.ts";
import type { ChapterPlanWindow } from "../rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export type ChapterPlanMode =
  | { readonly kind: "next-chapter" }
  | { readonly kind: "revise"; readonly chapterKey: ChapterKey };

export type ChapterPlanRevisionContext =
  | { readonly kind: "next-chapter" }
  | {
      readonly kind: "revise";
      readonly chapterKey: ChapterKey;
      readonly targetSeal: BlockSeal;
      readonly inForcePlain: PlainBlock;
      readonly originalApprovedDate: LocalDay;
      readonly revisionReason: ReopenReason;
      readonly proposedLines: readonly ProposedReopenLine[];
      readonly summaryRevisionTail: string;
      readonly provenanceRevisionTail: string;
    };

type ResolveChapterPlanRevisionOutcome =
  | {
      readonly ok: true;
      readonly revision: ChapterPlanRevisionContext;
      readonly planOverride: ChapterPlanWindow | null;
    }
  | { readonly ok: false; readonly message: string };

function findOpenRequestFor(
  reopenRequests: readonly ReopenRequest[],
  recordId: RecordId,
  chapterKey: ChapterKey,
): OpenReopenRequest | null {
  for (const request of reopenRequests) {
    if (
      request.recordId === recordId &&
      request.chapterKey === chapterKey &&
      request.state === "open"
    ) {
      return request;
    }
  }
  return null;
}

function inForceHeadingOf(plain: PlainBlock): string | null {
  const firstLine = normalizePlainBlock(plain).split("\n")[0] ?? "";
  return thirdLevelHeadingPattern.exec(firstLine)?.[1]?.trim() ?? null;
}

function missingOpenRequestMessage(
  recordId: RecordId,
  chapterKey: ChapterKey,
): string {
  return refusalLine({
    problem: `Chapter ${chapterKey} has no open reopen request for record "${recordId}".`,
    repair: `run chapter reopen --wiki <root> --record ${recordId} --reference ${chapterKey} --because-file <path> first.`,
  });
}

function unresolvedChapterMessage(
  reason: "folded" | "draft" | "hand-kept" | "unknown" | "invalid-entry",
  chapterKey: ChapterKey,
): string {
  switch (reason) {
    case "folded":
      return refusalLine({
        problem: `Chapter ${chapterKey} has been folded out of the note and cannot be revised.`,
        repair: "choose an approved chapter still in the note.",
      });
    case "draft":
      return refusalLine({
        problem: `Chapter ${chapterKey} is a draft chapter and cannot be revised with --revise.`,
        repair: "plan or audit it without --revise.",
      });
    case "hand-kept":
      return refusalLine({
        problem: `Chapter ${chapterKey} is a hand-kept chapter and has no sealed block entry to revise.`,
        repair: "edit hand-kept chapters directly.",
      });
    case "unknown":
      return refusalLine({
        problem: `Chapter ${chapterKey} was not found as an approved chapter in this record.`,
        repair: "check --revise <yyyy-mm> and run chapter plan again.",
      });
    case "invalid-entry":
      return refusalLine({
        problem: `Chapter ${chapterKey} has an invalid block entry in the item store.`,
        repair:
          "run family check --wiki <root> and inspect the item store before retrying.",
      });
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

export function resolveChapterPlanRevision(input: {
  readonly mode: ChapterPlanMode;
  readonly recordId: RecordId;
  readonly section: SectionRead;
  readonly matched: Parameters<
    typeof resolveApprovedChapterForRevision
  >[0]["matched"];
  readonly reopenRequests: readonly ReopenRequest[];
  readonly today: LocalDay;
  readonly sealOf: (block: ObservedBlock) => string | null;
}): ResolveChapterPlanRevisionOutcome {
  if (input.mode.kind === "next-chapter") {
    return {
      ok: true,
      revision: { kind: "next-chapter" },
      planOverride: null,
    };
  }
  const { chapterKey } = input.mode;
  const openRequest = findOpenRequestFor(
    input.reopenRequests,
    input.recordId,
    chapterKey,
  );
  if (openRequest === null) {
    return {
      ok: false,
      message: missingOpenRequestMessage(input.recordId, chapterKey),
    };
  }
  const resolved = resolveApprovedChapterForRevision({
    section: input.section,
    matched: input.matched,
    chapterKey,
    sealOf: input.sealOf,
  });
  if (!resolved.ok) {
    return {
      ok: false,
      message: unresolvedChapterMessage(resolved.reason, chapterKey),
    };
  }
  if (resolved.entry.seal !== openRequest.targetSeal) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Open reopen request for chapter ${chapterKey} targets seal "${openRequest.targetSeal}", which no longer matches the in-force block entry seal "${resolved.entry.seal}".`,
        repair: `run state report to inspect the chapter, or dismiss the stale reopen request with chapter reopen --wiki <root> --record ${input.recordId} --reference ${chapterKey} --dismiss and reopen it against the current version.`,
      }),
    };
  }
  const provenance = parseChapterProvenance(resolved.entry.fields, false);
  const fixedWindow = provenance.window;
  const originalApprovedDate =
    provenance.approvedDate === null
      ? null
      : parseLocalDay(provenance.approvedDate);
  if (fixedWindow === null || originalApprovedDate === null) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Chapter ${chapterKey} block entry is missing a valid provenance window or approved date.`,
        repair:
          "run family check --wiki <root> and inspect the item store before retrying.",
      }),
    };
  }
  const heading = inForceHeadingOf(resolved.entry.plainText);
  const parsedTitle = heading === null ? null : parseChapterTitle(heading);
  if (parsedTitle?.kind !== "approved") {
    return {
      ok: false,
      message: refusalLine({
        problem: `Chapter ${chapterKey} block entry has no approved chapter title in its stored text.`,
        repair:
          "run family check --wiki <root> and inspect the item store before retrying.",
      }),
    };
  }
  const resolvedLength: ChapterPlanWindow["chapterLength"] =
    parsedTitle.chapterLength === "month" ? "monthly" : "quarterly";
  const windowLabel = parsedTitle.windowLabel;
  const planOverride: ChapterPlanWindow = {
    window: fixedWindow,
    chapterKey,
    windowLabel,
    due: true,
    dueOn: addLocalDays(fixedWindow.lastLocalDate, 1),
    chapterLength: resolvedLength,
    skippedSpan: null,
  };
  return {
    ok: true,
    planOverride,
    revision: {
      kind: "revise",
      chapterKey,
      targetSeal: openRequest.targetSeal,
      inForcePlain: resolved.entry.plainText,
      originalApprovedDate,
      revisionReason: openRequest.reason,
      proposedLines: openRequest.proposedLines,
      summaryRevisionTail: formatSummaryRevisionTail({
        revisedDate: input.today,
      }),
      provenanceRevisionTail: formatProvenanceRevisionTail({
        revisedDate: input.today,
        replacesSeal: openRequest.targetSeal,
      }),
    },
  };
}
