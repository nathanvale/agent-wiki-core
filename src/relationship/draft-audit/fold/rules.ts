import type { SectionRead } from "../../../note-surface/rules.ts";
import { sectionContentLines } from "../../../shared/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import {
  chapterClaimsOf,
  parseBlockLines,
  parseRelationshipSection,
} from "../../section/rules.ts";
import {
  type NonEmptyFoldedChapters,
  type VolumeKey,
  isVolumeHeading,
  parseVolumeBlockEntry,
  parseVolumeTitle,
} from "../../volume/rules.ts";
import type { WeeklyLogRow } from "../../weekly-log/rules.ts";
import { missingFactRetentionForTexts } from "../fact-retention/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";
import type { DraftAuditSection } from "../section/rules.ts";

export type FoldAuditFindingKind =
  | "fold-not-due"
  | "fold-not-approved"
  | "fold-too-recent"
  | "fold-loses-fact"
  | "fold-key-dropped"
  | "fold-title-differs"
  | "provenance-missing"
  | "provenance-malformed";

type FoldAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: FoldAuditFindingKind;
  readonly line: number;
  readonly detail: string;
};

type DraftVolumeProvenanceProblem =
  | { readonly kind: "provenance-missing" }
  | { readonly kind: "provenance-malformed"; readonly detail: string };

type DraftVolumeInfo = {
  readonly block: ParsedDraftBlock;
  readonly volumeKey: VolumeKey | null;
  readonly chapterCount: number | null;
  readonly foldedChapters: NonEmptyFoldedChapters | null;
  readonly provenanceProblem: DraftVolumeProvenanceProblem | null;
};

function foldFinding(
  kind: FoldAuditFindingKind,
  line: number,
  detail: string,
): FoldAuditFinding {
  return { check: "draft-audit", kind, line, detail };
}

function resolveDraftVolumeEntry(
  rawProvenance: string | null,
  expectedVolumeKey: VolumeKey | null,
): {
  readonly foldedChapters: NonEmptyFoldedChapters | null;
  readonly provenanceProblem: DraftVolumeProvenanceProblem | null;
} {
  if (rawProvenance === null) {
    return {
      foldedChapters: null,
      provenanceProblem: { kind: "provenance-missing" },
    };
  }
  const outcome = parseVolumeBlockEntry({
    raw: rawProvenance,
    expectedVolumeKey,
  });
  if (outcome.kind === "ok") {
    return {
      foldedChapters: outcome.entry.foldedChapters,
      provenanceProblem: null,
    };
  }
  return {
    foldedChapters: null,
    provenanceProblem: {
      kind: "provenance-malformed",
      detail:
        outcome.faults[0]?.detail ?? "Volume provenance line is malformed.",
    },
  };
}

function resolveDraftVolumes(
  draftBlocks: readonly ParsedDraftBlock[],
  section: SectionRead,
): readonly DraftVolumeInfo[] {
  const volumes: DraftVolumeInfo[] = [];
  for (const block of draftBlocks) {
    if (!isVolumeHeading(block.heading)) continue;
    const title = parseVolumeTitle(block.heading);
    const rawProvenance =
      block.provenanceRaw ?? section.entries.get(block.key)?.fields ?? null;
    const { foldedChapters, provenanceProblem } = resolveDraftVolumeEntry(
      rawProvenance,
      title.volumeKey,
    );
    volumes.push({
      block,
      volumeKey: title.volumeKey,
      chapterCount: title.kind === "valid" ? title.chapterCount : null,
      foldedChapters,
      provenanceProblem,
    });
  }
  return volumes;
}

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

function existingNoteVolumesByKey(
  section: SectionRead,
  sectionHeading: string,
): ReadonlyMap<VolumeKey, NonEmptyFoldedChapters> {
  const parsed = parseRelationshipSection(section, sectionHeading);
  const byKey = new Map<VolumeKey, NonEmptyFoldedChapters>();
  for (const block of parsed.blocks) {
    if (
      block.kind !== "volume" ||
      block.title.volumeKey === null ||
      block.blockEntry === null
    ) {
      continue;
    }
    byKey.set(block.title.volumeKey, block.blockEntry.foldedChapters);
  }
  return byKey;
}

function volumeProvenanceFindings(
  draftVolumes: readonly DraftVolumeInfo[],
): readonly FoldAuditFinding[] {
  const findings: FoldAuditFinding[] = [];
  for (const volume of draftVolumes) {
    if (volume.provenanceProblem === null) continue;
    if (volume.provenanceProblem.kind === "provenance-missing") {
      findings.push(
        foldFinding(
          "provenance-missing",
          volume.block.headingLine,
          `Volume "${volume.block.heading}" is missing its provenance: line. Repair: end the volume with "provenance: foldedChapters <keys>; claim evidence ...".`,
        ),
      );
    } else {
      findings.push(
        foldFinding(
          "provenance-malformed",
          volume.block.provenanceLine ?? volume.block.headingLine,
          `Volume "${volume.block.heading}" provenance line is malformed: ${volume.provenanceProblem.detail} Repair: spell the provenance line as "foldedChapters <keys>; claim evidence ...".`,
        ),
      );
    }
  }
  return findings;
}

