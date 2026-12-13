import type {
  BlockKey,
  HeaderFieldWrite,
  ObservedBlock,
  PlainBlock,
  SectionEditEntry,
  SectionRead,
} from "../../../../note-surface/rules.ts";
import type { ChapterKey } from "../../../../shared/item-store/rules.ts";
import type { LocalDay } from "../../../../shared/local-day/rules.ts";
import type { ParsedDraftBlock } from "../../../draft-audit/parse/rules.ts";
import { orderKeptDraftChapters } from "../../../draft-audit/section/rules.ts";
import { parseChapterProvenance } from "../../../section/provenance/rules.ts";
import { isChapterHeading } from "../../../section/title/rules.ts";
import {
  blockHeadingOf,
  canKeepExistingOtherBlock,
  matchingNoteApprovedChapter,
  isApprovedChapterBlock,
  isDraftChapterHeading,
  otherDraftBlockProvenanceFields,
  singleBlockMatchesNote,
} from "../../blocks/rules.ts";
import type { ChapterApplySectionPlan } from "../../rules.ts";

function newestApprovedKeyIn(
  draftBlocks: readonly ParsedDraftBlock[],
): string | null {
  let newest: string | null = null;
  for (const block of draftBlocks) {
    if (!block.isChapter || block.chapterTitle?.kind !== "approved") continue;
    if (newest === null || block.chapterTitle.key > newest) {
      newest = block.chapterTitle.key;
    }
  }
  return newest;
}

