import type { SectionRead } from "../../../note-surface/rules.ts";
import { parseLocalDay } from "../../../shared/local-day/rules.ts";
import { sectionContentLines } from "../../../shared/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import {
  chapterClaimsOf,
  parseBlockLines,
  parseRelationshipSection,
} from "../../section/rules.ts";
import { volumeStemsForSection } from "../../volume/plan/rules.ts";
import type { WeeklyLogRow } from "../../weekly-log/rules.ts";
import { missingFactRetentionForTexts } from "../fact-retention/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";
import type { DraftAuditSection } from "../section/rules.ts";
import {
  type DraftVolumeInfo,
  type FoldAuditFinding,
  type FoldAuditFindingKind,
  missingFoldedKeyFindings,
  existingNoteVolumesByKey,
  foldFinding,
  indexDraftVolumeByChapterKey,
  resolveDraftVolumes,
  volumeHealthFindings,
  volumeProvenanceFindings,
  volumeTitleAndSummaryFindings,
} from "./volume/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export type { FoldAuditFindingKind };

export function draftFoldedChapterKeys(
  draftBlocks: readonly ParsedDraftBlock[],
  section: SectionRead,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const volume of resolveDraftVolumes(draftBlocks, section)) {
    for (const key of volume.foldedChapters ?? []) {
      keys.add(key);
    }
  }
  return keys;
}

function checkRemovedFoldedChapter(input: {
  readonly chapterKey: string;
  readonly isApproved: boolean;
  readonly plain: string;
  readonly targetVolume: DraftVolumeInfo;
  readonly currentVolume: string;
  readonly foldDueSet: ReadonlySet<string>;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly recordLogRows: readonly WeeklyLogRow[];
  readonly ordinaryWords: readonly string[];
}): readonly FoldAuditFinding[] {
  const { chapterKey, isApproved, targetVolume, currentVolume, foldDueSet } =
    input;
  const line = targetVolume.block.headingLine;
  if (!isApproved) {
    return [
      foldFinding(
        "fold-not-approved",
        line,
        refusalLine({
          problem: `Chapter "${chapterKey}" is hand-kept or unapproved and cannot be folded.`,
          repair: `keep "${chapterKey}" in the note and remove it from foldedChapters.`,
        }),
      ),
    ];
  }
  if (chapterKey.slice(0, 4) >= currentVolume) {
    return [
      foldFinding(
        "fold-too-recent",
        line,
        refusalLine({
          problem: `Chapter "${chapterKey}" belongs to the current calendar volume "${currentVolume}" and cannot be folded yet.`,
          repair: `keep "${chapterKey}" in full until 1 January.`,
        }),
      ),
    ];
  }
  if (!foldDueSet.has(chapterKey)) {
    return [
      foldFinding(
        "fold-not-due",
        line,
        refusalLine({
          problem: `Chapter "${chapterKey}" is not due to fold.`,
          repair:
            "fold only approved chapters listed in chapter plan's foldDue.",
        }),
      ),
    ];
  }
  const parsedBlock = parseBlockLines(
    sectionContentLines(input.plain),
    null,
    false,
  );
  const claimTexts =
    parsedBlock?.kind === "chapter"
      ? chapterClaimsOf(parsedBlock).map((claim) => claim.text)
      : [];
  const missing = missingFactRetentionForTexts({
    texts: claimTexts,
    draftBlocks: input.draftBlocks,
    recordLogRows: input.recordLogRows,
    ordinaryWords: input.ordinaryWords,
  });
  return missing.map((mention) =>
    foldFinding(
      "fold-loses-fact",
      line,
      refusalLine({
        problem: `Folding chapter "${chapterKey}" would lose ${mention.kind} "${mention.displayText}" with no backing row in a fact table or the weekly log.`,
        repair: `record the fact in Standing facts, Plans, Superseded facts, or the weekly log before folding "${chapterKey}".`,
      }),
    ),
  );
}

