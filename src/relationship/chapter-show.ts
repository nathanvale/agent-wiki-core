import { z } from "zod";
import type {
  NoteRead,
  NoteSurfaceFactory,
  RecordId,
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../note-surface/rules.ts";
import {
  type StoredBlockVersionsOutcome,
  readStoredBlockVersions,
} from "../shared/item-store/block-read.ts";
import type { StoredBlockEntry } from "../shared/item-store/blocks.ts";
import {
  type StoreRefusalAnswer,
  storeReadRefusalAnswer,
} from "../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { sectionContentLines } from "../shared/rules.ts";
import { textOrder } from "../shared/text/rules.ts";
import {
  noInput,
  stringOption,
  wikiOption,
  wikiStoreReadCommand,
} from "../shared/wiki-command.ts";
import {
  readPlainRecord,
  readPlainStringField,
} from "./chapter-plan/plain/rules.ts";
import { resolveRecordForPlan } from "./plan-prepare.ts";
import { notePrivacyLevelForWiki } from "./privacy/check.ts";
import { parseChapterProvenance } from "./section/provenance/rules.ts";
import {
  chapterClaimsOf,
  parseBlockLines,
  parseRelationshipSection,
} from "./section/rules.ts";
import { chapterKeyOf } from "./section/title/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";
import { hasRepair, refusalLine } from "../shared/refusal-line.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";

const chapterKeySchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const chapterKeyOption = stringOption(
  "--chapter-key",
  "Chapter key (yyyy-mm) of one approved chapter to print from the item store.",
  true,
);

type ChapterShowPlacement = "in-note" | "folded";

type ApprovedChapterView = {
  readonly chapterKey: string;
  readonly heading: string;
  readonly summaryLine: string;
  readonly claims: readonly string[];
  readonly plainText: string;
};

type ChapterShowRefusalReason =
  | "invalid-chapter-key"
  | "unknown-chapter-key"
  | "draft-chapter"
  | "plain-text-missing"
  | "hand-kept-chapter";

type ChapterShowOutcome =
  | {
      readonly kind: "shown";
      readonly placement: ChapterShowPlacement;
      readonly chapter: ApprovedChapterView;
    }
  | {
      readonly kind: "refused";
      readonly reason: ChapterShowRefusalReason;
      readonly message: string;
    };

type ChapterShowCommandOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly families: readonly string[];
  readonly relationship: RelationshipSettings;
  readonly noteSurface: NoteSurfaceFactory;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
};

type ChapterShowData = {
  readonly record: string;
  readonly placement: ChapterShowPlacement;
  readonly chapter: ApprovedChapterView;
};

type ChapterShowAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: ChapterShowData;
    }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer;

function compareEntriesNewestFirst(
  left: StoredBlockEntry,
  right: StoredBlockEntry,
): number {
  if (left.version !== right.version) {
    return right.version - left.version;
  }
  if (left.writtenAt !== right.writtenAt) {
    return textOrder(right.writtenAt, left.writtenAt);
  }
  return textOrder(left.blockKey, right.blockKey);
}

function buildApprovedChapterView(
  chapterKey: string,
  plainText: string,
): ApprovedChapterView {
  const parsed = parseBlockLines(sectionContentLines(plainText), null, false);
  const heading =
    parsed !== null && parsed.kind === "chapter" ? parsed.heading : chapterKey;
  const summaryLine =
    parsed !== null && parsed.kind === "chapter"
      ? (parsed.summaryLineRaw ?? "")
      : "";
  const claims =
    parsed !== null && parsed.kind === "chapter"
      ? chapterClaimsOf(parsed).map((claim) => claim.raw)
      : [];
  return {
    chapterKey,
    heading,
    summaryLine,
    claims,
    plainText,
  };
}

