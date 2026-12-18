import type {
  BlockEntry,
  BlockKey,
  ObservedBlock,
} from "../../../note-surface/rules.ts";
import { blockKeyFromHeading } from "../../../note-surface/rules.ts";
import { type LocalDay, localDayOf } from "../../../shared/local-day/rules.ts";
import { sectionContentLines } from "../../../shared/rules.ts";
import type { EvidenceEntry } from "../../section/claim-evidence/rules.ts";
import {
  type ParsedBriefBlock,
  type ParsedChapterBlock,
  type ParsedRelationshipBlock,
  type ParsedRelationshipSection,
  chapterClaimsOf,
  parseBlockLines,
} from "../../section/rules.ts";
import { chapterKeyOf } from "../../section/title/rules.ts";
import {
  type BlockProvenanceFields,
  extractRecalledIdeas,
  provenanceFieldsForVolume,
  provenanceFieldsFrom,
} from "../provenance/rules.ts";
import type { ParsedClaimAddress } from "../reference/rules.ts";
import {
  type EvidenceResolutionContext,
  type EvidenceStoredBlock,
  type ResolvedClaim,
  latestStoredBlockOrder,
  resolveEvidenceEntry,
} from "../resolve/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export type EvidenceShowBlock =
  | {
      readonly kind: "recorded";
      readonly recorded: true;
      readonly heading: string;
      readonly seal: string;
      readonly writtenDay: LocalDay;
      readonly sealMatches: boolean;
      readonly draft: boolean;
      readonly provenance: BlockProvenanceFields;
      readonly claims: readonly ResolvedClaim[];
      readonly recalledIdeas?: readonly string[];
    }
  | {
      readonly kind: "unrecorded";
      readonly recorded: false;
      readonly heading: string;
    };

type ClaimLineWithEvidence = {
  readonly position: number;
  readonly line: string;
  readonly entries: readonly EvidenceEntry[];
};

function briefLinesOf(block: ParsedBriefBlock): readonly string[] {
  return block.items.flatMap((item) =>
    item.kind === "brief-line" ? [item.raw] : [],
  );
}