function revisionHeadersMatch(input: {
  readonly chapterKey: ChapterKey;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly draftSummary: string | null;
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): boolean {
  const { draftSummary, headerFields, declaredHeaderKeys } = input;
  if (draftSummary !== null && headerFields["summary"] !== draftSummary) {
    return false;
  }
  const targetDraft = input.draftBlocks.find(
    (block) =>
      block.isChapter &&
      block.chapterTitle?.kind === "approved" &&
      block.chapterTitle.key === input.chapterKey,
  );
  if (targetDraft === undefined || targetDraft.provenanceRaw === null) {
    return false;
  }
  const parsed = parseChapterProvenance(targetDraft.provenanceRaw, false);
  if (parsed.revision.kind !== "revised") return false;
  const expectsField = (name: string) =>
    declaredHeaderKeys === null || declaredHeaderKeys.has(name);
  const newestKey = newestApprovedKeyIn(input.draftBlocks);
  if (
    newestKey !== null &&
    expectsField("last_chapter") &&
    headerFields["last_chapter"] !== newestKey
  ) {
    return false;
  }
  return (
    !expectsField("updated") ||
    headerFields["updated"] === parsed.revision.revisedDate
  );
}

export function isRevisionDraftLanded(input: {
  readonly chapterKey: ChapterKey;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly hasUnmarkedBlocks: boolean;
  readonly draftSummary: string | null;
  readonly section: SectionRead;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly hasAnySealFinding: boolean;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): boolean {
  if (input.hasAnySealFinding || input.hasUnmarkedBlocks) {
    return false;
  }
  const draftKeys = new Set(input.draftBlocks.map((block) => block.key));
  const noteBlocks = input.section.note.blocks.filter((block) => {
    if (draftKeys.has(block.key)) return true;
    const heading = blockHeadingOf(block);
    return (
      heading === null ||
      !isChapterHeading(heading) ||
      !isDraftChapterHeading(heading)
    );
  });
  if (input.draftBlocks.length !== noteBlocks.length) return false;
  const allBlocksMatch = input.draftBlocks.every((draftBlock, index) => {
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
  });
  if (!allBlocksMatch) return false;
  return revisionHeadersMatch({
    chapterKey: input.chapterKey,
    draftBlocks: input.draftBlocks,
    draftSummary: input.draftSummary,
    headerFields: input.section.note.context.headerFields,
    declaredHeaderKeys: input.declaredHeaderKeys,
  });
}

function headerWritesForRevision(input: {
  readonly draftSummary: string | null;
  readonly revisionDay: LocalDay;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly existingHeaderFields: Readonly<Record<string, unknown>>;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): readonly HeaderFieldWrite[] {
  const canWrite = (name: string) =>
    input.declaredHeaderKeys === null || input.declaredHeaderKeys.has(name);
  const newestKey = newestApprovedKeyIn(input.draftBlocks);
  return [
    ...(input.draftSummary === null
      ? []
      : [{ name: "summary", value: input.draftSummary }]),
    ...(newestKey !== null &&
    input.existingHeaderFields["last_chapter"] !== newestKey &&
    canWrite("last_chapter")
      ? [{ name: "last_chapter", value: newestKey }]
      : []),
    ...(input.existingHeaderFields["updated"] !== input.revisionDay &&
    canWrite("updated")
      ? [{ name: "updated", value: input.revisionDay }]
      : []),
  ];
}

type RevisionEditState = {
  readonly edit: SectionEditEntry[];
  readonly fields: Record<BlockKey, string>;
  readonly headingsWritten: string[];
  readonly replaceBrokenSealKeys: BlockKey[];
  readonly claimedKeys: Set<BlockKey>;
  readonly draftBlockKeys: ReadonlySet<BlockKey>;
  readonly noteBlocksByKey: ReadonlyMap<BlockKey, ObservedBlock>;
  revisedBlockKey: BlockKey | null;
  revisedPlain: PlainBlock | null;
};

function applyRevisionChapterBlock(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly chapterKey: ChapterKey;
  readonly targetBlockKey: BlockKey;
  readonly section: SectionRead;
  readonly state: RevisionEditState;
}): void {
  const { draftBlock, chapterKey, targetBlockKey, section, state } = input;
  if (
    draftBlock.chapterTitle?.kind === "approved" &&
    draftBlock.chapterTitle.key === chapterKey &&
    draftBlock.key === targetBlockKey
  ) {
    state.claimedKeys.add(draftBlock.key);
    state.edit.push({
      kind: "put",
      block: {
        key: draftBlock.key,
        plain: draftBlock.plain,
        appearance: { kind: "approved", folded: true },
      },
    });
    state.fields[draftBlock.key] = draftBlock.provenanceRaw ?? "";
    state.headingsWritten.push(draftBlock.heading);
    state.revisedBlockKey = draftBlock.key;
    state.revisedPlain = draftBlock.plain;
    return;
  }
  const existing = matchingNoteApprovedChapter({
    draftBlock,
    noteBlocks: section.note.blocks,
    section,
    claimed: state.claimedKeys,
    draftBlockKeys: state.draftBlockKeys,
  });
  if (existing !== null) {
    state.claimedKeys.add(existing.key);
    state.edit.push({ kind: "keep", block: existing });
  }
}

function applyOtherRevisionBlock(input: {
  readonly draftBlock: ParsedDraftBlock;
  readonly section: SectionRead;
  readonly revisionDay: LocalDay;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly state: RevisionEditState;
}): void {
  const { draftBlock, section, revisionDay, sealOf, state } = input;
  const existing = state.noteBlocksByKey.get(draftBlock.key);
  if (
    existing !== undefined &&
    canKeepExistingOtherBlock({
      draftBlock,
      existing,
      section,
      sealOf,
      claimedKeys: state.claimedKeys,
    })
  ) {
    state.claimedKeys.add(existing.key);
    state.edit.push({ kind: "keep", block: existing });
    return;
  }
  if (
    existing !== undefined &&
    !isApprovedChapterBlock({ block: existing, section }).isApproved
  ) {
    const entry = section.entries.get(existing.key);
    if (entry !== undefined && sealOf(existing) !== entry.seal) {
      state.replaceBrokenSealKeys.push(existing.key);
    }
  }
  const { isVolumeBlock, fields } = otherDraftBlockProvenanceFields({
    draftBlock,
    existing,
    section,
  });
  state.claimedKeys.add(draftBlock.key);
  state.edit.push({
    kind: "put",
    block: {
      key: draftBlock.key,
      plain: draftBlock.plain,
      appearance: isVolumeBlock
        ? { kind: "approved", folded: true }
        : { kind: "command", writtenOn: revisionDay },
    },
  });
  state.fields[draftBlock.key] = fields;
  state.headingsWritten.push(draftBlock.heading);
}

function keptDraftChapterEntries(
  noteBlocks: readonly ObservedBlock[],
  claimedKeys: Set<BlockKey>,
): readonly SectionEditEntry[] {
  const kept: SectionEditEntry[] = [];
  for (const block of noteBlocks) {
    if (claimedKeys.has(block.key)) continue;
    const heading = blockHeadingOf(block);
    if (
      heading === null ||
      !isChapterHeading(heading) ||
      !isDraftChapterHeading(heading)
    ) {
      continue;
    }
    claimedKeys.add(block.key);
    kept.push({ kind: "keep", block });
  }
  return kept;
}

export function planChapterRevisionSection(input: {
  readonly chapterKey: ChapterKey;
  readonly targetBlockKey: BlockKey;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly draftSummary: string | null;
  readonly section: SectionRead;
  readonly revisionDay: LocalDay;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): ChapterApplySectionPlan {
  const state: RevisionEditState = {
    edit: [],
    fields: {},
    headingsWritten: [],
    replaceBrokenSealKeys: [],
    claimedKeys: new Set<BlockKey>(),
    draftBlockKeys: new Set(input.draftBlocks.map((block) => block.key)),
    noteBlocksByKey: new Map(
      input.section.note.blocks.map((block) => [block.key, block]),
    ),
    revisedBlockKey: null,
    revisedPlain: null,
  };

  for (const draftBlock of input.draftBlocks) {
    if (draftBlock.isChapter && !isDraftChapterHeading(draftBlock.heading)) {
      applyRevisionChapterBlock({
        draftBlock,
        chapterKey: input.chapterKey,
        targetBlockKey: input.targetBlockKey,
        section: input.section,
        state,
      });
    } else {
      applyOtherRevisionBlock({
        draftBlock,
        section: input.section,
        revisionDay: input.revisionDay,
        sealOf: input.sealOf,
        state,
      });
    }
  }

  const edit = orderKeptDraftChapters(
    state.edit,
    keptDraftChapterEntries(input.section.note.blocks, state.claimedKeys),
    (entry) => entry.block.plain,
  );
  const headerFields = headerWritesForRevision({
    draftSummary: input.draftSummary,
    revisionDay: input.revisionDay,
    draftBlocks: input.draftBlocks,
    existingHeaderFields: input.section.note.context.headerFields,
    declaredHeaderKeys: input.declaredHeaderKeys,
  });

  return {
    edit,
    fields: state.fields,
    headerFields,
    headingsWritten: state.headingsWritten,
    chapterKey: input.chapterKey,
    newChapterBlockKey: state.revisedBlockKey,
    newChapterPlain: state.revisedPlain,
    replaceBrokenSealKeys: state.replaceBrokenSealKeys,
  };
}
