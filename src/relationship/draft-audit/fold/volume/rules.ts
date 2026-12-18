import type { SectionRead } from "../../../../note-surface/rules.ts";
import { wordsPattern } from "../../../rules.ts";
import type { ClaimEvidenceMap } from "../../../section/claim-evidence/rules.ts";
import type { ParsedRelationshipSection } from "../../../section/rules.ts";
import type { VolumeStem } from "../../../volume/plan/rules.ts";
import {
  type NonEmptyFoldedChapters,
  type VolumeKey,
  isVolumeHeading,
  parseVolumeBlockEntry,
  parseVolumeTitle,
} from "../../../volume/rules.ts";
import type { ParsedDraftBlock } from "../../parse/rules.ts";
import { refusalLine } from "../../../../shared/refusal-line.ts";

export type FoldAuditFindingKind =
  | "fold-not-due"
  | "fold-not-approved"
  | "fold-too-recent"
  | "fold-loses-fact"
  | "fold-key-dropped"
  | "fold-title-differs"
  | "inferred-health"
  | "provenance-missing"
  | "provenance-malformed";

export type FoldAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: FoldAuditFindingKind;
  readonly line: number;
  readonly detail: string;
};

type DraftVolumeProvenanceProblem =
  | { readonly kind: "provenance-missing" }
  | { readonly kind: "provenance-malformed"; readonly detail: string };

export type DraftVolumeInfo = {
  readonly block: ParsedDraftBlock;
  readonly volumeKey: VolumeKey | null;
  readonly chapterCount: number | null;
  readonly foldedChapters: NonEmptyFoldedChapters | null;
  readonly claimEvidence: ClaimEvidenceMap | null;
  readonly provenanceProblem: DraftVolumeProvenanceProblem | null;
};

export function foldFinding(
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
  readonly claimEvidence: ClaimEvidenceMap | null;
  readonly provenanceProblem: DraftVolumeProvenanceProblem | null;
} {
  if (rawProvenance === null) {
    return {
      foldedChapters: null,
      claimEvidence: null,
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
      claimEvidence: outcome.entry.claimEvidence,
      provenanceProblem: null,
    };
  }
  return {
    foldedChapters: null,
    claimEvidence: null,
    provenanceProblem: {
      kind: "provenance-malformed",
      detail:
        outcome.faults[0]?.detail ?? "Volume provenance line is malformed.",
    },
  };
}

export function resolveDraftVolumes(
  draftBlocks: readonly ParsedDraftBlock[],
  section: SectionRead,
): readonly DraftVolumeInfo[] {
  const volumes: DraftVolumeInfo[] = [];
  for (const block of draftBlocks) {
    if (!isVolumeHeading(block.heading)) continue;
    const title = parseVolumeTitle(block.heading);
    const rawProvenance =
      block.provenanceRaw ?? section.entries.get(block.key)?.fields ?? null;
    const { foldedChapters, claimEvidence, provenanceProblem } =
      resolveDraftVolumeEntry(rawProvenance, title.volumeKey);
    volumes.push({
      block,
      volumeKey: title.volumeKey,
      chapterCount: title.kind === "valid" ? title.chapterCount : null,
      foldedChapters,
      claimEvidence,
      provenanceProblem,
    });
  }
  return volumes;
}

