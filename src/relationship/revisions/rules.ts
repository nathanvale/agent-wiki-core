import {
  type BlockKey,
  type ObservedBlock,
  type PlainBlock,
  type SectionRead,
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../note-surface/rules.ts";
import {
  type BlockSeal,
  type BlockVersion,
  type ChapterKey,
  parseBlockSeal,
  parseBlockVersion,
} from "../../shared/item-store/rules.ts";
import { parseRelationshipSection } from "../section/rules.ts";
import {
  chapterKeyOf,
  isChapterHeading,
  parseChapterTitle,
} from "../section/title/rules.ts";

export type ApprovedBlockEntry = {
  readonly blockKey: BlockKey;
  readonly seal: BlockSeal;
  readonly version: BlockVersion;
  readonly fields: string;
  readonly plainText: PlainBlock;
};

export type RevisionNoteBlockState =
  | { readonly kind: "sealed"; readonly block: ObservedBlock }
  | { readonly kind: "seal-broken"; readonly block: ObservedBlock }
  | { readonly kind: "missing" };

type ResolveApprovedChapterOutcome =
  | {
      readonly ok: true;
      readonly entry: ApprovedBlockEntry;
      readonly noteState: RevisionNoteBlockState;
    }
  | {
      readonly ok: false;
      readonly reason:
        | "folded"
        | "draft"
        | "hand-kept"
        | "unknown"
        | "invalid-entry";
    };

type StoredEntryCandidate = {
  readonly blockKey: BlockKey;
  readonly seal: string;
  readonly version: number;
  readonly fields: string;
  readonly plainText: PlainBlock | null;
};

type MatchedRevisionEntries = {
  readonly matched: readonly {
    readonly block: ObservedBlock;
    readonly entry: StoredEntryCandidate;
  }[];
  readonly missing: readonly StoredEntryCandidate[];
};

function headingFromText(text: string | null): string | null {
  if (text === null) return null;
  const line = normalizePlainBlock(text).split("\n")[0] ?? "";
  return thirdLevelHeadingPattern.exec(line)?.[1]?.trim() ?? null;
}

function isDraftHeading(heading: string | null): boolean {
  if (heading === null || !isChapterHeading(heading)) return false;
  const title = parseChapterTitle(heading);
  return (
    title.kind === "draft" || (title.kind === "malformed" && title.isDraft)
  );
}

function isApprovedHeading(heading: string | null): boolean {
  return heading !== null && parseChapterTitle(heading).kind === "approved";
}

function parseApprovedEntry(
  input: StoredEntryCandidate,
): ApprovedBlockEntry | null {
  if (input.plainText === null) return null;
  const seal = parseBlockSeal(input.seal);
  const version = parseBlockVersion(input.version);
  if (seal === null || version === null) return null;
  return {
    blockKey: input.blockKey,
    seal,
    version,
    fields: input.fields,
    plainText: input.plainText,
  };
}

function resolveFromMatchedEntries(
  matched: MatchedRevisionEntries,
  chapterKey: ChapterKey,
  sealOf: (block: ObservedBlock) => string | null,
): ResolveApprovedChapterOutcome | null {
  const matchedPair = matched.matched.find(
    (pair) => chapterKeyOf(pair.entry.blockKey) === chapterKey,
  );
  if (matchedPair !== undefined) {
    const heading =
      headingFromText(matchedPair.entry.plainText) ??
      headingFromText(matchedPair.block.plain);
    if (isDraftHeading(heading)) return { ok: false, reason: "draft" };
    if (!isApprovedHeading(heading)) {
      return { ok: false, reason: "invalid-entry" };
    }
    const entry = parseApprovedEntry(matchedPair.entry);
    if (entry === null) return { ok: false, reason: "invalid-entry" };
    const noteState: RevisionNoteBlockState =
      sealOf(matchedPair.block) === entry.seal
        ? { kind: "sealed", block: matchedPair.block }
        : { kind: "seal-broken", block: matchedPair.block };
    return { ok: true, entry, noteState };
  }
  const missingEntry = matched.missing.find(
    (entry) => chapterKeyOf(entry.blockKey) === chapterKey,
  );
  if (missingEntry === undefined) return null;
  const missingHeading = headingFromText(missingEntry.plainText);
  if (isDraftHeading(missingHeading)) {
    return { ok: false, reason: "draft" };
  }
  if (!isApprovedHeading(missingHeading)) {
    return { ok: false, reason: "invalid-entry" };
  }
  const entry = parseApprovedEntry(missingEntry);
  if (entry === null) return { ok: false, reason: "invalid-entry" };
  return { ok: true, entry, noteState: { kind: "missing" } };
}

function findUnmatchedChapterHeading(
  section: SectionRead,
  chapterKey: ChapterKey,
): string | null {
  for (const block of parseRelationshipSection(section, section.note.section)
    .blocks) {
    if (block.kind === "loose") continue;
    if (chapterKeyOf(block.heading) === chapterKey) {
      return block.heading;
    }
  }
  return null;
}

function resolveFromUnmatchedBlocks(
  section: SectionRead,
  chapterKey: ChapterKey,
): ResolveApprovedChapterOutcome {
  for (const leftEntry of section.leftNote.values()) {
    if (chapterKeyOf(leftEntry.key) === chapterKey) {
      return { ok: false, reason: "folded" };
    }
  }
  const heading = findUnmatchedChapterHeading(section, chapterKey);
  if (heading === null) return { ok: false, reason: "unknown" };
  return { ok: false, reason: isDraftHeading(heading) ? "draft" : "hand-kept" };
}

export function resolveApprovedChapterForRevision(input: {
  readonly section: SectionRead;
  readonly matched: MatchedRevisionEntries | null;
  readonly chapterKey: ChapterKey;
  readonly sealOf: (block: ObservedBlock) => string | null;
}): ResolveApprovedChapterOutcome {
  if (input.matched !== null) {
    const resolved = resolveFromMatchedEntries(
      input.matched,
      input.chapterKey,
      input.sealOf,
    );
    if (resolved !== null) return resolved;
  }
  return resolveFromUnmatchedBlocks(input.section, input.chapterKey);
}
