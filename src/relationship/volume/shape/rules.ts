import type { BlockBodyItem } from "../../section/body/rules.ts";
import type { ShapeFinding } from "../../shape/rules.ts";
import { type ParsedVolumeBlock, volumeClaimLimits } from "../rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export function volumeShapeFindings(input: {
  readonly block: ParsedVolumeBlock;
  readonly itemShapeFindings: (
    item: BlockBodyItem,
    itemIndex: number,
  ) => ShapeFinding[];
}): ShapeFinding[] {
  const { block, itemShapeFindings } = input;
  const findings: ShapeFinding[] = [];
  if (block.title.kind === "malformed") {
    findings.push({
      kind: "shape-volume-title",
      detail: `Volume heading "${block.heading}" is malformed: ${block.title.reason}.`,
    });
  }
  if (block.summaryLineRaw === null) {
    findings.push({
      kind: "shape-volume-summary",
      detail: `Volume "${block.heading}" is missing its summary line.`,
    });
  } else if (block.summaryLineHasEmphasis) {
    findings.push({
      kind: "shape-volume-summary",
      detail: `Volume "${block.heading}" summary line must be plain text without emphasis marks.`,
      isSummaryLine: true,
    });
  }
  if (block.hasSpacingFault) {
    findings.push({
      kind: "shape-blank-line",
      detail: `Volume "${block.heading}" must leave exactly one blank line between its summary line and its claims.`,
      isSummaryLine: true,
    });
  }
  if (
    block.claims.length < volumeClaimLimits.min ||
    block.claims.length > volumeClaimLimits.max
  ) {
    findings.push({
      kind: "shape-volume-claims",
      detail: `Volume "${block.heading}" holds ${String(block.claims.length)} claims; a volume must hold ${String(volumeClaimLimits.min)} to ${String(volumeClaimLimits.max)} memo-marked claims.`,
    });
  }
  if (
    block.title.kind === "valid" &&
    block.blockEntry !== null &&
    block.title.chapterCount !== block.blockEntry.foldedChapters.length
  ) {
    findings.push({
      kind: "shape-volume-title",
      detail: `Volume "${block.heading}" states ${String(block.title.chapterCount)} chapters, but foldedChapters lists ${String(block.blockEntry.foldedChapters.length)}.`,
    });
  }
  if (block.blockEntryOutcome?.kind === "invalid") {
    for (const fault of block.blockEntryOutcome.faults) {
      findings.push({
        kind: fault.kind,
        detail: fault.detail,
        isProvenance: true,
      });
    }
  }
  if (
    block.claims.length > 0 &&
    block.blockEntry !== null &&
    block.blockEntry.claimEvidence.size === 0
  ) {
    findings.push({
      kind: "shape-provenance-malformed",
      detail: refusalLine({
        problem: `Volume "${block.heading}" lists ${String(block.claims.length)} claim${block.claims.length === 1 ? "" : "s"}, so provenance field "claim evidence" cannot be "none".`,
        repair:
          'cite each claim\'s backing chapter key, weekly-log row, or source locator in "claim evidence".',
      }),
      isProvenance: true,
    });
  }
  return [
    ...findings,
    ...block.items.flatMap((item, index) => itemShapeFindings(item, index)),
  ];
}

export function volumeOrderFindings(
  volumeBlocks: readonly ParsedVolumeBlock[],
): ShapeFinding[] {
  const findings: ShapeFinding[] = [];
  let previousKey: string | null = null;
  for (const block of volumeBlocks) {
    const key = block.title.volumeKey;
    if (key === null) continue;
    if (previousKey !== null && key >= previousKey) {
      findings.push({
        kind: "shape-block-order",
        detail: refusalLine({
          problem:
            "Volumes must appear in strictly descending order newest first.",
          repair:
            "order volumes newest first with one volume per calendar volume.",
        }),
      });
    }
    previousKey = key;
  }
  return findings;
}
