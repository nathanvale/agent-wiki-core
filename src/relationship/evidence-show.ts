import type { PrivacyLevel } from "../note-surface/rules.ts";
import type { StoreRefusalAnswer } from "../shared/item-store/store-refusals.ts";
import {
  noInput,
  stringOption,
  wikiOption,
  wikiStoreReadCommand,
} from "../shared/wiki-command.ts";
import {
  type LinkGuardAnswer,
  type LinkReference,
  checkLinkReferences,
} from "./link-guard/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";
import {
  type EvidenceShowBlock,
  buildEvidenceShowBlock,
  evidenceEntriesForBlock,
  claimForAddress,
  foldedChapterBlockForKey,
} from "./evidence-show/blocks/rules.ts";
import { evidenceShowPlainLines } from "./evidence-show/plain/rules.ts";
import {
  type EvidenceShowCommandOptions,
  type PreparedEvidenceShow,
  prepareEvidenceShowContext,
} from "./evidence-show/prepare.ts";
import {
  type ChapterKey,
  type ClaimAddress,
  type ParsedClaimAddress,
  parseEvidenceShowReference,
} from "./evidence-show/reference/rules.ts";
import {
  type EvidenceResolutionContext,
  type ResolvedClaim,
  type ResolvedEvidenceEntry,
  distinctLinkReferencesOf,
  matchingChaptersForKey,
  resolveEvidenceEntry,
} from "./evidence-show/resolve/rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const referenceOption = stringOption(
  "--reference",
  'Optional reference to inspect: a chapter key (yyyy-mm), a claim address ("claim <yyyy-mm> <n>" or "brief <n>"), or one provenance evidence entry.',
  false,
);

type EvidenceShowData =
  | {
      readonly kind: "whole-note";
      readonly record: string;
      readonly draftLevel: PrivacyLevel;
      readonly blocks: readonly EvidenceShowBlock[];
    }
  | {
      readonly kind: "chapter";
      readonly record: string;
      readonly draftLevel: PrivacyLevel;
      readonly chapterKey: ChapterKey;
      readonly block: EvidenceShowBlock;
    }
  | {
      readonly kind: "claim";
      readonly record: string;
      readonly draftLevel: PrivacyLevel;
      readonly address: ClaimAddress;
      readonly heading: string;
      readonly claim: ResolvedClaim;
    }
  | {
      readonly kind: "entry";
      readonly record: string;
      readonly draftLevel: PrivacyLevel;
      readonly reference: string;
      readonly entry: ResolvedEvidenceEntry;
    };

type EvidenceShowAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: EvidenceShowData;
    }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer;

async function resolveLinksForShow(input: {
  readonly references: readonly LinkReference[];
  readonly recordId: string;
  readonly relationship: RelationshipSettings;
}): Promise<ReadonlyMap<LinkReference, LinkGuardAnswer>> {
  return checkLinkReferences({
    references: input.references,
    citingRecord: input.recordId,
    purpose: "show",
    ...(input.relationship.linkGuard === undefined
      ? {}
      : { guard: input.relationship.linkGuard }),
    ...(input.relationship.linkGuardTimeoutMs === undefined
      ? {}
      : { timeoutMs: input.relationship.linkGuardTimeoutMs }),
  });
}

async function showWholeNote(
  prepared: PreparedEvidenceShow,
  relationship: RelationshipSettings,
): Promise<EvidenceShowAnswer> {
  const linkReferences = distinctLinkReferencesOf(
    prepared.parsedSection.blocks.flatMap((block) =>
      evidenceEntriesForBlock(block),
    ),
  );
  const linkAnswers = await resolveLinksForShow({
    references: linkReferences,
    recordId: prepared.recordId,
    relationship,
  });
  const context: EvidenceResolutionContext = {
    ...prepared.baseContext,
    linkAnswers,
  };
  const blocks = prepared.parsedSection.blocks.map((block) =>
    buildEvidenceShowBlock({
      block,
      sealMatchesByKey: prepared.sealMatchesByKey,
      context,
    }),
  );
  return {
    kind: "ok",
    message: `Evidence for ${prepared.recordId} (${String(blocks.length)} blocks, draftLevel ${prepared.noteLevel}).`,
    data: {
      kind: "whole-note",
      record: prepared.recordId,
      draftLevel: prepared.noteLevel,
      blocks,
    },
  };
}

async function showChapter(
  prepared: PreparedEvidenceShow,
  chapterKey: ChapterKey,
  relationship: RelationshipSettings,
): Promise<EvidenceShowAnswer> {
  const matching = matchingChaptersForKey(prepared.parsedSection, chapterKey);
  if (matching.length > 1) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: `Chapter key "${chapterKey}" is ambiguous because ${String(matching.length)} chapters in record "${prepared.recordId}" share that key.`,
        repair:
          "fix the duplicate chapter key in the note before running evidence show.",
      }),
    };
  }
  const chapter =
    matching[0] ?? foldedChapterBlockForKey(prepared.storedEntries, chapterKey);
  if (chapter === null) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: `No chapter "${chapterKey}" exists for record "${prepared.recordId}".`,
        repair: "check the chapter key and run evidence show again.",
      }),
    };
  }
  const linkAnswers = await resolveLinksForShow({
    references: distinctLinkReferencesOf(evidenceEntriesForBlock(chapter)),
    recordId: prepared.recordId,
    relationship,
  });
  const block = buildEvidenceShowBlock({
    block: chapter,
    sealMatchesByKey: prepared.sealMatchesByKey,
    context: { ...prepared.baseContext, linkAnswers },
  });
  return {
    kind: "ok",
    message: `Evidence for chapter ${chapterKey} of ${prepared.recordId} (draftLevel ${prepared.noteLevel}).`,
    data: {
      kind: "chapter",
      record: prepared.recordId,
      draftLevel: prepared.noteLevel,
      chapterKey,
      block,
    },
  };
}

