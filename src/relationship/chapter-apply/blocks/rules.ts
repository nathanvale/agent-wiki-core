import {
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../../note-surface/rules.ts";
import type {
  BlockKey,
  ObservedBlock,
  SectionRead,
} from "../../../note-surface/rules.ts";
import type { ParsedDraftBlock } from "../../draft-audit/parse/rules.ts";
import { plansHeading } from "../../fact-tables/plans/rules.ts";
import { standingFactsHeading } from "../../fact-tables/rules.ts";
import { supersededFactsHeading } from "../../fact-tables/superseded/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import {
  isChapterHeading,
  parseChapterTitle,
} from "../../section/title/rules.ts";
import { isVolumeHeading } from "../../volume/rules.ts";

export function blockHeadingOf(block: ObservedBlock): string | null {
  if (block.plain === null) return null;
  const line = normalizePlainBlock(block.plain).split("\n")[0] ?? "";
  return thirdLevelHeadingPattern.exec(line)?.[1]?.trim() ?? null;
}

export function isDraftChapterHeading(heading: string): boolean {
  const title = parseChapterTitle(heading);
  return (
    title.kind === "draft" || (title.kind === "malformed" && title.isDraft)
  );
}

export function isApprovedChapterBlock(input: {
  readonly block: ObservedBlock;
  readonly section: SectionRead;
}): {
  readonly isApproved: boolean;
  readonly chapterKey: string | null;
} {
  const { block, section } = input;
  const heading = blockHeadingOf(block);
  if (heading === null || !isChapterHeading(heading)) {
    return { isApproved: false, chapterKey: null };
  }
  const title = parseChapterTitle(heading);
  if (title.kind === "draft" || (title.kind === "malformed" && title.isDraft)) {
    return { isApproved: false, chapterKey: title.key };
  }
  const entry = section.entries.get(block.key) ?? null;
  const approved =
    entry === null || parseChapterProvenance(entry.fields, false).approved;
  return { isApproved: approved, chapterKey: title.key };
}

export function singleBlockMatchesNote(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly noteBlock: ObservedBlock;
  readonly section: SectionRead;
  readonly sealOf: (block: ObservedBlock) => string | null;
}): boolean {
  const { draftBlock, noteBlock, section, sealOf } = input;
  if (noteBlock.plain === null || noteBlock.key !== draftBlock.key) {
    return false;
  }
  if (normalizePlainBlock(noteBlock.plain) !== draftBlock.plain) return false;
  const entry = section.entries.get(noteBlock.key);
  if (entry === undefined) return false;
  if (
    draftBlock.provenanceRaw !== null &&
    entry.fields !== draftBlock.provenanceRaw
  ) {
    return false;
  }
  return sealOf(noteBlock) === entry.seal;
}

export function matchingNoteApprovedChapter(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly noteBlocks: readonly ObservedBlock[];
  readonly section: SectionRead;
  readonly claimed: ReadonlySet<BlockKey>;
  readonly draftBlockKeys: ReadonlySet<BlockKey>;
}): ObservedBlock | null {
  const draftKey = input.draftBlock.chapterTitle?.key ?? null;
  for (const block of input.noteBlocks) {
    if (input.claimed.has(block.key)) continue;
    const info = isApprovedChapterBlock({ block, section: input.section });
    if (!info.isApproved) continue;
    if (block.key === input.draftBlock.key) return block;
    if (
      draftKey !== null &&
      !input.draftBlockKeys.has(block.key) &&
      info.chapterKey === draftKey
    ) {
      return block;
    }
  }
  return null;
}

export function canKeepExistingOtherBlock(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly existing: ObservedBlock;
  readonly section: SectionRead;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly claimedKeys: ReadonlySet<BlockKey>;
}): boolean {
  if (input.claimedKeys.has(input.existing.key)) return false;
  if (
    input.existing.plain === null ||
    normalizePlainBlock(input.existing.plain) !== input.draftBlock.plain
  ) {
    return false;
  }
  const entry = input.section.entries.get(input.existing.key);
  if (entry === undefined) return input.draftBlock.provenanceRaw === null;
  if (input.sealOf(input.existing) !== entry.seal) return false;
  return (
    input.draftBlock.provenanceRaw === null ||
    input.draftBlock.provenanceRaw === entry.fields
  );
}

export function otherDraftBlockProvenanceFields(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly existing: ObservedBlock | undefined;
  readonly section: SectionRead;
}): { readonly isVolumeBlock: boolean; readonly fields: string } {
  const { draftBlock, existing, section } = input;
  const isFactTableBlock =
    draftBlock.heading === standingFactsHeading ||
    draftBlock.heading === plansHeading ||
    draftBlock.heading === supersededFactsHeading;
  const isVolumeBlock = isVolumeHeading(draftBlock.heading);
  const resolvedFields =
    draftBlock.provenanceRaw ??
    (existing === undefined
      ? undefined
      : section.entries.get(existing.key)?.fields);
  if (isVolumeBlock && resolvedFields === undefined) {
    throw new Error(
      `Volume block "${draftBlock.heading}" requires provenance fields.`,
    );
  }
  return {
    isVolumeBlock,
    fields:
      resolvedFields ?? (isFactTableBlock ? "none" : "claim evidence none"),
  };
}
