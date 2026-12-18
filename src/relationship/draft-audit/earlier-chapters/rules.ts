import type { BlockKey } from "../../../note-surface/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";
import type { DraftAuditSection } from "../section/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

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

function earlierChapterContentFindingOf(input: {
  readonly chapter: DraftAuditSection["earlierApproved"][number];
  readonly matched: ParsedDraftBlock | undefined;
  readonly sectionHeadingLine: number;
  readonly foldedChapterKeys: ReadonlySet<string>;
  readonly revisedChapterKey: string | null;
}): EarlierChapterFinding | null {
  const { chapter, matched, sectionHeadingLine } = input;
  const isRevisedTarget =
    input.revisedChapterKey !== null &&
    chapter.chapterKey === input.revisedChapterKey;
  if (matched === undefined) {
    if (isRevisedTarget) {
      return earlierFinding(
        "earlier-chapter-missing",
        sectionHeadingLine,
        refusalLine({
          problem: `Reopened chapter "${chapter.blockKey}" is missing from the revision draft.`,
          repair: `restore "${chapter.blockKey}" with the revision from chapter plan --revise.`,
        }),
      );
    }
    const isFolded =
      chapter.chapterKey !== null &&
      input.foldedChapterKeys.has(chapter.chapterKey);
    return isFolded
      ? null
      : earlierFinding(
          "earlier-chapter-missing",
          sectionHeadingLine,
          refusalLine({
            problem: `Earlier approved chapter "${chapter.blockKey}" is missing from the draft.`,
            repair: "include every earlier approved chapter unchanged.",
          }),
        );
  }
  if (isRevisedTarget) {
    return null;
  }
  if (matched.plain !== chapter.plain) {
    return earlierFinding(
      "earlier-chapter-changed",
      matched.headingLine,
      refusalLine({
        problem: `Earlier approved chapter "${chapter.blockKey}" differs from the note's plain form.`,
        repair: "keep earlier approved chapters byte for byte unchanged.",
      }),
    );
  }
  if (
    matched.provenanceRaw !== null &&
    chapter.entry !== null &&
    matched.provenanceRaw !== chapter.entry.fields
  ) {
    return earlierFinding(
      "earlier-chapter-changed",
      matched.provenanceLine ?? matched.headingLine,
      refusalLine({
        problem: `Earlier approved chapter "${chapter.blockKey}" carries a provenance line that differs from its recorded block entry.`,
        repair:
          "omit the provenance line on unchanged earlier chapters or match its recorded fields.",
      }),
    );
  }
  return null;
}

function earlierChapterContentFindings(input: {
  readonly spliced: DraftAuditSection;
  readonly sectionHeadingLine: number;
  readonly foldedChapterKeys: ReadonlySet<string>;
  readonly revisedChapterKey: string | null;
}): EarlierChapterFinding[] {
  const findings: EarlierChapterFinding[] = [];
  for (const chapter of input.spliced.earlierApproved) {
    const finding = earlierChapterContentFindingOf({
      chapter,
      matched: input.spliced.earlierMatchByNoteKey.get(chapter.blockKey),
      sectionHeadingLine: input.sectionHeadingLine,
      foldedChapterKeys: input.foldedChapterKeys,
      revisedChapterKey: input.revisedChapterKey,
    });
    if (finding !== null) findings.push(finding);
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
          refusalLine({
            problem: `Earlier approved chapter "${blockKey}" appears out of order compared with the note.`,
            repair:
              "keep earlier approved chapters in the same order as the note.",
          }),
        ),
      );
    } else {
      maxSeenIndex = noteIndex;
    }
  }
  return findings;
}

export function earlierChapterFindings(input: {
  readonly spliced: DraftAuditSection;
  readonly sectionHeadingLine: number;
  readonly foldedChapterKeys?: ReadonlySet<string>;
  readonly revisedChapterKey?: string | null;
}): EarlierChapterFinding[] {
  return [
    ...earlierChapterContentFindings({
      spliced: input.spliced,
      sectionHeadingLine: input.sectionHeadingLine,
      foldedChapterKeys: input.foldedChapterKeys ?? new Set(),
      revisedChapterKey: input.revisedChapterKey ?? null,
    }),
    ...earlierChapterOrderFindings(input.spliced, input.sectionHeadingLine),
  ];
}