function readApprovedChapter(input: {
  readonly recordId: RecordId;
  readonly rawChapterKey: string;
  readonly entries: readonly StoredBlockEntry[];
  readonly noteChapterState: "draft" | "hand-kept" | "none";
}): ChapterShowOutcome {
  const parsedKey = chapterKeySchema.safeParse(input.rawChapterKey.trim());
  if (!parsedKey.success) {
    return {
      kind: "refused",
      reason: "invalid-chapter-key",
      message: refusalLine({
        problem: `Chapter key "${input.rawChapterKey}" is not a valid chapter key (yyyy-mm).`,
        repair:
          "pass --chapter-key <yyyy-mm> (for example, 2025-07) and run chapter show again.",
      }),
    };
  }
  const chapterKey = parsedKey.data;
  const matching = input.entries
    .filter((entry) => chapterKeyOf(entry.blockKey) === chapterKey)
    .toSorted(compareEntriesNewestFirst);
  const latest = matching[0];
  if (latest !== undefined) {
    const provenance = parseChapterProvenance(latest.fields, false);
    if (!provenance.approved) {
      return {
        kind: "refused",
        reason: "draft-chapter",
        message: refusalLine({
          problem: `Chapter "${chapterKey}" is a draft chapter and has not been approved.`,
          repair: "close and approve the chapter before running chapter show.",
        }),
      };
    }
    if (latest.plainText === null) {
      return {
        kind: "refused",
        reason: "plain-text-missing",
        message: refusalLine({
          problem: `Approved chapter "${chapterKey}" has no stored plain text in the item store (plain-text-missing).`,
          repair:
            "re-apply the chapter or restore the item store before running chapter show.",
        }),
      };
    }
    return {
      kind: "shown",
      placement: latest.state === "left-note" ? "folded" : "in-note",
      chapter: buildApprovedChapterView(chapterKey, latest.plainText),
    };
  }
  if (input.noteChapterState === "draft") {
    return {
      kind: "refused",
      reason: "draft-chapter",
      message: refusalLine({
        problem: `Chapter "${chapterKey}" is a draft chapter and has not been approved.`,
        repair: "close and approve the chapter before running chapter show.",
      }),
    };
  }
  if (input.noteChapterState === "hand-kept") {
    return {
      kind: "refused",
      reason: "hand-kept-chapter",
      message: refusalLine({
        problem: `Chapter "${chapterKey}" is a hand-kept chapter with no approved block entry in the item store.`,
        repair:
          "read it in the note; chapter show prints only command-approved chapters.",
      }),
    };
  }
  return {
    kind: "refused",
    reason: "unknown-chapter-key",
    message: refusalLine({
      problem: `No approved chapter "${chapterKey}" exists for record "${input.recordId}".`,
      repair: "check the chapter key and run chapter show again.",
    }),
  };
}

function noteChapterStateFrom(input: {
  readonly note: NoteRead;
  readonly sectionHeading: string;
  readonly chapterKey: string;
}): "draft" | "hand-kept" | "none" {
  const sectionRead: SectionRead = {
    note: input.note,
    entries: new Map(),
    leftNote: [],
    pending: null,
  };
  const parsed = parseRelationshipSection(sectionRead, input.sectionHeading);
  for (const block of parsed.blocks) {
    if (block.kind !== "chapter" || block.title.key !== input.chapterKey) {
      continue;
    }
    return block.isDraft ? "draft" : "hand-kept";
  }
  return "none";
}

function storeOutcomeToRefusal(
  outcome: Extract<StoredBlockVersionsOutcome, { readonly kind: "refused" }>,
): ChapterShowAnswer {
  const mapped = storeReadRefusalAnswer(outcome);
  if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
    return mapped;
  }
  return { kind: "refused", message: outcome.message };
}

function chapterShowPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = readPlainRecord(envelope.result.data);
  if (data === null) return [];
  const placement = readPlainStringField(data, "placement");
  const chapter = readPlainRecord(data["chapter"]);
  if (placement === null || chapter === null) return [];
  const plainText = readPlainStringField(chapter, "plainText");
  if (plainText === null) return [];
  return [`Placement: ${placement}`, ...plainText.split("\n")];
}

function unavailableRecordMessage(
  recordId: string,
  fault: SurfaceFault,
): string {
  if (hasRepair(fault.repair)) {
    return `Record "${recordId}" could not be read: ${fault.repair}`;
  }
  return refusalLine({
    problem: `Record "${recordId}" could not be read.`,
    repair: `${fault.repair}`,
  });
}