function claimLinesWithEvidenceForBlock(
  block: ParsedRelationshipBlock,
): readonly ClaimLineWithEvidence[] {
  switch (block.kind) {
    case "chapter": {
      const claimEvidence = block.provenance?.claimEvidence ?? null;
      return chapterClaimsOf(block).map((claim, index) => ({
        position: index + 1,
        line: claim.raw,
        entries: claimEvidence?.get(index + 1) ?? [],
      }));
    }
    case "brief": {
      const claimEvidence = block.provenance?.claimEvidence ?? null;
      return briefLinesOf(block).map((line, index) => ({
        position: index + 1,
        line,
        entries: claimEvidence?.get(index + 1) ?? [],
      }));
    }
    case "coming-up": {
      const claimEvidence = block.provenance?.claimEvidence ?? null;
      return block.rows.map((row) => ({
        position: row.position,
        line: row.raw,
        entries: claimEvidence?.get(row.position) ?? [],
      }));
    }
    case "volume": {
      const claimEvidence = block.blockEntry?.claimEvidence ?? null;
      return block.claims.map((claim, index) => ({
        position: index + 1,
        line: claim.raw,
        entries: claimEvidence?.get(index + 1) ?? [],
      }));
    }
    case "standing-facts":
    case "plans":
    case "superseded-facts":
    case "unknown":
    case "loose":
      return [];
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}

export function evidenceEntriesForBlock(
  block: ParsedRelationshipBlock,
): readonly (readonly EvidenceEntry[])[] {
  return claimLinesWithEvidenceForBlock(block).map((claim) => claim.entries);
}

export function sealStatusByKey(
  observedBlocks: readonly ObservedBlock[],
  entriesByKey: ReadonlyMap<BlockKey, BlockEntry>,
  sealOf: (block: ObservedBlock) => string | null,
): ReadonlyMap<BlockKey, boolean> {
  const result = new Map<BlockKey, boolean>();
  for (const observed of observedBlocks) {
    const entry = entriesByKey.get(observed.key);
    if (entry === undefined) continue;
    result.set(observed.key, sealOf(observed) === entry.seal);
  }
  return result;
}

function resolveClaimsForBlock(
  block: ParsedRelationshipBlock,
  context: EvidenceResolutionContext,
): readonly ResolvedClaim[] {
  return claimLinesWithEvidenceForBlock(block).map((claim) => ({
    position: claim.position,
    line: claim.line,
    entries: claim.entries.map((entry) => resolveEvidenceEntry(entry, context)),
  }));
}

function buildRecordedBlock(input: {
  readonly heading: string;
  readonly entry: BlockEntry;
  readonly sealMatches: boolean;
  readonly draft: boolean;
  readonly provenance: BlockProvenanceFields;
  readonly claims: readonly ResolvedClaim[];
  readonly timeZone: string;
  readonly recalledIdeas?: readonly string[];
}): EvidenceShowBlock {
  return {
    kind: "recorded",
    recorded: true,
    heading: input.heading,
    seal: input.entry.seal,
    writtenDay: localDayOf(new Date(input.entry.writtenAt), input.timeZone),
    sealMatches: input.sealMatches,
    draft: input.draft,
    provenance: input.provenance,
    claims: input.claims,
    ...(input.recalledIdeas === undefined
      ? {}
      : { recalledIdeas: input.recalledIdeas }),
  };
}

export function buildEvidenceShowBlock(input: {
  readonly block: ParsedRelationshipBlock;
  readonly sealMatchesByKey: ReadonlyMap<BlockKey, boolean>;
  readonly context: EvidenceResolutionContext;
}): EvidenceShowBlock {
  const { block, sealMatchesByKey, context } = input;
  switch (block.kind) {
    case "loose":
      return { kind: "unrecorded", recorded: false, heading: "(unheaded)" };
    case "unknown":
      return { kind: "unrecorded", recorded: false, heading: block.heading };
    case "chapter": {
      if (block.entry === null) {
        return { kind: "unrecorded", recorded: false, heading: block.heading };
      }
      const recalledIdeas = extractRecalledIdeas(block.provenance);
      return buildRecordedBlock({
        heading: block.heading,
        entry: block.entry,
        sealMatches: block.sealVerified,
        draft: block.isDraft,
        provenance: provenanceFieldsFrom(block.provenance, {
          isDraft: block.isDraft,
        }),
        claims: resolveClaimsForBlock(block, context),
        timeZone: context.timeZone,
        ...(recalledIdeas === undefined ? {} : { recalledIdeas }),
      });
    }
    case "brief":
    case "coming-up":
      return block.entry === null
        ? { kind: "unrecorded", recorded: false, heading: block.heading }
        : buildRecordedBlock({
            heading: block.heading,
            entry: block.entry,
            sealMatches:
              sealMatchesByKey.get(blockKeyFromHeading(block.heading)) ?? false,
            draft: false,
            provenance: provenanceFieldsFrom(block.provenance, {
              isDraft: false,
            }),
            claims: resolveClaimsForBlock(block, context),
            timeZone: context.timeZone,
          });
    case "volume":
      return block.entry === null
        ? { kind: "unrecorded", recorded: false, heading: block.heading }
        : buildRecordedBlock({
            heading: block.heading,
            entry: block.entry,
            sealMatches: block.sealVerified,
            draft: false,
            provenance: provenanceFieldsForVolume(block),
            claims: resolveClaimsForBlock(block, context),
            timeZone: context.timeZone,
          });
    case "standing-facts":
    case "plans":
    case "superseded-facts":
      return block.entry === null
        ? { kind: "unrecorded", recorded: false, heading: block.heading }
        : buildRecordedBlock({
            heading: block.heading,
            entry: block.entry,
            sealMatches:
              sealMatchesByKey.get(blockKeyFromHeading(block.heading)) ?? false,
            draft: false,
            provenance: {},
            claims: [],
            timeZone: context.timeZone,
          });
    default: {
      const unhandled: never = block;
      return unhandled;
    }
  }
}

export function foldedChapterBlockForKey(
  storedEntries: readonly EvidenceStoredBlock[],
  chapterKey: string,
): ParsedChapterBlock | null {
  const latest = storedEntries
    .filter(
      (entry) =>
        entry.state === "left-note" &&
        entry.plainText !== null &&
        chapterKeyOf(entry.blockKey) === chapterKey,
    )
    .toSorted(latestStoredBlockOrder)[0];
  if (latest === undefined || latest.plainText === null) return null;
  const parsed = parseBlockLines(
    sectionContentLines(latest.plainText),
    {
      seal: latest.seal,
      fields: latest.fields,
      writtenAt: latest.writtenAt,
      route: latest.route,
      version: latest.version,
    },
    true,
  );
  return parsed !== null && parsed.kind === "chapter" ? parsed : null;
}

type ClaimLookupOutcome =
  | {
      readonly ok: true;
      readonly heading: string;
      readonly claim: ClaimLineWithEvidence;
    }
  | { readonly ok: false; readonly message: string };

function locateBriefClaim(
  recordId: string,
  parsedSection: ParsedRelationshipSection,
  parsedAddress: Extract<ParsedClaimAddress, { readonly scope: "brief" }>,
): ClaimLookupOutcome {
  let brief: ParsedBriefBlock | undefined;
  for (const block of parsedSection.blocks) {
    if (block.kind === "brief") {
      brief = block;
      break;
    }
  }
  if (brief === undefined) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Claim address "${parsedAddress.address}" cannot be resolved because record "${recordId}" has no brief block.`,
        repair:
          "check the record's Relationship section and run evidence show again.",
      }),
    };
  }
  const claimEvidence = brief.provenance?.claimEvidence ?? null;
  const line = briefLinesOf(brief)[parsedAddress.position - 1];
  if (
    brief.entry === null ||
    claimEvidence === null ||
    !claimEvidence.has(parsedAddress.position) ||
    line === undefined
  ) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Claim address "${parsedAddress.address}" has no recorded claim evidence in record "${recordId}".`,
        repair:
          "check the claim position with a whole-note evidence show run and try again.",
      }),
    };
  }
  return {
    ok: true,
    heading: brief.heading,
    claim: {
      position: parsedAddress.position,
      line,
      entries: claimEvidence.get(parsedAddress.position) ?? [],
    },
  };
}

