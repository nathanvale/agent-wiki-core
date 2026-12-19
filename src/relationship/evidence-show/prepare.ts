import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type {
  BlockKey,
  NoteRead,
  NoteSurfaceFactory,
  PrivacyLevel,
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import type { DeclaredCalendar } from "../../shared/calendar/rules.ts";
import {
  type StoredBlockVersionsOutcome,
  readStoredBlockVersions,
} from "../../shared/item-store/block-read.ts";
import type { StoredBlockEntry } from "../../shared/item-store/blocks.ts";
import { scheduledSourcesOf } from "../../shared/item-store/late-item.ts";
import { readPeopleList } from "../../shared/item-store/people-list.ts";
import {
  type StoreRefusalAnswer,
  storeReadRefusalAnswer,
} from "../../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import {
  matchLiveBlocksToEntries,
  sealOfBlock,
} from "../../shared/section-seals.ts";
import { readWeeklyLogForPlan } from "../../shared/weekly-log.ts";
import { briefHeadingContextFor } from "../brief-headings/rules.ts";
import { resolveRecordForPlan } from "../plan-prepare.ts";
import {
  readItemStoreForPlan,
  resolveItemsAndHeldLocators,
} from "../plan-store.ts";
import { notePrivacyLevelForWiki } from "../privacy/check.ts";
import {
  projectLogRowsByPrivacy,
  withheldRowSummaries,
} from "../privacy/rules.ts";
import {
  type ParsedRelationshipSection,
  parseRelationshipSection,
} from "../section/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { sealStatusByKey } from "./blocks/rules.ts";
import {
  type EvidenceResolutionContext,
  indexChapterSummaries,
  indexEligibleRecordItems,
} from "./resolve/rules.ts";
import { hasRepair, refusalLine } from "../../shared/refusal-line.ts";
import type { SuiteFolder } from "../../shared/state-folders.ts";

export type EvidenceShowCommandOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly sources: IngestionDeclarations["sources"];
  readonly families: readonly string[];
  readonly relationship: RelationshipSettings;
  readonly calendar: DeclaredCalendar;
  readonly noteSurface: NoteSurfaceFactory;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
};

export type PreparedEvidenceShow = {
  readonly recordId: string;
  readonly noteLevel: PrivacyLevel;
  readonly parsedSection: ParsedRelationshipSection;
  readonly storedEntries: readonly StoredBlockEntry[];
  readonly sealMatchesByKey: ReadonlyMap<BlockKey, boolean>;
  readonly baseContext: Omit<EvidenceResolutionContext, "linkAnswers">;
};

type PrepareEvidenceShowOutcome =
  | { readonly kind: "ok"; readonly prepared: PreparedEvidenceShow }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer;

function mapStoreRefusal(
  outcome: Extract<StoredBlockVersionsOutcome, { readonly kind: "refused" }>,
): { readonly kind: "refused"; readonly message: string } | StoreRefusalAnswer {
  const mapped = storeReadRefusalAnswer(outcome);
  if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
    return mapped;
  }
  return { kind: "refused", message: outcome.message };
}

function surfaceFaultRefusal(recordId: string, fault: SurfaceFault): string {
  return hasRepair(fault.repair)
    ? `Record "${recordId}" could not be read: ${fault.repair}`
    : refusalLine({
        problem: `Record "${recordId}" could not be read.`,
        repair: `${fault.repair}`,
      });
}

async function readRecordNoteForEvidence(input: {
  readonly wikiRoot: string;
  readonly recordId: string;
  readonly options: EvidenceShowCommandOptions;
}): Promise<
  | {
      readonly kind: "ok";
      readonly note: NoteRead;
      readonly listedFamily: string;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const access = input.options.sectionAccessFor(input.wikiRoot);
  const resolved = await resolveRecordForPlan(
    access,
    input.recordId,
    input.options.families,
  );
  if (resolved.kind === "refused") {
    return { kind: "refused", message: resolved.message };
  }
  if (resolved.kind === "unavailable") {
    return {
      kind: "refused",
      message: surfaceFaultRefusal(input.recordId, resolved.fault),
    };
  }
  const read = await access.surface.read(
    input.recordId,
    input.options.relationship.sectionHeading,
  );
  return read.kind === "refused"
    ? { kind: "refused", message: surfaceRefusalMessage(read.fault) }
    : { kind: "ok", note: read.note, listedFamily: resolved.listedFamily };
}

