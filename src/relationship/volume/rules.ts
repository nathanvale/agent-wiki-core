import { z } from "zod";
import { blockKeyMark } from "../../note-surface/rules.ts";
import type { BlockEntry } from "../../note-surface/rules.ts";
import { hasControlCharacter } from "../../shared/text/rules.ts";
import {
  isNonSummaryLine,
  nextContentLineIndex,
  scanBodyItems,
} from "../section/body/rules.ts";
import type { BlockBodyItem, SectionBodyLine } from "../section/body/rules.ts";
import { parseClaimEvidence } from "../section/claim-evidence/rules.ts";
import type { ClaimEvidenceMap } from "../section/claim-evidence/rules.ts";
import type { ChapterClaimItem } from "../section/rules.ts";
import { isValidMomentTitle } from "../section/title/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

const volumeKeySchema = z
  .string()
  .regex(/^\d{4}$/)
  .brand<"VolumeKey">();
export type VolumeKey = z.infer<typeof volumeKeySchema>;

export type NonEmptyFoldedChapters = readonly [string, ...string[]];

export const volumeClaimLimits = {
  min: 1,
  max: 8,
} as const;

const volumeHeadingPrefixPattern = /^\d{4}\s+\u00b7\s+volume(?:[,\s]|$)/;
const volumeMiddlePartPattern = /^volume,\s+([1-9]\d*)\s+(chapters?)$/;
const chapterKeyExactSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);
const emphasisMarkPattern = /\*\*|__|(?<!\\)\*[^*\s]/;

type VolumeTitle =
  | {
      readonly kind: "valid";
      readonly volumeKey: VolumeKey;
      readonly chapterCount: number;
      readonly momentTitle: string;
    }
  | {
      readonly kind: "malformed";
      readonly volumeKey: VolumeKey | null;
      readonly reason: string;
    };

type VolumeProvenanceFault = {
  readonly kind:
    | "shape-provenance-malformed"
    | "shape-provenance-order"
    | "shape-provenance-unknown-field"
    | "shape-provenance-missing-field";
  readonly detail: string;
};

type VolumeBlockEntry = {
  readonly foldedChapters: NonEmptyFoldedChapters;
  readonly claimEvidence: ClaimEvidenceMap;
};

type VolumeBlockEntryOutcome =
  | { readonly kind: "ok"; readonly entry: VolumeBlockEntry }
  | {
      readonly kind: "invalid";
      readonly faults: readonly VolumeProvenanceFault[];
      readonly foldedChapters: NonEmptyFoldedChapters | null;
      readonly claimEvidence: ClaimEvidenceMap | null;
    };

export type ParsedVolumeBlock = {
  readonly kind: "volume";
  readonly entry: BlockEntry | null;
  readonly sealVerified: boolean;
  readonly blockEntry: VolumeBlockEntry | null;
  readonly blockEntryOutcome: VolumeBlockEntryOutcome | null;
  readonly heading: string;
  readonly headingLine: number;
  readonly title: VolumeTitle;
  readonly summaryLineRaw: string | null;
  readonly summaryLineNumber: number | null;
  readonly summaryLineHasEmphasis: boolean;
  readonly hasSpacingFault: boolean;
  readonly items: readonly BlockBodyItem[];
  readonly claims: readonly ChapterClaimItem[];
};

type VolumeParseOutcome =
  | { readonly kind: "ok"; readonly block: ParsedVolumeBlock }
  | { readonly kind: "invalid"; readonly block: ParsedVolumeBlock };