export function existingNoteVolumesByKey(
  parsed: ParsedRelationshipSection,
): ReadonlyMap<VolumeKey, NonEmptyFoldedChapters> {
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

function sameFoldedChapters(
  existing: NonEmptyFoldedChapters | undefined,
  draft: NonEmptyFoldedChapters | null,
): boolean {
  if (existing === undefined || draft === null) return false;
  if (existing.length !== draft.length) return false;
  return existing.every((key, index) => draft[index] === key);
}

export function volumeProvenanceFindings(
  draftVolumes: readonly DraftVolumeInfo[],
): readonly FoldAuditFinding[] {
  const findings: FoldAuditFinding[] = [];
  for (const volume of draftVolumes) {
    if (volume.provenanceProblem !== null) {
      if (volume.provenanceProblem.kind === "provenance-missing") {
        findings.push(
          foldFinding(
            "provenance-missing",
            volume.block.headingLine,
            refusalLine({
              problem: `Volume "${volume.block.heading}" is missing its provenance: line.`,
              repair:
                'end the volume with "provenance: foldedChapters <keys>; claim evidence ...".',
            }),
          ),
        );
      } else {
        findings.push(
          foldFinding(
            "provenance-malformed",
            volume.block.provenanceLine ?? volume.block.headingLine,
            refusalLine({
              problem: `Volume "${volume.block.heading}" provenance line is malformed: ${volume.provenanceProblem.detail}`,
              repair:
                'spell the provenance line as "foldedChapters <keys>; claim evidence ...".',
            }),
          ),
        );
      }
    } else if (
      volume.block.claims.length > 0 &&
      volume.claimEvidence !== null &&
      volume.claimEvidence.size === 0
    ) {
      findings.push(
        foldFinding(
          "provenance-malformed",
          volume.block.provenanceLine ?? volume.block.headingLine,
          refusalLine({
            problem: `Volume "${volume.block.heading}" lists ${String(volume.block.claims.length)} claim${volume.block.claims.length === 1 ? "" : "s"}, so provenance field "claim evidence" cannot be "none".`,
            repair:
              'cite each claim\'s backing chapter key, weekly-log row, or source locator in "claim evidence".',
          }),
        ),
      );
    }
  }
  return findings;
}

export function volumeHealthFindings(input: {
  readonly draftVolumes: readonly DraftVolumeInfo[];
  readonly section: SectionRead;
  readonly healthWords: readonly string[] | undefined;
}): readonly FoldAuditFinding[] {
  if (input.healthWords === undefined) return [];
  const pattern = wordsPattern(input.healthWords);
  if (pattern === null) return [];
  const existingPlainByKey = new Map(
    input.section.note.blocks.map((block) => [block.key, block.plain]),
  );
  const findings: FoldAuditFinding[] = [];
  for (const volume of input.draftVolumes) {
    if (existingPlainByKey.get(volume.block.key) === volume.block.plain) {
      continue;
    }
    for (const claim of volume.block.claims) {
      if (claim.mark !== "Inferred" || !pattern.test(claim.text)) continue;
      findings.push(
        foldFinding(
          "inferred-health",
          claim.line,
          refusalLine({
            problem: `Volume "${volume.block.heading}" has an Inferred claim holding a health word.`,
            repair:
              "remove the inferred health claim, or record a confirmed health fact as an Owner's word claim or standing fact.",
          }),
        ),
      );
    }
  }
  return findings;
}

function volumeTitleCountFinding(
  volume: DraftVolumeInfo,
): FoldAuditFinding | null {
  if (
    volume.chapterCount === null ||
    volume.foldedChapters === null ||
    volume.chapterCount === volume.foldedChapters.length
  ) {
    return null;
  }
  return foldFinding(
    "fold-title-differs",
    volume.block.headingLine,
    refusalLine({
      problem: `Volume "${volume.block.heading}" states ${String(volume.chapterCount)} chapter${volume.chapterCount === 1 ? "" : "s"}, but foldedChapters lists ${String(volume.foldedChapters.length)}.`,
      repair: "match the volume title count to foldedChapters.",
    }),
  );
}

function volumeSummaryStemFinding(
  volume: DraftVolumeInfo,
  existingVolumes: ReadonlyMap<VolumeKey, NonEmptyFoldedChapters>,
  stemByVolumeKey: ReadonlyMap<VolumeKey, VolumeStem>,
): FoldAuditFinding | null {
  if (volume.volumeKey === null || volume.block.summaryLineRaw === null) {
    return null;
  }
  if (
    sameFoldedChapters(
      existingVolumes.get(volume.volumeKey),
      volume.foldedChapters,
    )
  ) {
    return null;
  }
  const expectedStem = stemByVolumeKey.get(volume.volumeKey);
  if (
    expectedStem === undefined ||
    volume.block.summaryLineRaw === expectedStem.summaryStem
  ) {
    return null;
  }
  return foldFinding(
    "fold-title-differs",
    volume.block.summaryLineNumber ?? volume.block.headingLine,
    refusalLine({
      problem: `Volume "${volume.block.heading}" summary line ("${volume.block.summaryLineRaw}") does not match the required summary stem ("${expectedStem.summaryStem}").`,
      repair: `copy summaryStem from chapter plan for volume "${volume.volumeKey}".`,
    }),
  );
}

export function volumeTitleAndSummaryFindings(input: {
  readonly draftVolumes: readonly DraftVolumeInfo[];
  readonly existingVolumes: ReadonlyMap<VolumeKey, NonEmptyFoldedChapters>;
  readonly volumeStems: readonly VolumeStem[];
}): readonly FoldAuditFinding[] {
  const stemByVolumeKey = new Map(
    input.volumeStems.map((stem) => [stem.volumeKey, stem]),
  );
  const findings: FoldAuditFinding[] = [];
  for (const volume of input.draftVolumes) {
    const countFinding = volumeTitleCountFinding(volume);
    if (countFinding !== null) findings.push(countFinding);
    const summaryFinding = volumeSummaryStemFinding(
      volume,
      input.existingVolumes,
      stemByVolumeKey,
    );
    if (summaryFinding !== null) findings.push(summaryFinding);
  }
  return findings;
}

export function missingFoldedKeyFindings(input: {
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
            refusalLine({
              problem: `Previously folded chapter "${key}" was dropped from volume "${volumeKey}".`,
              repair: `keep every previously folded chapter key in volume "${volumeKey}" foldedChapters.`,
            }),
          ),
        );
      }
    }
  }
  return findings;
}

export function indexDraftVolumeByChapterKey(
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
