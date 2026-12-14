import {
  nextFence,
  sectionContent,
  sectionContentLines,
} from "../shared/rules.ts";

const revisionBrand: unique symbol = Symbol("SurfaceRevision");
const nativeBlockBrand: unique symbol = Symbol("NativeBlockHandle");
const preparedBrand: unique symbol = Symbol("PreparedPublication");
const accessBrand: unique symbol = Symbol("SectionAccess");

export type RecordId = string;
export type SectionHeading = string;
export type BlockKey = string;
export type PlainBlock = string;
export type PrivacyLevel = "normal" | "high" | "strictest";
export type EverydayPrivacyLevel = "normal" | "high";

export type SurfaceRevision = { readonly [revisionBrand]: true };
export type NativeBlockHandle = { readonly [nativeBlockBrand]: true };
export type SurfaceMount = {
  readonly wikiRoot: string;
  readonly families: readonly string[];
  readonly timeZone?: string;
};
export type PreparedFacts = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly intentKey: string;
  readonly changed: boolean;
  readonly targetSealedTexts: readonly {
    readonly key: BlockKey;
    readonly sealedText: string;
  }[];
};
export type PreparedPublication = PreparedFacts & {
  readonly [preparedBrand]: true;
};

export function surfaceRevision(): SurfaceRevision {
  return Object.freeze<SurfaceRevision>({ [revisionBrand]: true });
}

export function nativeBlockHandle(): NativeBlockHandle {
  return Object.freeze<NativeBlockHandle>({ [nativeBlockBrand]: true });
}

export function preparedPublication(facts: PreparedFacts): PreparedPublication {
  return Object.freeze<PreparedPublication>({
    recordId: facts.recordId,
    section: facts.section,
    intentKey: facts.intentKey,
    changed: facts.changed,
    targetSealedTexts: Object.freeze(
      facts.targetSealedTexts.map((target) =>
        Object.freeze({ key: target.key, sealedText: target.sealedText }),
      ),
    ),
    [preparedBrand]: true,
  });
}

export type SurfaceProfile = {
  readonly surface: string;
  readonly notes: "files" | "remote";
  readonly publication: "atomic-file" | "recoverable-steps";
  readonly folding: "default" | "available";
  readonly highestLevel: PrivacyLevel;
  readonly history: "git" | "store-only";
  readonly limits: readonly string[];
};

export type NoteContext = {
  readonly title: string | null;
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly headings: readonly {
    readonly name: string;
    readonly hasContent: boolean;
  }[];
};

export type ObservedAppearance =
  | { readonly kind: "plain" }
  | {
      readonly kind: "callout";
      readonly callout: string;
      readonly titleNote: string | null;
      readonly folded: boolean;
      readonly hasClosingLine: boolean;
    }
  | { readonly kind: "malformed"; readonly detail: string };

export type ObservedBlock = {
  readonly key: BlockKey;
  readonly plain: PlainBlock | null;
  readonly sealedText: string;
  readonly appearance: ObservedAppearance;
  readonly handle: NativeBlockHandle;
  readonly adapterKey: string | null;
  readonly line?: number;
};

export type SurfaceFinding = {
  readonly block: BlockKey | null;
  readonly kind: "presentation" | "unsupported-content" | "duplicate-block";
  readonly line: number | null;
  readonly detail: string;
};

export type NoteLocation = {
  readonly label: string;
  readonly href: string | null;
};

export type NoteRead = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly revision: SurfaceRevision;
  readonly location: NoteLocation;
  readonly context: NoteContext;
  readonly blocks: readonly ObservedBlock[];
  readonly findings: readonly SurfaceFinding[];
  readonly unmarkedBlocks?: readonly {
    readonly plain: PlainBlock;
    readonly line: number;
  }[];
};

export type SurfaceFault = {
  readonly kind:
    | "missing-record"
    | "ambiguous-record"
    | "privacy-refused"
    | "unsupported-content"
    | "invalid-edit"
    | "conflict"
    | "pending-publication"
    | "unavailable";
  readonly repair: string;
  readonly retryAfterMs?: number;
};

export type ReadOptions = { readonly signal?: AbortSignal };

export type RecordListEntry =
  | {
      readonly kind: "record";
      readonly recordId: RecordId;
      readonly family: string;
      readonly location: NoteLocation;
    }
  | {
      readonly kind: "refused";
      readonly recordId: RecordId | null;
      readonly fault: SurfaceFault;
    };

export type ReadOutcome =
  | { readonly kind: "read"; readonly note: NoteRead }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export type BlockAppearance =
  | { readonly kind: "approved"; readonly folded: true }
  | { readonly kind: "draft" }
  | { readonly kind: "generated"; readonly rebuiltAt: string }
  | { readonly kind: "command"; readonly writtenOn: string };

export type HeaderValue = string | number | boolean | readonly string[] | null;

