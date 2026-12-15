import type {
  BlockKey,
  PlainBlock,
  RecordId,
  SectionRead,
} from "../../../note-surface/rules.ts";
import type {
  ClosedReopenRequest,
  OpenReopenRequest,
  ReopenRequest,
} from "../../../shared/item-store/reopen-requests/rules.ts";
import {
  type BlockSeal,
  type BlockVersion,
  type ChapterKey,
  parseBlockVersion,
  parseChapterKey,
} from "../../../shared/item-store/rules.ts";
import type {
  ApprovedBlockEntry,
  RevisionNoteBlockState,
  resolveApprovedChapterForRevision,
} from "../../revisions/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";

type ChapterApplyInput =
  | { readonly kind: "repair" }
  | { readonly kind: "draft"; readonly draftPath: string }
  | {
      readonly kind: "revise";
      readonly draftPath: string;
      readonly chapterKey: ChapterKey;
    };

type ParseChapterApplyInputOutcome =
  | { readonly ok: true; readonly input: ChapterApplyInput }
  | { readonly ok: false; readonly message: string };

export function parseChapterApplyInput(parsed: {
  readonly "--draft"?: string | undefined;
  readonly "--repair"?: boolean | undefined;
  readonly "--revise"?: string | undefined;
}): ParseChapterApplyInputOutcome {
  if (parsed["--repair"] === true) {
    return { ok: true, input: { kind: "repair" } };
  }
  const draftPath = parsed["--draft"];
  if (draftPath === undefined) {
    return {
      ok: false,
      message:
        "Chapter apply needs either --draft <path> or --repair. Repair: pass --draft <path> to audit and write a section, or --repair to restore approved chapters.",
    };
  }
  const rawRevise = parsed["--revise"];
  if (rawRevise === undefined) {
    return { ok: true, input: { kind: "draft", draftPath } };
  }
  const chapterKey = parseChapterKey(rawRevise.trim());
  if (chapterKey === null) {
    return {
      ok: false,
      message:
        "Chapter key for --revise must use yyyy-mm format. Repair: pass --revise <yyyy-mm> and run chapter apply again.",
    };
  }
  return { ok: true, input: { kind: "revise", draftPath, chapterKey } };
}

export type ExpectedRevisionReadBack = {
  readonly chapterKey: ChapterKey;
  readonly blockKey: BlockKey;
  readonly targetSeal: BlockSeal;
  readonly supersededVersion: BlockVersion;
  readonly expectedInForceVersion: BlockVersion;
  readonly expectedPlain: PlainBlock;
};

export type ChapterRevisionState =
  | {
      readonly kind: "to-write";
      readonly request: OpenReopenRequest;
      readonly entry: ApprovedBlockEntry;
      readonly noteState: RevisionNoteBlockState;
      readonly nextVersion: BlockVersion;
    }
  | {
      readonly kind: "published-open";
      readonly request: OpenReopenRequest;
      readonly entry: ApprovedBlockEntry;
      readonly noteState: RevisionNoteBlockState;
      readonly supersededVersion: BlockVersion;
    }
  | {
      readonly kind: "landed";
      readonly request: ClosedReopenRequest;
      readonly entry: ApprovedBlockEntry;
      readonly noteState: RevisionNoteBlockState;
      readonly supersededVersion: BlockVersion;
    }
  | { readonly kind: "ineligible"; readonly message: string };

type StoredVersionCandidate = {
  readonly blockKey: BlockKey;
  readonly version: number;
  readonly seal: string;
  readonly plainText: string | null;
};

