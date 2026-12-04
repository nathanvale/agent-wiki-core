import type { BlockBodyItem } from "../section/body/rules.ts";
import type { EvidenceEntry } from "../section/claim-evidence/rules.ts";
import type { ParsedChapterBlock } from "../section/rules.ts";

type EvidenceFinding = {
  readonly kind: string;
  readonly detail: string;
};

type ChapterClaimItem = Extract<
  BlockBodyItem,
  { readonly kind: "chapter-claim" }
>;

function entryFinding(
  heading: string,
  position: number,
  claim: ChapterClaimItem,
  chapterKey: string | null,
  entry: EvidenceEntry,
): EvidenceFinding | null {
  switch (entry.kind) {
    case "locator":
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
      return allowed
        ? null
        : {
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
): EvidenceFinding[] {
  if (entries === undefined) {
    return [
      {
        kind: "evidence-claim-unnamed",
        detail: `Chapter "${heading}" claim ${String(position)} is not named in its claim evidence map.`,
      },
    ];
  }
  if (entries.length === 0) {
    return [
      {
        kind: "evidence-missing",
        detail: `Chapter "${heading}" claim ${String(position)} has an empty evidence list; cite at least one source locator or chapter reference.`,
      },
    ];
  }
  return entries.flatMap((entry) => {
    const finding = entryFinding(heading, position, claim, chapterKey, entry);
    return finding === null ? [] : [finding];
  });
}

export function evidenceFindingsForChapter(
  block: ParsedChapterBlock,
): EvidenceFinding[] {
  const claimEvidence =
    block.entry === null ? null : (block.provenance?.claimEvidence ?? null);
  if (claimEvidence === null) return [];

  const claims = block.items.flatMap((item) =>
    item.kind === "chapter-claim" ? [item] : [],
  );
  const chapterKey = block.title.key;

  const claimFindings = claims.flatMap((claim, index) =>
    findingsForClaim(
      block.heading,
      index + 1,
      claim,
      chapterKey,
      claimEvidence.get(index + 1),
    ),
  );
  const extraMapFindings = [...claimEvidence.keys()]
    .filter((position) => position > claims.length)
    .map((position) => ({
      kind: "evidence-map-entry",
      detail: `Chapter "${block.heading}" claim evidence entry ${String(position)} names no claim line.`,
    }));

  return [...claimFindings, ...extraMapFindings];
}