function unlistedFoldKeyFindings(input: {
  readonly volumeByChapterKey: ReadonlyMap<string, DraftVolumeInfo>;
  readonly checkedKeys: ReadonlySet<string>;
  readonly alreadyFoldedKeys: ReadonlySet<string>;
  readonly keptInNoteChapterKeys: ReadonlySet<string>;
  readonly currentVolume: string;
  readonly foldDueSet: ReadonlySet<string>;
}): readonly FoldAuditFinding[] {
  const findings: FoldAuditFinding[] = [];
  for (const [chapterKey, volume] of input.volumeByChapterKey.entries()) {
    if (input.keptInNoteChapterKeys.has(chapterKey)) {
      findings.push(
        foldFinding(
          "fold-not-due",
          volume.block.headingLine,
          refusalLine({
            problem: `Chapter "${chapterKey}" is still present in the note and cannot also be listed in foldedChapters.`,
            repair: `remove the chapter from the note when folding it into the volume, or remove "${chapterKey}" from foldedChapters.`,
          }),
        ),
      );
      continue;
    }
    if (
      input.checkedKeys.has(chapterKey) ||
      input.alreadyFoldedKeys.has(chapterKey)
    ) {
      continue;
    }
    if (chapterKey.slice(0, 4) >= input.currentVolume) {
      findings.push(
        foldFinding(
          "fold-too-recent",
          volume.block.headingLine,
          refusalLine({
            problem: `Chapter "${chapterKey}" belongs to the current calendar volume "${input.currentVolume}" and cannot be folded yet.`,
            repair: `remove "${chapterKey}" from foldedChapters.`,
          }),
        ),
      );
    } else if (!input.foldDueSet.has(chapterKey)) {
      findings.push(
        foldFinding(
          "fold-not-due",
          volume.block.headingLine,
          refusalLine({
            problem: `Chapter "${chapterKey}" is not due to fold.`,
            repair:
              "list only approved chapters from foldDue in foldedChapters.",
          }),
        ),
      );
    }
  }
  return findings;
}

export function foldAuditFindings(input: {
  readonly spliced: DraftAuditSection;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly sectionHeadingLine: number;
  readonly today: string;
  readonly foldDue: readonly string[];
  readonly recordLogRows: readonly WeeklyLogRow[];
  readonly ordinaryWords: readonly string[];
  readonly healthWords?: readonly string[];
}): readonly FoldAuditFinding[] {
  const draftVolumes = resolveDraftVolumes(input.draftBlocks, input.section);
  const parsedSection = parseRelationshipSection(
    input.section,
    input.sectionHeading,
  );
  const existingVolumes = existingNoteVolumesByKey(parsedSection);
  const todayLocalDay = parseLocalDay(input.today);
  const volumeStems =
    todayLocalDay === null
      ? []
      : volumeStemsForSection({
          parsed: parsedSection,
          foldDue: input.foldDue,
          today: todayLocalDay,
        });
  const volumeByChapterKey = indexDraftVolumeByChapterKey(draftVolumes);
  const currentVolume = input.today.slice(0, 4);
  const foldDueSet = new Set(input.foldDue);
  const alreadyFoldedKeys = new Set<string>(
    [...existingVolumes.values()].flat(),
  );
  const checkedKeys = new Set<string>();
  const keptInNoteChapterKeys = new Set<string>();
  const removedFindings: FoldAuditFinding[] = [];

  for (const chapter of input.spliced.earlierApproved) {
    if (chapter.chapterKey === null) {
      continue;
    }
    if (input.spliced.earlierMatchByNoteKey.has(chapter.blockKey)) {
      keptInNoteChapterKeys.add(chapter.chapterKey);
      continue;
    }
    const targetVolume = volumeByChapterKey.get(chapter.chapterKey);
    if (targetVolume === undefined) continue;
    checkedKeys.add(chapter.chapterKey);
    const provenance =
      chapter.entry === null
        ? null
        : parseChapterProvenance(chapter.entry.fields, false);
    const isApproved =
      provenance !== null &&
      provenance.approved &&
      provenance.faults.length === 0;
    removedFindings.push(
      ...checkRemovedFoldedChapter({
        chapterKey: chapter.chapterKey,
        isApproved,
        plain: chapter.plain,
        targetVolume,
        currentVolume,
        foldDueSet,
        draftBlocks: input.draftBlocks,
        recordLogRows: input.recordLogRows,
        ordinaryWords: input.ordinaryWords,
      }),
    );
  }

  return [
    ...volumeProvenanceFindings(draftVolumes),
    ...volumeHealthFindings({
      draftVolumes,
      section: input.section,
      healthWords: input.healthWords,
    }),
    ...volumeTitleAndSummaryFindings({
      draftVolumes,
      existingVolumes,
      volumeStems,
    }),
    ...missingFoldedKeyFindings({
      draftVolumes,
      existingVolumes,
      sectionHeadingLine: input.sectionHeadingLine,
    }),
    ...removedFindings,
    ...unlistedFoldKeyFindings({
      volumeByChapterKey,
      checkedKeys,
      alreadyFoldedKeys,
      keptInNoteChapterKeys,
      currentVolume,
      foldDueSet,
    }),
  ];
}
