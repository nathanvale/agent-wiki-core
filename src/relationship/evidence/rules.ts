import type { RecordId } from "../../note-surface/rules.ts";
import type { EvidenceEntry } from "../section/claim-evidence/rules.ts";
import { chapterClaimsOf, recordedClaimEvidenceOf } from "../section/rules.ts";
import type { ChapterClaimItem, ParsedChapterBlock } from "../section/rules.ts";
import type { WeeklyLogRowRecords } from "../weekly-log/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

type EvidenceFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly claimPosition?: number;
  readonly isProvenance?: true;
};

type EntryFindingInput = {
  readonly heading: string;
  readonly position: number;
  readonly claim: ChapterClaimItem;
  readonly chapterKey: string | null;
  readonly recordId: RecordId;
  readonly entry: EvidenceEntry;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
};

function logEntryFinding(input: {
  readonly heading: string;
  readonly position: number;
  readonly recordId: RecordId;
  readonly entry: Extract<EvidenceEntry, { readonly kind: "log" }>;
  readonly logRowRecords: WeeklyLogRowRecords;
}): EvidenceFinding | null {
  const { heading, position, recordId, entry, logRowRecords } = input;
  if (logRowRecords.kind === "unavailable") return null;
  const rowRecord = logRowRecords.records.get(entry.id);
  if (rowRecord === undefined) {
    return {
      kind: "evidence-log-missing",
      detail: `Chapter "${heading}" claim ${String(position)} cites "${entry.raw}", which does not match any weekly log row.`,
    };
  }
  if (rowRecord !== recordId) {
    return {
      kind: "evidence-log-other-record",
      detail: `Chapter "${heading}" claim ${String(position)} cites "${entry.raw}", which belongs to record "${rowRecord}", not "${recordId}".`,
    };
  }
  return null;
}

function chapterEntryFinding(input: {
  readonly heading: string;
  readonly position: number;
  readonly claim: ChapterClaimItem;
  readonly chapterKey: string | null;
  readonly entry: Extract<EvidenceEntry, { readonly kind: "chapter" }>;
}): EvidenceFinding | null {
  const { heading, position, claim, chapterKey, entry } = input;
  if (chapterKey === null) return null;
  const allowed =
    claim.mark === "Pattern" ? entry.key <= chapterKey : entry.key < chapterKey;
  if (allowed) return null;
  if (claim.mark !== "Pattern" && entry.key === chapterKey) {
    return {
      kind: "evidence-chapter-order",
      detail: refusalLine({
        problem: `Chapter "${heading}" claim ${String(position)} cites "${entry.raw}", but chapters sharing key "${chapterKey}" cannot be told apart by a chapter reference.`,
        repair: "cite that chapter's source locators instead.",
      }),
    };
  }
  return {
    kind: "evidence-chapter-order",
    detail: `Chapter "${heading}" claim ${String(position)} cites "${entry.raw}", which is not an earlier chapter.`,
  };
}

function entryFinding(input: EntryFindingInput): EvidenceFinding | null {
  const {
    heading,
    position,
    claim,
    chapterKey,
    recordId,
    entry,
    declaredSources,
    logRowRecords,
  } = input;
  switch (entry.kind) {
    case "locator":
      if (declaredSources !== undefined && !declaredSources.has(entry.source)) {
        return {
          kind: "evidence-undeclared-source",
          detail: refusalLine({
            problem: `Chapter "${heading}" claim ${String(position)} cites undeclared source "${entry.source}" in "${entry.raw}".`,
            repair: `declare "${entry.source}" in ingestion.sources (keeping retired source names declared if an unsealed chapter cites them) or cite a declared source.`,
          }),
        };
      }
      return null;
    case "link":
      return null;
    case "link-malformed":
      return {
        kind: "evidence-link-malformed",
        detail: refusalLine({
          problem: `Chapter "${heading}" claim ${String(position)} carries malformed link reference "${entry.raw}".`,
          repair:
            'cite a valid link reference ("link x" followed by 24 lowercase hex digits) or remove it.',
        }),
      };
    case "contact":
      return {
        kind: "evidence-unknown-entry",
        detail: `Chapter "${heading}" claim ${String(position)} cites "${entry.raw}", which is allowed only on Coming up birthday rows.`,
      };
    case "unknown":
      return {
        kind: "evidence-unknown-entry",
        detail: `Chapter "${heading}" claim ${String(position)} carries unknown evidence entry "${entry.raw}".`,
      };
    case "log":
      return logEntryFinding({
        heading,
        position,
        recordId,
        entry,
        logRowRecords,
      });
    case "chapter":
      return chapterEntryFinding({
        heading,
        position,
        claim,
        chapterKey,
        entry,
      });
    default: {
      const unhandled: never = entry;
      return unhandled;
    }
  }
}

type ClaimFindingsInput = {
  readonly heading: string;
  readonly position: number;
  readonly claim: ChapterClaimItem;
  readonly chapterKey: string | null;
  readonly recordId: RecordId;
  readonly entries: readonly EvidenceEntry[] | undefined;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
};

function findingsForClaim(input: ClaimFindingsInput): EvidenceFinding[] {
  const {
    heading,
    position,
    claim,
    chapterKey,
    recordId,
    entries,
    declaredSources,
    logRowRecords,
  } = input;
  if (entries === undefined) {
    return [
      {
        kind: "evidence-claim-unnamed",
        detail: `Chapter "${heading}" claim ${String(position)} is not named in its claim evidence map.`,
        claimPosition: position,
      },
    ];
  }
  if (entries.length === 0) {
    return [
      {
        kind: "evidence-missing",
        detail: `Chapter "${heading}" claim ${String(position)} has an empty evidence list; cite at least one source locator or chapter reference.`,
        claimPosition: position,
      },
    ];
  }
  return entries.flatMap((entry) => {
    const finding = entryFinding({
      heading,
      position,
      claim,
      chapterKey,
      recordId,
      entry,
      ...(declaredSources === undefined ? {} : { declaredSources }),
      logRowRecords,
    });
    return finding === null ? [] : [{ ...finding, claimPosition: position }];
  });
}

type EvidenceFindingsForChapterInput = {
  readonly block: ParsedChapterBlock;
  readonly recordId: RecordId;
  readonly declaredSources?: ReadonlySet<string>;
  readonly logRowRecords: WeeklyLogRowRecords;
};

export function evidenceFindingsForChapter(
  input: EvidenceFindingsForChapterInput,
): EvidenceFinding[] {
  const { block, recordId, declaredSources, logRowRecords } = input;
  const claimEvidence = recordedClaimEvidenceOf(block);
  if (claimEvidence === null) return [];

  const claims = chapterClaimsOf(block);
  const chapterKey = block.title.key;

  const claimFindings = claims.flatMap((claim, index) =>
    findingsForClaim({
      heading: block.heading,
      position: index + 1,
      claim,
      chapterKey,
      recordId,
      entries: claimEvidence.get(index + 1),
      ...(declaredSources === undefined ? {} : { declaredSources }),
      logRowRecords,
    }),
  );
  const extraMapFindings = [...claimEvidence.keys()]
    .filter((position) => position > claims.length)
    .map((position) => ({
      kind: "evidence-map-entry",
      detail: `Chapter "${block.heading}" claim evidence entry ${String(position)} names no claim line.`,
      isProvenance: true as const,
    }));

  return [...claimFindings, ...extraMapFindings];
}
