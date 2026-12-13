import { normalizePlainBlock } from "../../note-surface/rules.ts";
import type {
  BlockKey,
  HeaderFieldWrite,
  ObservedBlock,
  PlainBlock,
  SectionEditEntry,
  SectionRead,
} from "../../note-surface/rules.ts";
import type { ParsedDraftBlock } from "../draft-audit/parse/rules.ts";
import { orderKeptDraftChapters } from "../draft-audit/section/rules.ts";
import { parseChapterProvenance } from "../section/provenance/rules.ts";
import { isChapterHeading, parseChapterTitle } from "../section/title/rules.ts";
import {
  blockHeadingOf,
  canKeepExistingOtherBlock,
  matchingNoteApprovedChapter,
  isApprovedChapterBlock,
  isDraftChapterHeading,
  otherDraftBlockProvenanceFields,
  singleBlockMatchesNote,
} from "./blocks/rules.ts";

export type ChapterApplySectionPlan = {
  readonly edit: readonly SectionEditEntry[];
  readonly fields: Readonly<Record<BlockKey, string>>;
  readonly headerFields: readonly HeaderFieldWrite[];
  readonly headingsWritten: readonly string[];
  readonly chapterKey: string | null;
  readonly newChapterBlockKey: BlockKey | null;
  readonly newChapterPlain: PlainBlock | null;
  readonly replaceBrokenSealKeys: readonly BlockKey[];
};

function newestDraftApprovedChapter(draftBlocks: readonly ParsedDraftBlock[]): {
  readonly chapterKey: string;
  readonly approvedDate: string | null;
} | null {
  for (const block of draftBlocks) {
    if (!block.isChapter || block.chapterTitle?.kind !== "approved") continue;
    const parsed =
      block.provenanceRaw === null
        ? null
        : parseChapterProvenance(block.provenanceRaw, false);
    return {
      chapterKey: block.chapterTitle.key,
      approvedDate: parsed?.approvedDate ?? null,
    };
  }
  return null;
}

function headersMatchDraft(
  draftBlocks: readonly ParsedDraftBlock[],
  draftSummary: string | null,
  headerFields: Readonly<Record<string, unknown>>,
  declaredHeaderKeys: ReadonlySet<string> | null,
): boolean {
  if (draftSummary !== null && headerFields["summary"] !== draftSummary) {
    return false;
  }
  const newest = newestDraftApprovedChapter(draftBlocks);
  if (newest === null) return true;
  const expectsField = (name: string) =>
    declaredHeaderKeys === null || declaredHeaderKeys.has(name);
  if (
    expectsField("last_chapter") &&
    headerFields["last_chapter"] !== newest.chapterKey
  ) {
    return false;
  }
  if (
    newest.approvedDate !== null &&
    expectsField("updated") &&
    headerFields["updated"] !== newest.approvedDate
  ) {
    return false;
  }
  return true;
}

export function isDraftLanded(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly unmarkedDraftCount: number;
  readonly draftSummary: string | null;
  readonly section: SectionRead;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly hasAnySealFinding: boolean;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): boolean {
  if (
    input.hasAnySealFinding ||
    input.unmarkedDraftCount > 0 ||
    (input.section.note.unmarkedBlocks?.length ?? 0) > 0
  ) {
    return false;
  }
  const noteBlocks = input.section.note.blocks;
  if (input.draftBlocks.length !== noteBlocks.length) return false;
  if (
    !input.draftBlocks.every((draftBlock, index) => {
      const noteBlock = noteBlocks[index];
      return (
        noteBlock !== undefined &&
        singleBlockMatchesNote({
          draftBlock,
          noteBlock,
          section: input.section,
          sealOf: input.sealOf,
        })
      );
    })
  ) {
    return false;
  }
  return headersMatchDraft(
    input.draftBlocks,
    input.draftSummary,
    input.section.note.context.headerFields,
    input.declaredHeaderKeys,
  );
}

