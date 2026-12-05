import type { EvidenceEntry } from "../section/claim-evidence/rules.ts";
import { chapterClaimsOf, recordedClaimEvidenceOf } from "../section/rules.ts";
import type { ParsedChapterBlock } from "../section/rules.ts";

type ToneFinding = {
  readonly kind: string;
  readonly detail: string;
  readonly claimPosition: number;
};

function isBackedOnlyByWrittenSources(
  entries: readonly EvidenceEntry[],
  writtenSources: ReadonlySet<string>,
): boolean {
  return (
    entries.length > 0 &&
    entries.every(
      (entry) => entry.kind === "locator" && writtenSources.has(entry.source),
    )
  );
}

export function toneFindingsForChapter(
  block: ParsedChapterBlock,
  tonePattern: RegExp | null,
  unclearPattern: RegExp,
  writtenSources: ReadonlySet<string>,
): ToneFinding[] {
  if (tonePattern === null) return [];
  const claimEvidence = recordedClaimEvidenceOf(block);
  if (claimEvidence === null) return [];

  const claims = chapterClaimsOf(block);
  const findings: ToneFinding[] = [];
  for (let index = 0; index < claims.length; index += 1) {
    const claim = claims[index];
    if (claim === undefined) continue;
    const position = index + 1;
    const entries = claimEvidence.get(position);
    if (entries === undefined) continue;
    if (!isBackedOnlyByWrittenSources(entries, writtenSources)) continue;
    if (!tonePattern.test(claim.text)) continue;
    if (unclearPattern.test(claim.text)) continue;
    findings.push({
      kind: "tone-unmarked",
      detail: `Chapter "${block.heading}" claim ${String(position)} uses a tone word backed only by written sources without saying "unclear".`,
      claimPosition: position,
    });
  }
  return findings;
}