export type HeaderFieldWrite = {
  readonly name: string;
  readonly value: HeaderValue;
};

export type BlockReplacement = {
  readonly key: BlockKey;
  readonly plain: PlainBlock;
  readonly appearance: BlockAppearance;
};

export type SectionEditEntry =
  | { readonly kind: "keep"; readonly block: ObservedBlock }
  | { readonly kind: "put"; readonly block: BlockReplacement };

export type PrepareInput = {
  readonly base: NoteRead;
  readonly missingSection?: {
    readonly heading: SectionHeading;
    readonly nextHeading: SectionHeading | null;
  };
  readonly edit: readonly SectionEditEntry[];
  readonly headerFields: readonly HeaderFieldWrite[];
  readonly privacy: PrivacyLevel;
  readonly intentKey: string;
  readonly commandIdentity: string;
};

export type PrepareOutcome =
  | { readonly kind: "ok"; readonly prepared: PreparedPublication }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export type PreflightOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export type PublishRun = {
  readonly operationId: string;
  readonly commandIdentity: string;
  readonly signal: AbortSignal;
  readonly resume: string | null;
  readonly checkpoint: (stepState: string) => Promise<void>;
};

export type PublishOutcome =
  | { readonly kind: "written"; readonly after: NoteRead }
  | { readonly kind: "unchanged"; readonly after: NoteRead }
  | {
      readonly kind: "unconfirmed";
      readonly repair: string;
      readonly retryAfterMs?: number;
    };

export interface NoteSurface {
  readonly profile: SurfaceProfile;
  list(options?: ReadOptions): AsyncIterable<RecordListEntry>;
  read(
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
  ): Promise<ReadOutcome>;
  prepare(input: PrepareInput): PrepareOutcome;
  preflight(
    prepared: PreparedPublication,
    signal?: AbortSignal,
  ): Promise<PreflightOutcome>;
  publish(
    prepared: PreparedPublication,
    run: PublishRun,
  ): Promise<PublishOutcome>;
  landed(savedName: string): Promise<boolean>;
  removeSavedFile(savedName: string): Promise<void>;
  savedNameFor?(
    prepared: PreparedPublication,
    operationId: string,
  ): string | null;
}

export type BlockEntry = {
  readonly seal: string;
  readonly fields: string;
  readonly writtenAt: string;
  readonly route: string;
  readonly version: number;
};

export type PendingPublication = {
  readonly intentKey: string;
  readonly commandIdentity: string;
  readonly state: "never-started" | "landed" | "part-written";
  readonly repair: string;
};

export type SectionRead = {
  readonly note: NoteRead;
  readonly entries: ReadonlyMap<BlockKey, BlockEntry>;
  readonly leftNote: readonly {
    readonly key: BlockKey;
    readonly entry: BlockEntry;
  }[];
  readonly pending: PendingPublication | null;
};

export type SectionWrite = {
  readonly base: SectionRead;
  readonly edit: readonly SectionEditEntry[];
  readonly headerFields: readonly HeaderFieldWrite[];
  readonly fields: Readonly<Record<BlockKey, string>>;
  readonly privacy: PrivacyLevel;
  readonly commandIdentity: string;
  readonly repairApprovedKeys?: readonly BlockKey[];
  readonly replaceBrokenSealKeys?: readonly BlockKey[];
  readonly adoptHandKeptKeys?: readonly BlockKey[];
};

export type SectionAccess = {
  readonly surface: NoteSurface;
  readonly commandOwnedSections: readonly SectionHeading[];
  readonly [accessBrand]: true;
};

export type NoteSurfaceFactory = (mount: SurfaceMount) => NoteSurface;

export type SectionReadOutcome =
  | { readonly kind: "read"; readonly section: SectionRead }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export type SectionPublishRunInput = {
  readonly operationId: string;
  readonly signal?: AbortSignal;
  readonly writtenAt?: string;
};

export type SectionCommitOutcome =
  | PublishOutcome
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export type PreparedSectionPublication = {
  readonly intentKey: string;
  readonly warnings: readonly string[];
  readonly prepared: PreparedPublication;
  readonly preflight: (signal?: AbortSignal) => Promise<PreflightOutcome>;
  readonly commit: (
    run: SectionPublishRunInput,
  ) => Promise<SectionCommitOutcome>;
};

export type PublishSectionOutcome =
  | { readonly kind: "ready"; readonly publication: PreparedSectionPublication }
  | { readonly kind: "refused"; readonly fault: SurfaceFault };

export function createBrandedSectionAccess(
  surface: NoteSurface,
  commandOwnedSections: readonly SectionHeading[],
): SectionAccess {
  return Object.freeze<SectionAccess>({
    surface,
    commandOwnedSections: Object.freeze([...commandOwnedSections]),
    [accessBrand]: true,
  });
}