async function showClaim(
  prepared: PreparedEvidenceShow,
  address: ClaimAddress,
  parsed: ParsedClaimAddress,
  relationship: RelationshipSettings,
): Promise<EvidenceShowAnswer> {
  const located = claimForAddress({
    recordId: prepared.recordId,
    parsedSection: prepared.parsedSection,
    storedEntries: prepared.storedEntries,
    parsedAddress: parsed,
  });
  if (!located.ok) {
    return { kind: "refused", message: located.message };
  }
  const linkAnswers = await resolveLinksForShow({
    references: distinctLinkReferencesOf([located.claim.entries]),
    recordId: prepared.recordId,
    relationship,
  });
  const context: EvidenceResolutionContext = {
    ...prepared.baseContext,
    linkAnswers,
  };
  const claim: ResolvedClaim = {
    position: located.claim.position,
    line: located.claim.line,
    entries: located.claim.entries.map((entry) =>
      resolveEvidenceEntry(entry, context),
    ),
  };
  return {
    kind: "ok",
    message: `Evidence for ${address} of ${prepared.recordId} (draftLevel ${prepared.noteLevel}).`,
    data: {
      kind: "claim",
      record: prepared.recordId,
      draftLevel: prepared.noteLevel,
      address,
      heading: located.heading,
      claim,
    },
  };
}

async function runEvidenceShow(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly rawReference: string | undefined;
  readonly options: EvidenceShowCommandOptions;
}): Promise<EvidenceShowAnswer> {
  const recordId = input.rawRecordId.trim();
  if (recordId === "") {
    return {
      kind: "refused",
      message: refusalLine({
        problem: "Record ID cannot be blank.",
        repair:
          "pass --record a non-empty record_id and run evidence show again.",
      }),
    };
  }
  const targetOutcome = parseEvidenceShowReference(input.rawReference);
  if (!targetOutcome.ok) {
    return { kind: "refused", message: targetOutcome.message };
  }
  const reflectionSource = input.options.relationship.reflectionSource;
  if (reflectionSource === undefined) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: "Relationship reflectionSource is missing.",
        repair:
          "set relationship.reflectionSource and run evidence show again.",
      }),
    };
  }
  const contextOutcome = await prepareEvidenceShowContext({
    cli: input.cli,
    wikiRoot: input.wikiRoot,
    recordId,
    reflectionSource,
    options: input.options,
  });
  if (contextOutcome.kind !== "ok") {
    return contextOutcome;
  }
  const { prepared } = contextOutcome;
  const target = targetOutcome.target;
  switch (target.kind) {
    case "whole-note":
      return showWholeNote(prepared, input.options.relationship);
    case "chapter":
      return showChapter(
        prepared,
        target.chapterKey,
        input.options.relationship,
      );
    case "claim":
      return showClaim(
        prepared,
        target.address,
        target.parsed,
        input.options.relationship,
      );
    case "entry": {
      if (
        target.entry.kind === "chapter" &&
        prepared.baseContext.chaptersByKey.get(target.entry.key)?.kind ===
          "ambiguous"
      ) {
        return {
          kind: "refused",
          message: refusalLine({
            problem: `Chapter reference "${target.entry.raw}" is ambiguous because multiple chapters in record "${prepared.recordId}" share chapter key "${target.entry.key}".`,
            repair:
              "fix the duplicate chapter key before running evidence show.",
          }),
        };
      }
      const linkAnswers = await resolveLinksForShow({
        references: distinctLinkReferencesOf([[target.entry]]),
        recordId: prepared.recordId,
        relationship: input.options.relationship,
      });
      const entry = resolveEvidenceEntry(target.entry, {
        ...prepared.baseContext,
        linkAnswers,
      });
      return {
        kind: "ok",
        message: `Evidence entry ${target.entry.raw} for ${prepared.recordId} (draftLevel ${prepared.noteLevel}).`,
        data: {
          kind: "entry",
          record: prepared.recordId,
          draftLevel: prepared.noteLevel,
          reference: target.entry.raw,
          entry,
        },
      };
    }
    default: {
      const unhandled: never = target;
      return unhandled;
    }
  }
}

export function evidenceShowFor<const Cli extends string>(
  cli: Cli,
  options: EvidenceShowCommandOptions,
) {
  const identity: `${Cli}.evidence.show` = `${cli}.evidence.show`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["evidence", "show"],
      summary:
        "Inspect recorded provenance and resolved evidence for one record or reference without changing the wiki or store.",
      group: "Relationships",
      noteSurface: options.noteSurface,
      plain: evidenceShowPlainLines,
    },
    {
      ...noInput,
      options: [wikiOption, recordOption, referenceOption],
    } as const,
    (wikiRoot, parsed) =>
      runEvidenceShow({
        cli,
        wikiRoot,
        rawRecordId: parsed["--record"],
        rawReference: parsed["--reference"],
        options,
      }),
  );
}