function volumeTitleMismatchFindings(
  draftVolumes: readonly DraftVolumeInfo[],
): readonly FoldAuditFinding[] {
  const findings: FoldAuditFinding[] = [];
  for (const volume of draftVolumes) {
    if (
      volume.chapterCount === null ||
      volume.foldedChapters === null ||
      volume.chapterCount === volume.foldedChapters.length
    ) {
      continue;
    }
    findings.push(
      foldFinding(
        "fold-title-differs",
        volume.block.headingLine,
        `Volume "${volume.block.heading}" states ${String(volume.chapterCount)} chapter${volume.chapterCount === 1 ? "" : "s"}, but foldedChapters lists ${String(volume.foldedChapters.length)}. Repair: match the volume title count to foldedChapters.`,
      ),
    );
  }
  return findings;
}

function droppedFoldedKeyFindings(input: {
  readonly draftVolumes: readonly DraftVolumeInfo[];
  readonly existingVolumes: ReadonlyMap<VolumeKey, NonEmptyFoldedChapters>;
  readonly sectionHeadingLine: number;
}): readonly FoldAuditFinding[] {
  const draftByVolumeKey = new Map<VolumeKey, DraftVolumeInfo>();
  for (const volume of input.draftVolumes) {
    if (volume.volumeKey !== null) {
      draftByVolumeKey.set(volume.volumeKey, volume);
    }
  }
  const findings: FoldAuditFinding[] = [];
  for (const [volumeKey, existingKeys] of input.existingVolumes.entries()) {
    const draftVolume = draftByVolumeKey.get(volumeKey);
    const draftKeySet = new Set(draftVolume?.foldedChapters ?? []);
    const reportLine =
      draftVolume?.block.headingLine ?? input.sectionHeadingLine;
    for (const key of existingKeys) {
      if (!draftKeySet.has(key)) {
        findings.push(
          foldFinding(
            "fold-key-dropped",
            reportLine,
            `Previously folded chapter "${key}" was dropped from volume "${volumeKey}". Repair: keep every previously folded chapter key in volume "${volumeKey}" foldedChapters.`,
          ),
        );
      }
    }
  }
  return findings;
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
        `Chapter "${chapterKey}" is hand-kept or unapproved and cannot be folded. Repair: keep "${chapterKey}" in the note and remove it from foldedChapters.`,
      ),
    ];
  }
  if (chapterKey.slice(0, 4) >= currentVolume) {
    return [
      foldFinding(
        "fold-too-recent",
        line,
        `Chapter "${chapterKey}" belongs to the current calendar volume "${currentVolume}" and cannot be folded yet. Repair: keep "${chapterKey}" in full until 1 January.`,
      ),
    ];
  }
  if (!foldDueSet.has(chapterKey)) {
    return [
      foldFinding(
        "fold-not-due",
        line,
        `Chapter "${chapterKey}" is not due to fold. Repair: fold only approved chapters listed in chapter plan's foldDue.`,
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
      `Folding chapter "${chapterKey}" would lose ${mention.kind} "${mention.displayText}" with no backing row in a fact table or the weekly log. Repair: record the fact in Standing facts, Plans, Superseded facts, or the weekly log before folding "${chapterKey}".`,
    ),
  );
}

function indexDraftVolumeByChapterKey(
  draftVolumes: readonly DraftVolumeInfo[],
): ReadonlyMap<string, DraftVolumeInfo> {
  const byKey = new Map<string, DraftVolumeInfo>();
  for (const volume of draftVolumes) {
    for (const key of volume.foldedChapters ?? []) {
      byKey.set(key, volume);
    }
  }
  return byKey;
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
          `Chapter "${chapterKey}" belongs to the current calendar volume "${input.currentVolume}" and cannot be folded yet. Repair: remove "${chapterKey}" from foldedChapters.`,
        ),
      );
    } else if (input.keptInNoteChapterKeys.has(chapterKey)) {
      findings.push(
        foldFinding(
          "fold-not-due",
          volume.block.headingLine,
          `Chapter "${chapterKey}" is still present in the note and cannot also be listed in foldedChapters. Repair: remove the chapter from the note when folding it into the volume, or remove "${chapterKey}" from foldedChapters.`,
        ),
      );
    } else if (!input.foldDueSet.has(chapterKey)) {
      findings.push(
        foldFinding(
          "fold-not-due",
          volume.block.headingLine,
          `Chapter "${chapterKey}" is not due to fold. Repair: list only approved chapters from foldDue in foldedChapters.`,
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
}): readonly FoldAuditFinding[] {
  const draftVolumes = resolveDraftVolumes(input.draftBlocks, input.section);
  const existingVolumes = existingNoteVolumesByKey(
    input.section,
    input.sectionHeading,
  );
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
    const isApproved =
      chapter.entry !== null &&
      parseChapterProvenance(chapter.entry.fields, false).approved;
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
    ...volumeTitleMismatchFindings(draftVolumes),
    ...droppedFoldedKeyFindings({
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