export const blockKeyMark = " \u00b7 ";
export const thirdLevelHeadingPattern = /^###[ \t]+(.+?)[ \t]*$/;
const sectionBreakHeadingPattern = /^#{1,2}[ \t]+/;

type ParsedSectionBlock = {
  readonly key: BlockKey;
  readonly plain: PlainBlock;
  readonly line: number;
  readonly lines: readonly { readonly text: string; readonly line: number }[];
};

function toLineFeeds(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export function blockKeyFromHeading(headingText: string): BlockKey {
  const trimmed = headingText.trim();
  const separatorIndex = trimmed.indexOf(blockKeyMark);
  if (separatorIndex === -1) return trimmed;
  return trimmed.slice(0, separatorIndex).trim();
}

export function normalizePlainBlock(text: string): PlainBlock {
  const lines = toLineFeeds(text).split("\n");
  const rawHeading = (lines[0] ?? "").trimEnd();
  const body = lines.slice(1);
  let start = 0;
  while (start < body.length && (body[start] ?? "").trim() === "") {
    start += 1;
  }
  let end = body.length;
  while (end > start && (body[end - 1] ?? "").trim() === "") {
    end -= 1;
  }
  if (start >= end) return rawHeading;
  return [rawHeading, ...body.slice(start, end)].join("\n");
}

export function blockKeyFromPlainBlock(plain: PlainBlock): BlockKey {
  const firstLine = toLineFeeds(plain).split("\n")[0] ?? "";
  const matched = thirdLevelHeadingPattern.exec(firstLine);
  if (matched !== null && matched[1] !== undefined) {
    return blockKeyFromHeading(matched[1]);
  }
  return blockKeyFromHeading(firstLine);
}

function parseSectionLines(
  lines: readonly { readonly text: string; readonly line: number }[],
): readonly ParsedSectionBlock[] {
  const items: ParsedSectionBlock[] = [];
  let currentHeadingText: string | null = null;
  let currentStart = 0;
  let currentLine = 1;
  let fence: string | null = null;

  function flush(exclusiveEnd: number): void {
    if (currentHeadingText === null) return;
    let trimmedEnd = exclusiveEnd;
    while (
      trimmedEnd > currentStart + 1 &&
      (lines[trimmedEnd - 1]?.text ?? "").trim() === ""
    ) {
      trimmedEnd -= 1;
    }
    const blockLines = lines.slice(currentStart, trimmedEnd);
    const bodyLines = blockLines.slice(1).map((entry) => entry.text);
    items.push({
      key: blockKeyFromHeading(currentHeadingText),
      plain: normalizePlainBlock(
        [`### ${currentHeadingText.trim()}`, ...bodyLines].join("\n"),
      ),
      line: currentLine,
      lines: blockLines,
    });
    currentHeadingText = null;
  }

  for (let index = 0; index < lines.length; index += 1) {
    const entry = lines[index];
    if (entry === undefined) continue;
    const line = entry.text;
    const updatedFence = nextFence(fence, line);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (inFence) continue;
    const thirdLevel = thirdLevelHeadingPattern.exec(line);
    if (thirdLevel !== null && thirdLevel[1] !== undefined) {
      flush(index);
      currentHeadingText = thirdLevel[1];
      currentStart = index;
      currentLine = entry.line;
      continue;
    }
    if (sectionBreakHeadingPattern.test(line)) {
      flush(index);
    }
  }
  flush(lines.length);
  return items;
}

export function leadingSectionPlainBlock(
  markdown: string,
): { readonly plain: PlainBlock; readonly line: number } | null {
  const lines = sectionContentLines(markdown);
  const collected: { readonly text: string; readonly line: number }[] = [];
  let fence: string | null = null;
  for (const entry of lines) {
    const updatedFence = nextFence(fence, entry.text);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (!inFence && thirdLevelHeadingPattern.test(entry.text)) break;
    collected.push(entry);
  }
  const firstNonBlank = collected.find((entry) => entry.text.trim() !== "");
  const joined = collected.map((entry) => entry.text).join("\n");
  if (firstNonBlank === undefined || sectionContent(joined) === "") return null;
  return { plain: joined.trim(), line: firstNonBlank.line };
}

export function sectionPlainLinesBeforeHeading(
  markdown: string,
): PlainBlock | null {
  return leadingSectionPlainBlock(markdown)?.plain ?? null;
}

export function parseSectionMarkdownBlocks(
  markdown: string,
): readonly ParsedSectionBlock[] {
  return parseSectionLines(sectionContentLines(markdown));
}

const privacyRank: Readonly<Record<PrivacyLevel, number>> = {
  normal: 0,
  high: 1,
  strictest: 2,
};

export function privacyLevelExceeds(
  level: PrivacyLevel,
  highest: PrivacyLevel,
): boolean {
  return privacyRank[level] > privacyRank[highest];
}
