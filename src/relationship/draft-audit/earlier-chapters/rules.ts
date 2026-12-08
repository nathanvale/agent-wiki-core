import type { BlockKey } from "../../../note-surface/rules.ts";
import type { DraftAuditSection } from "../section/rules.ts";

type EarlierChapterFindingKind =
  | "earlier-chapter-changed"
  | "earlier-chapter-missing"
  | "earlier-chapter-out-of-order";

type EarlierChapterFinding = {
  readonly check: "draft-audit";
  readonly kind: EarlierChapterFindingKind;
  readonly line: number;
  readonly detail: string;
};

function earlierFinding(
  kind: EarlierChapterFindingKind,
  line: number,
  detail: string,
): EarlierChapterFinding {
  return { check: "draft-audit", kind, line, detail };
}

function earlierChapterContentFindings(
  spliced: DraftAuditSection,
  sectionHeadingLine: number,
  foldedChapterKeys: ReadonlySet<string>,
): EarlierChapterFinding[] {
  const findings: EarlierChapterFinding[] = [];
  for (const chapter of spliced.earlierApproved) {
    const matched = spliced.earlierMatchByNoteKey.get(chapter.blockKey);
    if (matched === undefined) {
      if (
        chapter.chapterKey !== null &&
        foldedChapterKeys.has(chapter.chapterKey)
      ) {
        continue;
      }
      findings.push(
        earlierFinding(
          "earlier-chapter-missing",
          sectionHeadingLine,
          `Earlier approved chapter "${chapter.blockKey}" is missing from the draft. Repair: include every earlier approved chapter unchanged.`,
        ),
      );
      continue;
    }
    if (matched.plain !== chapter.plain) {
      findings.push(
        earlierFinding(
          "earlier-chapter-changed",
          matched.headingLine,
          `Earlier approved chapter "${chapter.blockKey}" differs from the note's plain form. Repair: keep earlier approved chapters byte for byte unchanged.`,
        ),
      );
      continue;
    }
    if (
      matched.provenanceRaw !== null &&
      chapter.entry !== null &&
      matched.provenanceRaw !== chapter.entry.fields
    ) {
      findings.push(
        earlierFinding(
          "earlier-chapter-changed",
          matched.provenanceLine ?? matched.headingLine,
          `Earlier approved chapter "${chapter.blockKey}" carries a provenance line that differs from its recorded block entry. Repair: omit the provenance line on unchanged earlier chapters or match its recorded fields.`,
        ),
      );
    }
  }
  return findings;
}

function earlierChapterOrderFindings(
  spliced: DraftAuditSection,
  sectionHeadingLine: number,
): EarlierChapterFinding[] {
  const findings: EarlierChapterFinding[] = [];
  const noteOrderByKey = new Map<BlockKey, number>(
    spliced.earlierApproved.map((chapter, index) => [chapter.blockKey, index]),
  );
  let maxSeenIndex = -1;
  for (const blockKey of spliced.draftEarlierKeysInOrder) {
    const noteIndex = noteOrderByKey.get(blockKey);
    if (noteIndex === undefined) continue;
    if (noteIndex < maxSeenIndex) {
      const draftBlock = spliced.earlierMatchByNoteKey.get(blockKey);
      findings.push(
        earlierFinding(
          "earlier-chapter-out-of-order",
          draftBlock?.headingLine ?? sectionHeadingLine,
          `Earlier approved chapter "${blockKey}" appears out of order compared with the note. Repair: keep earlier approved chapters in the same order as the note.`,
        ),
      );
    } else {
      maxSeenIndex = noteIndex;
    }
  }
  return findings;
}

export function earlierChapterFindings(
  spliced: DraftAuditSection,
  sectionHeadingLine: number,
  foldedChapterKeys: ReadonlySet<string> = new Set(),
): EarlierChapterFinding[] {
  return [
    ...earlierChapterContentFindings(
      spliced,
      sectionHeadingLine,
      foldedChapterKeys,
    ),
    ...earlierChapterOrderFindings(spliced, sectionHeadingLine),
  ];
}