async function runChapterShow(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly rawChapterKey: string;
  readonly options: ChapterShowCommandOptions;
}): Promise<ChapterShowAnswer> {
  const recordId = input.rawRecordId.trim();
  if (recordId === "") {
    return {
      kind: "refused",
      message: refusalLine({
        problem: "Record ID cannot be blank.",
        repair:
          "pass --record a non-empty record_id and run chapter show again.",
      }),
    };
  }
  const parsedKey = chapterKeySchema.safeParse(input.rawChapterKey.trim());
  if (!parsedKey.success) {
    return {
      kind: "refused",
      message: refusalLine({
        problem: `Chapter key "${input.rawChapterKey}" is not a valid chapter key (yyyy-mm).`,
        repair:
          "pass --chapter-key <yyyy-mm> (for example, 2025-07) and run chapter show again.",
      }),
    };
  }
  const access = input.options.sectionAccessFor(input.wikiRoot);
  const recordOutcome = await resolveRecordForPlan(
    access,
    recordId,
    input.options.families,
  );
  if (recordOutcome.kind === "refused") {
    return { kind: "refused", message: recordOutcome.message };
  }
  if (recordOutcome.kind === "unavailable") {
    return {
      kind: "refused",
      message: unavailableRecordMessage(recordId, recordOutcome.fault),
    };
  }
  const noteOutcome = await access.surface.read(
    recordId,
    input.options.relationship.sectionHeading,
  );
  if (noteOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: surfaceRefusalMessage(noteOutcome.fault),
    };
  }
  const privacy = notePrivacyLevelForWiki({
    wikiRoot: input.wikiRoot,
    recordId,
    note: noteOutcome.note,
    relationship: input.options.relationship,
    listedFamily: recordOutcome.listedFamily,
  });
  if (!privacy.ok) {
    return { kind: "refused", message: privacy.message };
  }
  const stored = readStoredBlockVersions({
    cli: input.cli,
    environment: input.options.environment,
    ...(input.options.suite === undefined
      ? {}
      : { suite: input.options.suite }),
    wikiRoot: input.wikiRoot,
    recordId,
    section: input.options.relationship.sectionHeading,
  });
  if (stored.kind === "refused") {
    return storeOutcomeToRefusal(stored);
  }
  const entries = stored.kind === "ok" ? stored.entries : [];
  const hasStoredMatch = entries.some(
    (entry) => chapterKeyOf(entry.blockKey) === parsedKey.data,
  );
  const noteChapterState = hasStoredMatch
    ? "none"
    : noteChapterStateFrom({
        note: noteOutcome.note,
        sectionHeading: input.options.relationship.sectionHeading,
        chapterKey: parsedKey.data,
      });
  const outcome = readApprovedChapter({
    recordId,
    rawChapterKey: parsedKey.data,
    entries,
    noteChapterState,
  });
  if (outcome.kind === "refused") {
    return { kind: "refused", message: outcome.message };
  }
  return {
    kind: "ok",
    message: `Approved chapter ${outcome.chapter.chapterKey} for ${recordId} (${outcome.placement}).`,
    data: {
      record: recordId,
      placement: outcome.placement,
      chapter: outcome.chapter,
    },
  };
}

export function chapterShowFor<const Cli extends string>(
  cli: Cli,
  options: ChapterShowCommandOptions,
) {
  const identity: `${Cli}.chapter.show` = `${cli}.chapter.show`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["chapter", "show"],
      summary:
        "Print one approved chapter from the item store by chapter key without changing the wiki or store.",
      group: "Relationships",
      noteSurface: options.noteSurface,
      plain: chapterShowPlainLines,
    },
    {
      ...noInput,
      options: [wikiOption, recordOption, chapterKeyOption],
    } as const,
    (wikiRoot, parsed) =>
      runChapterShow({
        cli,
        wikiRoot,
        rawRecordId: parsed["--record"],
        rawChapterKey: parsed["--chapter-key"],
        options,
      }),
  );
}