function readStoreForEvidence(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly recordId: string;
  readonly options: EvidenceShowCommandOptions;
}):
  | {
      readonly kind: "ok";
      readonly storedEntries: readonly StoredBlockEntry[];
      readonly items: ReturnType<typeof readItemStoreForPlan> extends infer R
        ? R extends { readonly ok: true; readonly items: infer Items }
          ? Items
          : never
        : never;
    }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer {
  const storedBlocks = readStoredBlockVersions({
    cli: input.cli,
    environment: input.options.environment,
    ...(input.options.suite === undefined
      ? {}
      : { suite: input.options.suite }),
    wikiRoot: input.wikiRoot,
    recordId: input.recordId,
    section: input.options.relationship.sectionHeading,
  });
  if (storedBlocks.kind === "refused") {
    return mapStoreRefusal(storedBlocks);
  }
  const storedItems = readItemStoreForPlan({
    cli: input.cli,
    environment: input.options.environment,
    ...(input.options.suite === undefined
      ? {}
      : { suite: input.options.suite }),
    wikiRoot: input.wikiRoot,
    scheduledSources: scheduledSourcesOf(input.options.sources),
    readOnly: true,
  });
  if (!storedItems.ok) {
    if (storedItems.storeRefusal !== undefined) {
      const mapped = storeReadRefusalAnswer(storedItems.storeRefusal);
      if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
        return mapped;
      }
    }
    return { kind: "refused", message: storedItems.message };
  }
  return {
    kind: "ok",
    storedEntries: storedBlocks.kind === "ok" ? storedBlocks.entries : [],
    items: storedItems.items,
  };
}

export async function prepareEvidenceShowContext(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly recordId: string;
  readonly reflectionSource: string;
  readonly options: EvidenceShowCommandOptions;
}): Promise<PrepareEvidenceShowOutcome> {
  const peopleListOutcome = readPeopleList(input.wikiRoot);
  if (!peopleListOutcome.ok) {
    return { kind: "refused", message: peopleListOutcome.message };
  }
  const noteOutcome = await readRecordNoteForEvidence(input);
  if (noteOutcome.kind === "refused") {
    return noteOutcome;
  }
  const privacy = notePrivacyLevelForWiki({
    wikiRoot: input.wikiRoot,
    recordId: input.recordId,
    note: noteOutcome.note,
    relationship: input.options.relationship,
    listedFamily: noteOutcome.listedFamily,
  });
  if (!privacy.ok) {
    return { kind: "refused", message: privacy.message };
  }
  const storeOutcome = readStoreForEvidence(input);
  if (storeOutcome.kind !== "ok") {
    return storeOutcome;
  }
  const weeklyLogOutcome = readWeeklyLogForPlan(input.wikiRoot, {
    archetypeTable: privacy.archetypeTable,
  });
  if (!weeklyLogOutcome.ok) {
    return { kind: "refused", message: weeklyLogOutcome.message };
  }
  const matched = matchLiveBlocksToEntries(
    noteOutcome.note.blocks,
    storeOutcome.storedEntries,
  );
  const sectionRead: SectionRead = {
    note: noteOutcome.note,
    entries: matched.entriesByKey,
    leftNote: matched.leftNote,
    pending: null,
  };
  const { activeHeading: briefHeading } = briefHeadingContextFor({
    briefHeadings: input.options.relationship.briefHeadings,
    familyName: privacy.effectiveFamily?.family ?? noteOutcome.listedFamily,
  });
  const parsedSection = parseRelationshipSection(
    sectionRead,
    input.options.relationship.sectionHeading,
    { sealOf: sealOfBlock, briefHeading },
  );
  const sealMatchesByKey = sealStatusByKey(
    noteOutcome.note.blocks,
    matched.entriesByKey,
    sealOfBlock,
  );
  const { eligibleItems } = resolveItemsAndHeldLocators(
    storeOutcome.items,
    peopleListOutcome.rows,
    input.recordId,
  );
  const recordLogRows =
    weeklyLogOutcome.weeklyLog.kind === "valid"
      ? weeklyLogOutcome.weeklyLog.rows.filter(
          (row) => row.record === input.recordId,
        )
      : [];
  const logProjection = projectLogRowsByPrivacy({
    rows: recordLogRows,
    noteLevel: privacy.noteLevel,
  });
  const sourcesWithLocatorScheme = new Set(
    Object.entries(input.options.sources).flatMap(([name, declaration]) =>
      declaration.locator === undefined ? [] : [name],
    ),
  );
  return {
    kind: "ok",
    prepared: {
      recordId: input.recordId,
      noteLevel: privacy.noteLevel,
      parsedSection,
      storedEntries: storeOutcome.storedEntries,
      sealMatchesByKey,
      baseContext: {
        recordId: input.recordId,
        draftLevel: privacy.noteLevel,
        timeZone: input.options.calendar.timeZone,
        reflectionSource: input.reflectionSource,
        sourcesWithLocatorScheme,
        itemsByLocator: indexEligibleRecordItems(eligibleItems, input.recordId),
        chaptersByKey: indexChapterSummaries({
          parsedSection,
          storedEntries: storeOutcome.storedEntries,
        }),
        visibleLogById: new Map(
          logProjection.visible.map((row) => [row.id, row]),
        ),
        withheldLogById: new Map(
          withheldRowSummaries(logProjection).map((row) => [row.id, row]),
        ),
      },
    },
  };
}