export function parseVolumeKey(raw: string): VolumeKey | null {
  const parsed = volumeKeySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function isVolumeHeading(heading: string): boolean {
  return volumeHeadingPrefixPattern.test(heading);
}

export function toNonEmptyFoldedChapters(
  keys: readonly string[],
): NonEmptyFoldedChapters | null {
  const first = keys[0];
  if (first === undefined) return null;
  return [first, ...keys.slice(1)];
}

export function parseVolumeTitle(heading: string): VolumeTitle {
  const parts = heading.split(blockKeyMark);
  const rawVolume = parts[0]?.trim() ?? "";
  const volumeKey = parseVolumeKey(rawVolume);
  if (parts.length !== 3) {
    return {
      kind: "malformed",
      volumeKey,
      reason:
        'a volume title must hold "<volume> · volume, <N> chapters · <Moment title>" with two " · " separators',
    };
  }
  if (volumeKey === null) {
    return {
      kind: "malformed",
      volumeKey: null,
      reason: `volume key "${rawVolume}" must be a four-digit calendar volume`,
    };
  }
  const middlePart = parts[1]?.trim() ?? "";
  const middleMatch = volumeMiddlePartPattern.exec(middlePart);
  if (middleMatch === null) {
    return {
      kind: "malformed",
      volumeKey,
      reason: `volume count part "${middlePart}" must be "volume, <N> chapters" (or "volume, 1 chapter")`,
    };
  }
  const chapterCount = Number.parseInt(middleMatch[1] ?? "0", 10);
  const word = middleMatch[2] ?? "";
  const expectedWord = chapterCount === 1 ? "chapter" : "chapters";
  if (word !== expectedWord) {
    return {
      kind: "malformed",
      volumeKey,
      reason: `volume count "${String(chapterCount)}" must use "${expectedWord}", not "${word}"`,
    };
  }
  const momentTitle = parts[2]?.trim() ?? "";
  if (!isValidMomentTitle(momentTitle)) {
    return {
      kind: "malformed",
      volumeKey,
      reason:
        "the moment title must be non-empty, start with a capital letter, and hold no middle dot",
    };
  }
  return { kind: "valid", volumeKey, chapterCount, momentTitle };
}

function parseFoldedChaptersWireValue(
  rawValue: string,
  expectedVolumeKey: VolumeKey | null,
):
  | { readonly ok: true; readonly keys: NonEmptyFoldedChapters }
  | { readonly ok: false; readonly detail: string } {
  const parts = rawValue.split(", ");
  const seen = new Set<string>();
  const collected: string[] = [];
  for (const part of parts) {
    const parsed = chapterKeyExactSchema.safeParse(part);
    if (!parsed.success) {
      return {
        ok: false,
        detail: `Provenance field "foldedChapters" carries invalid chapter key "${part}".`,
      };
    }
    if (seen.has(parsed.data)) {
      return {
        ok: false,
        detail: `Provenance field "foldedChapters" lists duplicate chapter key "${parsed.data}".`,
      };
    }
    if (
      expectedVolumeKey !== null &&
      parsed.data.slice(0, 4) !== expectedVolumeKey
    ) {
      return {
        ok: false,
        detail: `Provenance field "foldedChapters" lists "${parsed.data}", which does not belong to volume "${expectedVolumeKey}".`,
      };
    }
    seen.add(parsed.data);
    collected.push(parsed.data);
  }
  const nonEmpty = toNonEmptyFoldedChapters(collected);
  return nonEmpty === null
    ? {
        ok: false,
        detail:
          'Provenance field "foldedChapters" must list at least one chapter key.',
      }
    : { ok: true, keys: nonEmpty };
}

type VolumeEntryScanState = {
  readonly faults: VolumeProvenanceFault[];
  foldedChapters: NonEmptyFoldedChapters | null;
  claimEvidence: ClaimEvidenceMap | null;
  seenFolded: boolean;
  seenEvidence: boolean;
};

function scanFoldedChaptersSegment(
  segment: string,
  expectedVolumeKey: VolumeKey | null,
  state: VolumeEntryScanState,
): void {
  if (state.seenFolded) {
    state.faults.push({
      kind: "shape-provenance-order",
      detail: 'Provenance field "foldedChapters" appears more than once.',
    });
  } else if (state.seenEvidence) {
    state.faults.push({
      kind: "shape-provenance-order",
      detail: 'Provenance field "foldedChapters" is out of order.',
    });
  }
  state.seenFolded = true;
  const parsed = parseFoldedChaptersWireValue(
    segment.slice("foldedChapters ".length),
    expectedVolumeKey,
  );
  if (parsed.ok) {
    state.foldedChapters = parsed.keys;
  } else {
    state.faults.push({
      kind: "shape-provenance-malformed",
      detail: parsed.detail,
    });
  }
}

function scanClaimEvidenceSegment(
  segment: string,
  state: VolumeEntryScanState,
): void {
  if (state.seenEvidence) {
    state.faults.push({
      kind: "shape-provenance-order",
      detail: 'Provenance field "claim evidence" appears more than once.',
    });
  }
  state.seenEvidence = true;
  const parsed = parseClaimEvidence(segment.slice("claim evidence ".length));
  if (parsed === null) {
    state.faults.push({
      kind: "shape-provenance-malformed",
      detail:
        'Provenance field "claim evidence" must be "none" or ascending "<n>: <entry>, <entry>" pairs joined by " | ".',
    });
    return;
  }
  let unknownRaw: string | null = null;
  for (const entries of parsed.values()) {
    for (const entry of entries) {
      if (entry.kind === "unknown" || entry.kind === "contact") {
        unknownRaw = entry.raw;
        break;
      }
    }
    if (unknownRaw !== null) break;
  }
  if (unknownRaw !== null) {
    state.faults.push({
      kind: "shape-provenance-malformed",
      detail: refusalLine({
        problem: `Provenance field "claim evidence" holds unrecognized reference "${unknownRaw}".`,
        repair:
          'cite a chapter key ("chapter yyyy-mm"), a weekly-log row ("log L<n>"), or a source locator ("<source>:<id>").',
      }),
    });
    return;
  }
  state.claimEvidence = parsed;
}

function scanVolumeProvenanceSegment(
  segment: string,
  expectedVolumeKey: VolumeKey | null,
  state: VolumeEntryScanState,
): void {
  if (
    segment.length === 0 ||
    segment.trim() !== segment ||
    segment.includes(";")
  ) {
    state.faults.push({
      kind: "shape-provenance-malformed",
      detail: 'Provenance fields must be "<key> <value>" pairs joined by "; ".',
    });
    return;
  }
  if (segment.startsWith("foldedChapters ")) {
    scanFoldedChaptersSegment(segment, expectedVolumeKey, state);
    return;
  }
  if (segment.startsWith("claim evidence ")) {
    scanClaimEvidenceSegment(segment, state);
    return;
  }
  state.faults.push({
    kind: "shape-provenance-unknown-field",
    detail: `Provenance field "${segment}" is not a known field for a volume block.`,
  });
}

export function parseVolumeBlockEntry(input: {
  readonly raw: string;
  readonly expectedVolumeKey?: VolumeKey | null;
}): VolumeBlockEntryOutcome {
  const { raw } = input;
  const expectedVolumeKey = input.expectedVolumeKey ?? null;
  if (raw.length === 0 || raw.trim() !== raw || hasControlCharacter(raw)) {
    return {
      kind: "invalid",
      faults: [
        {
          kind: "shape-provenance-malformed",
          detail:
            "Provenance fields must be a non-empty single line with no surrounding whitespace or control characters.",
        },
      ],
      foldedChapters: null,
      claimEvidence: null,
    };
  }
  const state: VolumeEntryScanState = {
    faults: [],
    foldedChapters: null,
    claimEvidence: null,
    seenFolded: false,
    seenEvidence: false,
  };
  for (const segment of raw.split("; ")) {
    scanVolumeProvenanceSegment(segment, expectedVolumeKey, state);
  }
  if (!state.seenFolded) {
    state.faults.push({
      kind: "shape-provenance-missing-field",
      detail: 'Required provenance field "foldedChapters" is missing.',
    });
  }
  if (!state.seenEvidence) {
    state.faults.push({
      kind: "shape-provenance-missing-field",
      detail: 'Required provenance field "claim evidence" is missing.',
    });
  }
  if (
    state.faults.length === 0 &&
    state.foldedChapters !== null &&
    state.claimEvidence !== null
  ) {
    return {
      kind: "ok",
      entry: {
        foldedChapters: state.foldedChapters,
        claimEvidence: state.claimEvidence,
      },
    };
  }
  return {
    kind: "invalid",
    faults: state.faults,
    foldedChapters: state.foldedChapters,
    claimEvidence: state.claimEvidence,
  };
}

function countLeadingBlankLines(
  lines: readonly SectionBodyLine[],
  start: number,
): number {
  let count = 0;
  while (
    start + count < lines.length &&
    (lines[start + count]?.text ?? "").trim() === ""
  ) {
    count += 1;
  }
  return count;
}

function isValidVolumeBlock(block: ParsedVolumeBlock): boolean {
  if (block.title.kind !== "valid") return false;
  if (block.summaryLineRaw === null || block.summaryLineHasEmphasis) {
    return false;
  }
  if (block.hasSpacingFault) return false;
  if (
    block.claims.length < volumeClaimLimits.min ||
    block.claims.length > volumeClaimLimits.max
  ) {
    return false;
  }
  if (
    block.blockEntryOutcome !== null &&
    block.blockEntryOutcome.kind !== "ok"
  ) {
    return false;
  }
  return !(
    block.claims.length > 0 &&
    block.blockEntry !== null &&
    block.blockEntry.claimEvidence.size === 0
  );
}

export function parseVolumeBlock(input: {
  readonly heading: string;
  readonly headingLine: number;
  readonly bodyLines: readonly SectionBodyLine[];
  readonly entry: BlockEntry | null;
  readonly sealVerified: boolean;
}): VolumeParseOutcome {
  const { heading, headingLine, bodyLines, entry, sealVerified } = input;
  const title = parseVolumeTitle(heading);
  const blockEntryOutcome =
    entry === null
      ? null
      : parseVolumeBlockEntry({
          raw: entry.fields,
          expectedVolumeKey: title.volumeKey,
        });
  const blockEntry =
    blockEntryOutcome?.kind === "ok" ? blockEntryOutcome.entry : null;

  let cursor = nextContentLineIndex(bodyLines, 0);
  const firstEntry = bodyLines[cursor];
  const hasSummaryLine =
    firstEntry !== undefined && !isNonSummaryLine(firstEntry.text);
  const summaryLineRaw = hasSummaryLine ? firstEntry.text : null;
  const summaryLineNumber = hasSummaryLine ? firstEntry.line : null;
  const summaryLineHasEmphasis =
    summaryLineRaw !== null && emphasisMarkPattern.test(summaryLineRaw);
  if (hasSummaryLine) cursor += 1;

  const blankCount = countLeadingBlankLines(bodyLines, cursor);
  const remainingScan = scanBodyItems(
    bodyLines.slice(cursor + blankCount),
    "chapter-body",
  );
  const claims = remainingScan.items.flatMap((item) =>
    item.kind === "chapter-claim" ? [item] : [],
  );
  const hasSpacingFault =
    hasSummaryLine && remainingScan.items.length > 0 && blankCount !== 1;

  const block: ParsedVolumeBlock = {
    kind: "volume",
    entry,
    sealVerified,
    blockEntry,
    blockEntryOutcome,
    heading,
    headingLine,
    title,
    summaryLineRaw,
    summaryLineNumber,
    summaryLineHasEmphasis,
    hasSpacingFault,
    items: remainingScan.items,
    claims,
  };

  return isValidVolumeBlock(block)
    ? { kind: "ok", block }
    : { kind: "invalid", block };
}