function headerWritesForClosing(input: {
  readonly draftSummary: string | null;
  readonly chapterKey: string | null;
  readonly approvalDay: string | null;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly existingHeaderFields: Readonly<Record<string, unknown>>;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): readonly HeaderFieldWrite[] {
  const writes: HeaderFieldWrite[] = [];
  if (input.draftSummary !== null) {
    writes.push({ name: "summary", value: input.draftSummary });
  }
  const canWrite = (name: string) =>
    input.declaredHeaderKeys === null || input.declaredHeaderKeys.has(name);
  const existing = input.existingHeaderFields;
  const newest = newestDraftApprovedChapter(input.draftBlocks);
  const newestKey = newest?.chapterKey ?? null;
  const targetChapterKey =
    input.chapterKey ??
    (newestKey !== null && existing["last_chapter"] !== newestKey
      ? newestKey
      : null);
  if (targetChapterKey !== null && canWrite("last_chapter")) {
    writes.push({ name: "last_chapter", value: targetChapterKey });
  }
  const newestDay = newest?.approvedDate ?? null;
  const targetApprovalDay =
    input.approvalDay ??
    (newestDay !== null && existing["updated"] !== newestDay
      ? newestDay
      : null);
  if (targetApprovalDay !== null && canWrite("updated")) {
    writes.push({ name: "updated", value: targetApprovalDay });
  }
  return writes;
}

type EditAccumulator = {
  readonly edit: SectionEditEntry[];
  readonly fields: Record<BlockKey, string>;
  readonly headingsWritten: string[];
  readonly replaceBrokenSealKeys: BlockKey[];
  readonly claimedKeys: Set<BlockKey>;
  readonly draftBlockKeys: ReadonlySet<BlockKey>;
  readonly noteBlocksByKey: ReadonlyMap<BlockKey, ObservedBlock>;
  chapterKey: string | null;
  newChapterBlockKey: BlockKey | null;
  newChapterPlain: PlainBlock | null;
  approvalDay: string | null;
};

function recordBrokenSealReplacement(
  blockKey: BlockKey,
  section: SectionRead,
  sealOf: (block: ObservedBlock) => string | null,
  acc: EditAccumulator,
): void {
  const existing = acc.noteBlocksByKey.get(blockKey);
  if (
    existing === undefined ||
    isApprovedChapterBlock({ block: existing, section }).isApproved
  ) {
    return;
  }
  const entry = section.entries.get(existing.key);
  if (entry !== undefined && sealOf(existing) !== entry.seal) {
    acc.replaceBrokenSealKeys.push(existing.key);
  }
}

function putDraftBlock(
  draftBlock: ParsedDraftBlock,
  appearance:
    | { readonly kind: "approved"; readonly folded: true }
    | { readonly kind: "command"; readonly writtenOn: string },
  provenanceFields: string,
  section: SectionRead,
  sealOf: (block: ObservedBlock) => string | null,
  acc: EditAccumulator,
): void {
  recordBrokenSealReplacement(draftBlock.key, section, sealOf, acc);
  acc.claimedKeys.add(draftBlock.key);
  acc.edit.push({
    kind: "put",
    block: { key: draftBlock.key, plain: draftBlock.plain, appearance },
  });
  acc.fields[draftBlock.key] = provenanceFields;
  acc.headingsWritten.push(draftBlock.heading);
}

function applyDraftChapterBlock(
  draftBlock: ParsedDraftBlock,
  section: SectionRead,
  today: string,
  sealOf: (block: ObservedBlock) => string | null,
  acc: EditAccumulator,
): void {
  const matched = matchingNoteApprovedChapter({
    draftBlock,
    noteBlocks: section.note.blocks,
    section,
    claimed: acc.claimedKeys,
    draftBlockKeys: acc.draftBlockKeys,
  });
  if (matched !== null) {
    acc.claimedKeys.add(matched.key);
    acc.edit.push({ kind: "keep", block: matched });
    return;
  }
  if (
    draftBlock.provenanceRaw === null &&
    (section.note.unmarkedBlocks ?? []).some(
      (block) => normalizePlainBlock(block.plain) === draftBlock.plain,
    )
  ) {
    return;
  }
  putDraftBlock(
    draftBlock,
    { kind: "approved", folded: true },
    draftBlock.provenanceRaw ?? "",
    section,
    sealOf,
    acc,
  );
  acc.chapterKey = draftBlock.chapterTitle?.key ?? null;
  acc.newChapterBlockKey = draftBlock.key;
  acc.newChapterPlain = draftBlock.plain;
  const parsedProvenance =
    draftBlock.provenanceRaw === null
      ? null
      : parseChapterProvenance(draftBlock.provenanceRaw, false);
  acc.approvalDay = parsedProvenance?.approvedDate ?? today;
}

function applyDraftOtherBlock(
  draftBlock: ParsedDraftBlock,
  section: SectionRead,
  today: string,
  sealOf: (block: ObservedBlock) => string | null,
  acc: EditAccumulator,
): void {
  const existing = acc.noteBlocksByKey.get(draftBlock.key);
  if (
    existing !== undefined &&
    canKeepExistingOtherBlock({
      draftBlock,
      existing,
      section,
      sealOf,
      claimedKeys: acc.claimedKeys,
    })
  ) {
    acc.claimedKeys.add(existing.key);
    acc.edit.push({ kind: "keep", block: existing });
    return;
  }
  const { isVolumeBlock, fields } = otherDraftBlockProvenanceFields({
    draftBlock,
    existing,
    section,
  });
  putDraftBlock(
    draftBlock,
    isVolumeBlock
      ? { kind: "approved", folded: true }
      : { kind: "command", writtenOn: today },
    fields,
    section,
    sealOf,
    acc,
  );
}

function unreplacedDraftChapterEdits(
  noteBlocks: readonly ObservedBlock[],
  acc: EditAccumulator,
): readonly SectionEditEntry[] {
  const kept: SectionEditEntry[] = [];
  for (const block of noteBlocks) {
    if (acc.claimedKeys.has(block.key)) continue;
    const heading = blockHeadingOf(block);
    if (
      heading === null ||
      !isChapterHeading(heading) ||
      !isDraftChapterHeading(heading)
    ) {
      continue;
    }
    const title = parseChapterTitle(heading);
    if (acc.chapterKey !== null && title.key === acc.chapterKey) continue;
    acc.claimedKeys.add(block.key);
    kept.push({ kind: "keep", block });
  }
  return kept;
}

export function planChapterApplySection(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly draftSummary: string | null;
  readonly section: SectionRead;
  readonly today: string;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): ChapterApplySectionPlan {
  const acc: EditAccumulator = {
    edit: [],
    fields: {},
    headingsWritten: [],
    replaceBrokenSealKeys: [],
    claimedKeys: new Set<BlockKey>(),
    draftBlockKeys: new Set(input.draftBlocks.map((block) => block.key)),
    noteBlocksByKey: new Map<BlockKey, ObservedBlock>(
      input.section.note.blocks.map((block) => [block.key, block]),
    ),
    chapterKey: null,
    newChapterBlockKey: null,
    newChapterPlain: null,
    approvalDay: null,
  };

  for (const draftBlock of input.draftBlocks) {
    if (draftBlock.isChapter && !isDraftChapterHeading(draftBlock.heading)) {
      applyDraftChapterBlock(
        draftBlock,
        input.section,
        input.today,
        input.sealOf,
        acc,
      );
    } else {
      applyDraftOtherBlock(
        draftBlock,
        input.section,
        input.today,
        input.sealOf,
        acc,
      );
    }
  }
  const edit = orderKeptDraftChapters(
    acc.edit,
    unreplacedDraftChapterEdits(input.section.note.blocks, acc),
    (entry) => entry.block.plain,
  );

  const headerFields = headerWritesForClosing({
    draftSummary: input.draftSummary,
    chapterKey: acc.chapterKey,
    approvalDay: acc.approvalDay,
    draftBlocks: input.draftBlocks,
    existingHeaderFields: input.section.note.context.headerFields,
    declaredHeaderKeys: input.declaredHeaderKeys,
  });
  return {
    edit,
    fields: acc.fields,
    headerFields,
    headingsWritten: acc.headingsWritten,
    chapterKey: acc.chapterKey,
    newChapterBlockKey: acc.newChapterBlockKey,
    newChapterPlain: acc.newChapterPlain,
    replaceBrokenSealKeys: acc.replaceBrokenSealKeys,
  };
}
