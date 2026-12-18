import type { SectionRead } from "../../note-surface/rules.ts";
import {
  type RecordChapterKeys,
  recordChapterKeysForSection,
} from "../chapter-keys/rules.ts";
import { relationshipSectionWords } from "../section/body/rules.ts";
import type { EvidenceEntry } from "../section/claim-evidence/rules.ts";
import { parseChapterProvenance } from "../section/provenance/rules.ts";
import type { ChapterWindowSpan } from "../section/provenance/rules.ts";
import { chapterClaimsOf, recordedClaimEvidenceOf } from "../section/rules.ts";
import type {
  ChapterClaimItem,
  ParsedChapterBlock,
  ParsedRelationshipSection,
} from "../section/rules.ts";
import { chapterKeyOf } from "../section/title/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

type PatternFinding = {
  readonly kind: string;
  readonly detail: string;
};

function windowsDoNotOverlap(
  left: ChapterWindowSpan,
  right: ChapterWindowSpan,
): boolean {
  return (
    left.lastLocalDate < right.firstLocalDate ||
    right.lastLocalDate < left.firstLocalDate
  );
}

function hasNonOverlappingPair(windows: readonly ChapterWindowSpan[]): boolean {
  for (let leftIndex = 0; leftIndex < windows.length; leftIndex += 1) {
    const left = windows[leftIndex];
    if (left === undefined) continue;
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < windows.length;
      rightIndex += 1
    ) {
      const right = windows[rightIndex];
      if (right !== undefined && windowsDoNotOverlap(left, right)) {
        return true;
      }
    }
  }
  return false;
}

function chapterWindowsByKey(
  parsed: ParsedRelationshipSection,
  section: SectionRead,
  recordKeys: RecordChapterKeys,
): ReadonlyMap<string, ChapterWindowSpan> {
  const windows = new Map<string, ChapterWindowSpan>();
  for (const left of section.leftNote) {
    const key = chapterKeyOf(left.key);
    if (key === null) continue;
    const provenance = parseChapterProvenance(left.entry.fields, false);
    if (provenance.approved && provenance.window !== null) {
      windows.set(key, provenance.window);
    }
  }
  for (const block of parsed.blocks) {
    if (
      block.kind === "chapter" &&
      block.title.key !== null &&
      recordKeys.has(block.title.key) &&
      block.summaryLine?.ok === true
    ) {
      windows.set(block.title.key, {
        firstLocalDate: block.summaryLine.firstLocalDate,
        lastLocalDate: block.summaryLine.lastLocalDate,
      });
    }
  }
  return windows;
}

function evidenceFindingsForPatternLine(
  heading: string,
  position: number,
  entries: readonly EvidenceEntry[],
  windowsByKey: ReadonlyMap<string, ChapterWindowSpan>,
): PatternFinding[] {
  const chapterKeys = [
    ...new Set(
      entries.flatMap((entry) => (entry.kind === "chapter" ? [entry.key] : [])),
    ),
  ];
  if (chapterKeys.length < 2) {
    return [
      {
        kind: "pattern-chapter-count",
        detail: `Chapter "${heading}" pattern line ${String(position)} must cite at least two chapters; one chapter is not a pattern.`,
      },
    ];
  }
  const resolved: ChapterWindowSpan[] = [];
  for (const key of chapterKeys) {
    const window = windowsByKey.get(key);
    if (window === undefined) return [];
    resolved.push(window);
  }
  return hasNonOverlappingPair(resolved)
    ? []
    : [
        {
          kind: "pattern-overlapping-windows",
          detail: `Chapter "${heading}" pattern line ${String(position)} cites chapters whose windows overlap.`,
        },
      ];
}

function findingsForPatternClaim(
  heading: string,
  position: number,
  claim: ChapterClaimItem,
  entries: readonly EvidenceEntry[] | undefined,
  windowsByKey: ReadonlyMap<string, ChapterWindowSpan>,
): PatternFinding[] {
  const findings: PatternFinding[] = [];
  if (entries !== undefined && entries.length > 0) {
    findings.push(
      ...evidenceFindingsForPatternLine(
        heading,
        position,
        entries,
        windowsByKey,
      ),
    );
  }
  if (!claim.ownerConfirmed) {
    findings.push({
      kind: "pattern-unconfirmed",
      detail: refusalLine({
        problem: "A pattern line carries the owner's dated confirmation.",
        repair: `add "${relationshipSectionWords.ownerConfirmed} <YYYY-MM-DD>" once the owner confirms it.`,
      }),
    });
  }
  return findings;
}

function patternFindingsForChapter(
  block: ParsedChapterBlock,
  windowsByKey: ReadonlyMap<string, ChapterWindowSpan>,
): PatternFinding[] {
  const claimEvidence = recordedClaimEvidenceOf(block);
  const claims = chapterClaimsOf(block);
  return claims.flatMap((claim, index) => {
    if (claim.mark !== "Pattern") return [];
    const position = index + 1;
    return findingsForPatternClaim(
      block.heading,
      position,
      claim,
      claimEvidence?.get(position),
      windowsByKey,
    );
  });
}

export function patternFindingsForSection(
  parsed: ParsedRelationshipSection,
  section: SectionRead,
): PatternFinding[] {
  const recordKeys = recordChapterKeysForSection(parsed);
  const windowsByKey = chapterWindowsByKey(parsed, section, recordKeys);
  return parsed.blocks.flatMap((block) =>
    block.kind === "chapter"
      ? patternFindingsForChapter(block, windowsByKey)
      : [],
  );
}