function locateChapterClaim(
  recordId: string,
  parsedSection: ParsedRelationshipSection,
  storedEntries: readonly EvidenceStoredBlock[],
  parsedAddress: Extract<ParsedClaimAddress, { readonly scope: "chapter" }>,
): ClaimLookupOutcome {
  const matching = parsedSection.blocks.flatMap((block) =>
    block.kind === "chapter" && block.title.key === parsedAddress.chapterKey
      ? [block]
      : [],
  );
  if (matching.length > 1) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Claim address "${parsedAddress.address}" is ambiguous because ${String(matching.length)} chapters in record "${recordId}" share chapter key "${parsedAddress.chapterKey}".`,
        repair:
          "fix the duplicate chapter key in the note before running evidence show.",
      }),
    };
  }
  const chapter =
    matching[0] ??
    foldedChapterBlockForKey(storedEntries, parsedAddress.chapterKey);
  if (chapter === null) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Claim address "${parsedAddress.address}" cannot be resolved because no chapter "${parsedAddress.chapterKey}" exists for record "${recordId}".`,
        repair: "check the chapter key and run evidence show again.",
      }),
    };
  }
  const claimEvidence = chapter.provenance?.claimEvidence ?? null;
  const claimItem = chapterClaimsOf(chapter)[parsedAddress.position - 1];
  if (
    chapter.entry === null ||
    claimEvidence === null ||
    !claimEvidence.has(parsedAddress.position) ||
    claimItem === undefined
  ) {
    return {
      ok: false,
      message: refusalLine({
        problem: `Claim address "${parsedAddress.address}" has no recorded claim evidence in record "${recordId}".`,
        repair: `check the claim position with evidence show --wiki <root> --record ${recordId} --reference ${parsedAddress.chapterKey} and try again.`,
      }),
    };
  }
  return {
    ok: true,
    heading: chapter.heading,
    claim: {
      position: parsedAddress.position,
      line: claimItem.raw,
      entries: claimEvidence.get(parsedAddress.position) ?? [],
    },
  };
}

export function claimForAddress(input: {
  readonly recordId: string;
  readonly parsedSection: ParsedRelationshipSection;
  readonly storedEntries: readonly EvidenceStoredBlock[];
  readonly parsedAddress: ParsedClaimAddress;
}): ClaimLookupOutcome {
  return input.parsedAddress.scope === "brief"
    ? locateBriefClaim(input.recordId, input.parsedSection, input.parsedAddress)
    : locateChapterClaim(
        input.recordId,
        input.parsedSection,
        input.storedEntries,
        input.parsedAddress,
      );
}