function findSupersededVersion(input: {
  readonly storedEntries: readonly StoredVersionCandidate[];
  readonly blockKey: BlockKey;
  readonly targetSeal: BlockSeal;
  readonly inForceVersion: BlockVersion;
}): BlockVersion | null {
  for (const entry of input.storedEntries) {
    if (
      entry.blockKey === input.blockKey &&
      entry.seal === input.targetSeal &&
      entry.version < input.inForceVersion &&
      entry.plainText !== null
    ) {
      const parsed = parseBlockVersion(entry.version);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

function unresolvedRevisionMessage(
  reason: "folded" | "draft" | "hand-kept" | "unknown" | "invalid-entry",
  chapterKey: ChapterKey,
): string {
  switch (reason) {
    case "folded":
      return `Chapter ${chapterKey} has been folded out of the note and cannot be revised. Repair: choose an approved chapter still in the note.`;
    case "draft":
      return `Chapter ${chapterKey} is a draft chapter and cannot be revised with --revise. Repair: apply it without --revise.`;
    case "hand-kept":
      return `Chapter ${chapterKey} is a hand-kept chapter and has no sealed block entry to revise. Repair: edit hand-kept chapters directly.`;
    case "unknown":
      return `Chapter ${chapterKey} was not found as an approved chapter in this record. Repair: check --revise <yyyy-mm> and run chapter apply again.`;
    case "invalid-entry":
      return `Chapter ${chapterKey} has an invalid block entry in the item store. Repair: run family check --wiki <root> and inspect the item store before retrying.`;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

function openRevisionStateOf(input: {
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly request: OpenReopenRequest;
  readonly entry: ApprovedBlockEntry;
  readonly noteState: RevisionNoteBlockState;
  readonly replacesTarget: boolean;
  readonly storedEntries: readonly StoredVersionCandidate[];
}): ChapterRevisionState {
  const { recordId, chapterKey, request, entry, noteState } = input;
  if (entry.seal === request.targetSeal) {
    const nextVersion = parseBlockVersion(entry.version + 1);
    return nextVersion === null
      ? {
          kind: "ineligible",
          message: `Chapter ${chapterKey} has an invalid next block version. Repair: inspect the item store before retrying.`,
        }
      : { kind: "to-write", request, entry, noteState, nextVersion };
  }
  if (input.replacesTarget) {
    const supersededVersion = findSupersededVersion({
      storedEntries: input.storedEntries,
      blockKey: entry.blockKey,
      targetSeal: request.targetSeal,
      inForceVersion: entry.version,
    });
    if (supersededVersion !== null) {
      return {
        kind: "published-open",
        request,
        entry,
        noteState,
        supersededVersion,
      };
    }
  }
  return {
    kind: "ineligible",
    message: `Open reopen request for chapter ${chapterKey} targets seal "${request.targetSeal}", which no longer matches the in-force block entry seal "${entry.seal}". Repair: run state report to inspect the chapter, or dismiss the stale reopen request with chapter reopen --wiki <root> --record ${recordId} --reference ${chapterKey} --dismiss and reopen it against the current version.`,
  };
}

function closedRevisionStateOf(input: {
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly request: ClosedReopenRequest;
  readonly entry: ApprovedBlockEntry;
  readonly noteState: RevisionNoteBlockState;
  readonly replacesTarget: boolean;
  readonly storedEntries: readonly StoredVersionCandidate[];
}): ChapterRevisionState {
  const { recordId, chapterKey, request, entry, noteState } = input;
  if (request.resolution.kind === "revised" && input.replacesTarget) {
    const supersededVersion = findSupersededVersion({
      storedEntries: input.storedEntries,
      blockKey: entry.blockKey,
      targetSeal: request.targetSeal,
      inForceVersion: entry.version,
    });
    if (supersededVersion !== null) {
      return { kind: "landed", request, entry, noteState, supersededVersion };
    }
  }
  return {
    kind: "ineligible",
    message: `Chapter ${chapterKey} has no open reopen request for record "${recordId}" (its reopen request is closed). Repair: run chapter reopen --wiki <root> --record ${recordId} --reference ${chapterKey} --because-file <path> first.`,
  };
}

export function chapterRevisionStateOf(input: {
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly request: ReopenRequest | null;
  readonly resolved: ReturnType<typeof resolveApprovedChapterForRevision>;
  readonly storedEntries: readonly StoredVersionCandidate[];
}): ChapterRevisionState {
  const { recordId, chapterKey, request, resolved, storedEntries } = input;
  if (request === null) {
    return {
      kind: "ineligible",
      message: `Chapter ${chapterKey} has no open reopen request for record "${recordId}". Repair: run chapter reopen --wiki <root> --record ${recordId} --reference ${chapterKey} --because-file <path> first.`,
    };
  }
  if (request.state === "proposed") {
    return {
      kind: "ineligible",
      message: `Chapter ${chapterKey} only has a proposed reopen request for record "${recordId}". Repair: confirm it with chapter reopen --wiki <root> --record ${recordId} --reference ${chapterKey} --because-file <path> before revising.`,
    };
  }
  if (!resolved.ok) {
    return {
      kind: "ineligible",
      message: unresolvedRevisionMessage(resolved.reason, chapterKey),
    };
  }
  const { entry, noteState } = resolved;
  const inForceProvenance = parseChapterProvenance(entry.fields, false);
  const replacesTarget =
    inForceProvenance.revision.kind === "revised" &&
    inForceProvenance.revision.replacesSeal === request.targetSeal;
  return request.state === "open"
    ? openRevisionStateOf({
        recordId,
        chapterKey,
        request,
        entry,
        noteState,
        replacesTarget,
        storedEntries,
      })
    : closedRevisionStateOf({
        recordId,
        chapterKey,
        request,
        entry,
        noteState,
        replacesTarget,
        storedEntries,
      });
}

export function hasAnyUnmarkedBlocks(input: {
  readonly draft: { readonly unmarkedBlocks: readonly unknown[] };
  readonly section: SectionRead;
}): boolean {
  return (
    input.draft.unmarkedBlocks.length > 0 ||
    (input.section.note.unmarkedBlocks?.length ?? 0) > 0
  );
}

export function revisionNoteStateRefusalText(input: {
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly state: Exclude<RevisionNoteBlockState, { readonly kind: "sealed" }>;
}): string {
  switch (input.state.kind) {
    case "seal-broken":
      return `Revised chapter ${input.chapterKey} no longer matches its seal on disk. Repair: run chapter reopen --wiki <root> --record ${input.recordId} --reference ${input.chapterKey} --from-edit to preserve any hand edit and restore the sealed chapter.`;
    case "missing":
      return `Revised chapter ${input.chapterKey} is missing from the note. Repair: run chapter apply --wiki <root> --record ${input.recordId} --repair reusing the wiki root from this command to restore the missing chapter block.`;
    default: {
      const unhandled: never = input.state;
      return unhandled;
    }
  }
}
