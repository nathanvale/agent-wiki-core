import type { EvidenceEntry } from "../section/claim-evidence/rules.ts";
import { chapterClaimsOf, recordedClaimEvidenceOf } from "../section/rules.ts";
import type { ChapterClaimItem, ParsedChapterBlock } from "../section/rules.ts";

type EvidenceFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly claimPosition?: number;
  readonly isProvenance?: true;
};

function entryFinding(
  heading: string,
  position: number,
  claim: ChapterClaimItem,
  chapterKey: string | null,
  entry: EvidenceEntry,
  declaredSources?: ReadonlySet<string>,
): EvidenceFinding | null {
  switch (entry.kind) {
    case "locator":
      if (declaredSources !== undefined && !declaredSources.has(entry.source)) {
        return {
          kind: "evidence-undeclared-source",
          detail: `Chapter "${heading}" claim ${String(position)} cites undeclared source "${entry.source}" in "${entry.raw}". Repair: declare "${entry.source}" in ingestion.sources (keeping retired source names declared if an unsealed chapter cites them) or cite a declared source.`,
        };
      }
      return null;
    case "unknown":
      return {
        kind: "evidence-unknown-entry",
        detail: `Chapter "${heading}" claim ${String(position)} carries unknown evidence entry "${entry.raw}".`,
      };
    case "chapter": {
      if (chapterKey === null) return null;
      const allowed =
        claim.mark === "Pattern"
          ? entry.key <= chapterKey
          : entry.key < chapterKey;
      if (allowed) return null;
      if (claim.mark !== "Pattern" && entry.key === chapterKey) {
        return {
          kind: "evidence-chapter-order",
          detail: `Chapter "${heading}" claim ${String(position)} cites "${entry.raw}", but chapters sharing key "${chapterKey}" cannot be told apart by a chapter reference. Repair: cite that chapter's source locators instead.`,
        };
      }
      return {
        kind: "evidence-chapter-order",
        detail: `Chapter "${heading}" claim ${String(position)} cites "${entry.raw}", which is not an earlier chapter.`,
      };
    }
    default: {
      const unhandled: never = entry;
      return unhandled;
    }
  }
}

function findingsForClaim(
  heading: string,
  position: number,
  claim: ChapterClaimItem,
  chapterKey: string | null,
  entries: readonly EvidenceEntry[] | undefined,
  declaredSources?: ReadonlySet<string>,
): EvidenceFinding[] {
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
    const finding = entryFinding(
      heading,
      position,
      claim,
      chapterKey,
      entry,
      declaredSources,
    );
    return finding === null ? [] : [{ ...finding, claimPosition: position }];
  });
}

export function evidenceFindingsForChapter(
  block: ParsedChapterBlock,
  declaredSources?: ReadonlySet<string>,
): EvidenceFinding[] {
  const claimEvidence = recordedClaimEvidenceOf(block);
  if (claimEvidence === null) return [];

  const claims = chapterClaimsOf(block);
  const chapterKey = block.title.key;

  const claimFindings = claims.flatMap((claim, index) =>
    findingsForClaim(
      block.heading,
      index + 1,
      claim,
      chapterKey,
      claimEvidence.get(index + 1),
      declaredSources,
    ),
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
