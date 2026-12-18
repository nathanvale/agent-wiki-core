import {
  type BlockEntry,
  type BlockKey,
  type ObservedBlock,
  type SectionRead,
  blockKeyFromHeading,
} from "../../../note-surface/rules.ts";
import { comingUpHeading } from "../../shape/coming-up/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

type ViewDraftedFinding = {
  readonly check: "draft-audit";
  readonly kind: "view-drafted";
  readonly line: number;
  readonly detail: string;
};

type SplicedBlockKind = "generated" | "approved";

export type SplicedDraftBlock = {
  readonly kind: SplicedBlockKind;
  readonly block: ObservedBlock;
};

export function isGeneratedBlockHeading(
  heading: string,
  briefHeading: string,
): boolean {
  return heading === briefHeading || heading === comingUpHeading;
}

export function draftGeneratedBlockFindings(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly briefHeading: string;
}): readonly ViewDraftedFinding[] {
  const findings: ViewDraftedFinding[] = [];
  for (const block of input.draftBlocks) {
    if (!isGeneratedBlockHeading(block.heading, input.briefHeading)) continue;
    findings.push({
      check: "draft-audit",
      kind: "view-drafted",
      line: block.headingLine,
      detail: refusalLine({
        problem: `Generated block "${block.heading}" cannot be drafted.`,
        repair:
          "remove the generated block from the draft; brief refresh maintains it.",
      }),
    });
  }
  return findings;
}

export function extractNoteGeneratedBlocks(
  section: SectionRead,
  briefHeading: string,
): readonly {
  readonly block: ObservedBlock;
  readonly entry: BlockEntry | null;
}[] {
  const briefKey = blockKeyFromHeading(briefHeading);
  const comingUpKey = blockKeyFromHeading(comingUpHeading);
  const orderedKeys: readonly BlockKey[] = [briefKey, comingUpKey];
  const result: {
    readonly block: ObservedBlock;
    readonly entry: BlockEntry | null;
  }[] = [];
  for (const key of orderedKeys) {
    const block = section.note.blocks.find(
      (candidate) => candidate.key === key,
    );
    if (block === undefined) continue;
    result.push({ block, entry: section.entries.get(key) ?? null });
  }
  return result;
}

export function approvedSectionFromSpliced(
  splicedBlocks: readonly SplicedDraftBlock[],
  splicedSection: SectionRead,
): SectionRead {
  const approvedBlocks = splicedBlocks
    .filter((entry) => entry.kind === "approved")
    .map((entry) => entry.block);
  const approvedKeys = new Set(approvedBlocks.map((block) => block.key));
  const approvedEntries = new Map<BlockKey, BlockEntry>();
  for (const [key, entry] of splicedSection.entries) {
    if (approvedKeys.has(key)) {
      approvedEntries.set(key, entry);
    }
  }
  return {
    ...splicedSection,
    note: {
      ...splicedSection.note,
      blocks: approvedBlocks,
    },
    entries: approvedEntries,
  };
}
