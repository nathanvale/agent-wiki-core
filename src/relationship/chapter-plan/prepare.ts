import { basename, dirname, resolve } from "node:path";
import { placementOf } from "../../family-table/rules.ts";
import { initialStoreEpoch } from "../../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../../ingestion/batch/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type {
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import { readBoundedUtf8File } from "../../shared/bounded-file.ts";
import { readFamilyTable } from "../../shared/family-table.ts";
import { resolveRequiredItemStore } from "../../shared/item-store/blocks.ts";
import { resolveItemSubjects } from "../../shared/item-store/item-subject.ts";
import type { PeopleListRow } from "../../shared/item-store/people-list.ts";
import { readItemStore } from "../../shared/item-store/read.ts";
import type { ItemStoreContents } from "../../shared/item-store/read.ts";
import type { StoreRefusalInfo } from "../../shared/item-store/store-refusals.ts";
import {
  locatorEligibleStateOf,
  recordLocatorStatesOf,
} from "../../shared/item-store/retractions.ts";
import { localDayOf } from "../../shared/local-day/rules.ts";
import { parseHeaderOutcome } from "../../shared/markdown-sections.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../../shared/record-resolution.ts";
import { sealForSealedText, sealOfBlock } from "../../shared/section-seals.ts";
import {
  logRowRecordMapFromOutcome,
  readWeeklyLog,
  weeklyLogReadFailureText,
} from "../../shared/weekly-log.ts";
import {
  auditChapterDraft,
  type DraftAuditAnswer,
  type DraftAuditWeeklyLog,
} from "../draft-audit/rules.ts";
import {
  formatProvenanceStem,
  type ProvenanceCoverageGap,
} from "../section/provenance/rules.ts";
import { parseRelationshipSection } from "../section/rules.ts";
import { formatSummaryStem } from "../section/summary-line/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { coverageGapsForPlan, evidenceBasisForPlan } from "./evidence-basis.ts";
import type { ChapterPlanEvidenceMix } from "./evidence-mix/rules.ts";
import { selectChapterPlanEvidenceMix } from "./evidence-mix/rules.ts";
import type { ChapterPlanWindow, DanglingLocatorChapter } from "./rules.ts";
import {
  approvedChaptersOf,
  danglingLocatorsFor,
  lastApprovedChapter,
  planChapterWindow,
} from "./rules.ts";

const draftLimitBytes = 4 * 1024 * 1024;

function summaryMaxLengthForWiki(wikiRoot: string): number | null {
  const loaded = readFamilyTable(wikiRoot);
  return loaded.ok ? loaded.table.summaryMaxLength : null;
}

export function effectiveFamilyForSection(
  wikiRoot: string,
  section: SectionRead,
): string | null {
  const rawFamily = section.note.context.headerFields["family"];
  const explicitFamily =
    typeof rawFamily === "string" && rawFamily.trim() !== ""
      ? rawFamily.trim()
      : null;
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) return explicitFamily;
  const placement = placementOf(
    { path: section.note.location.label, family: explicitFamily },
    loaded.table,
  );
  return (
    placement.effectiveFamily?.family ??
    placement.expectedFamily ??
    explicitFamily
  );
}

function noteNameForSection(section: SectionRead): string | null {
  const title = section.note.context.title;
  if (title !== null && title.trim() !== "") return title.trim();
  const label = section.note.location.label.trim();
  if (label === "") return null;
  const fileName = basename(label).replace(/\.md$/i, "");
  const withoutDate = fileName.replace(/^\d{4}-\d{2}-\d{2}-/, "");
  return withoutDate === "" ? null : withoutDate;
}

type StoreReadOutcome =
  | {
      readonly ok: true;
      readonly storeId: string;
      readonly storePath: string;
      readonly storeEpoch: StoreEpoch;
      readonly items: ItemStoreContents["items"];
      readonly coverage: ItemStoreContents["coverage"];
      readonly readThrough: number;
    }
  | {
      readonly ok: false;
      readonly message: string;
      readonly storeRefusal?: StoreRefusalInfo;
    };

export function readItemStoreForPlan(
  cli: string,
  environment: Readonly<Record<string, string | undefined>>,
  wikiRoot: string,
): StoreReadOutcome {
  const resolved = resolveRequiredItemStore({ cli, environment, wikiRoot });
  if (resolved.kind === "refused") {
    return { ok: false, message: resolved.message };
  }
  const stored = readItemStore(resolved.selection);
  if (stored.kind === "refused") {
    return {
      ok: false,
      message: stored.message,
      storeRefusal: stored,
    };
  }
  return {
    ok: true,
    storeId: resolved.selection.storeId,
    storePath: resolved.selection.path,
    storeEpoch:
      stored.kind === "ok" ? stored.value.storeEpoch : initialStoreEpoch,
    items: stored.kind === "ok" ? stored.value.items : [],
    coverage: stored.kind === "ok" ? stored.value.coverage : [],
    readThrough: stored.kind === "ok" ? stored.value.readThrough : 0,
  };
}

type RecordResolutionOutcome =
  | { readonly kind: "ok" }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "unavailable"; readonly fault: SurfaceFault };

export async function resolveRecordForPlan(
  access: SectionAccess,
  recordId: string,
  families: readonly string[],
): Promise<RecordResolutionOutcome> {
  const listed = await filedRecords(access.surface);
  if (!listed.ok) {
    if (listed.fault.kind === "unavailable") {
      return { kind: "unavailable", fault: listed.fault };
    }
    return { kind: "refused", message: surfaceRefusalMessage(listed.fault) };
  }
  const resolution = resolveFiledRecord(listed.filed, recordId);
  if (resolution.kind === "one") return { kind: "ok" };
  if (resolution.kind === "refused") {
    if (resolution.fault.kind === "unavailable") {
      return { kind: "unavailable", fault: resolution.fault };
    }
    return {
      kind: "refused",
      message: surfaceRefusalMessage(resolution.fault),
    };
  }
  if (resolution.kind === "shared") {
    return {
      kind: "refused",
      message: `Record "${recordId}" is shared by more than one filed record. Repair: give each filed record a unique record_id, then run the command again.`,
    };
  }
  const familyList = families.join(", ");
  return {
    kind: "refused",
    message: `Record "${recordId}" was not found among filed records of enabled families (${familyList}). Repair: pass --record the record_id of one filed record in an enabled family and run the command again.`,
  };
}

export function readDraftFile(
  rawDraftPath: string,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly message: string } {
  const trimmed = rawDraftPath.trim();
  const repair = `Repair: pass --draft one regular UTF-8 markdown file of at most ${String(draftLimitBytes)} bytes.`;
  if (trimmed === "") {
    return {
      ok: false,
      message: `Draft path cannot be blank. ${repair}`,
    };
  }
  const absolute = resolve(trimmed);
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    draftLimitBytes,
  );
  if (!read.ok) {
    return {
      ok: false,
      message: `The draft file cannot be read (${read.reason}). ${repair}`,
    };
  }
  return { ok: true, text: read.text };
}

type ChapterPlanProjection = {
  readonly today: string;
  readonly plan: ChapterPlanWindow;
  readonly evidenceMix: ChapterPlanEvidenceMix;
  readonly localGaps: readonly ProvenanceCoverageGap[];
  readonly danglingLocators: readonly DanglingLocatorChapter[];
  readonly evidenceBasis: string;
  readonly summaryStem: string;
  readonly provenanceStem: string;
  readonly heldSourceLocators: ReadonlySet<string>;
};

export function buildChapterPlan(input: {
  readonly section: SectionRead;
  readonly recordId: string;
  readonly now: Date;
  readonly timeZone: string;
  readonly reflectionSource: string;
  readonly relationship: RelationshipSettings;
  readonly sources: IngestionDeclarations["sources"];
  readonly store: Extract<StoreReadOutcome, { readonly ok: true }>;
  readonly peopleListRows: readonly PeopleListRow[];
}): ChapterPlanProjection {
  const parsed = parseRelationshipSection(
    input.section,
    input.relationship.sectionHeading,
    { sealOf: sealOfBlock },
  );
  const approvedChapters = approvedChaptersOf(parsed);
  const latestApproved = lastApprovedChapter(parsed);
  const today = localDayOf(input.now, input.timeZone);
  const plan = planChapterWindow({
    today,
    timeZone: input.timeZone,
    chapterLength: input.relationship.chapterLength ?? "quarterly",
    latestApprovedWindow: latestApproved?.window ?? null,
  });
  const resolvedSubjects = resolveItemSubjects(
    input.store.items,
    input.peopleListRows,
  );
  const resolvedItems: (ItemStoreContents["items"][number] & {
    readonly record: string;
  })[] = [];
  for (const { item, resolution } of resolvedSubjects) {
    switch (resolution.kind) {
      case "named":
      case "linked":
        resolvedItems.push({ ...item, record: resolution.record });
        break;
      case "unlinked":
        break;
      default: {
        const unhandled: never = resolution;
        void unhandled;
      }
    }
  }
  const recordLocatorStates = recordLocatorStatesOf(
    resolvedItems,
    input.recordId,
  );
  const heldSourceLocators = new Set<string>();
  for (const locator of recordLocatorStates.keys()) {
    if (locatorEligibleStateOf(recordLocatorStates, locator) === "eligible") {
      heldSourceLocators.add(locator);
    }
  }
  const eligibleItems = resolvedItems.filter(
    (item) => item.eligibility === "eligible",
  );
  const danglingLocators = danglingLocatorsFor(parsed, heldSourceLocators);
  const selectedEvidence = selectChapterPlanEvidenceMix({
    items: eligibleItems,
    recordId: input.recordId,
    window: plan.window,
    timeZone: input.timeZone,
    cutoffMilliseconds: input.now.getTime(),
    sources: input.sources,
    writtenSources: input.relationship.writtenSources,
    reflectionSource: input.reflectionSource,
    latestApprovedReadThrough: latestApproved?.readThrough ?? null,
    approvedChapters,
    chapterLength: plan.chapterLength,
  });
  const gaps = coverageGapsForPlan({
    coverage: input.store.coverage,
    sources: input.sources,
    reflectionSource: input.reflectionSource,
    recordId: input.recordId,
    peopleListRows: input.peopleListRows,
    window: plan.window,
    today,
  });
  const evidenceBasis = evidenceBasisForPlan({
    storeId: input.store.storeId,
    storeEpoch: input.store.storeEpoch,
    recordId: input.recordId,
    window: plan.window,
    readThrough: input.store.readThrough,
    sources: input.sources,
    reflectionSource: input.reflectionSource,
    writtenSources: input.relationship.writtenSources,
    basisItems: selectedEvidence.basisItems,
    instantGaps: gaps.instantGaps,
  });
  const summaryStem = formatSummaryStem({
    firstLocalDate: plan.window.firstLocalDate,
    lastLocalDate: plan.window.lastLocalDate,
    soFar: !plan.due,
    counted: selectedEvidence.evidenceMix.counted,
    gapCount: gaps.localGaps.length,
  });
  const provenanceStem = formatProvenanceStem({
    window: plan.window,
    skippedSpan: plan.skippedSpan,
    counted: selectedEvidence.evidenceMix.counted,
    writtenEpisodes: selectedEvidence.evidenceMix.contactEpisodes.written,
    otherEpisodes: selectedEvidence.evidenceMix.contactEpisodes.other,
    reflections: selectedEvidence.reflectionCount,
    rememberedLater: selectedEvidence.rememberedLaterCount,
    coverageGaps: gaps.localGaps,
    readThrough: input.store.readThrough,
    evidenceBasis,
  });
  return {
    today,
    plan,
    evidenceMix: selectedEvidence.evidenceMix,
    localGaps: gaps.localGaps,
    danglingLocators,
    evidenceBasis,
    summaryStem,
    provenanceStem,
    heldSourceLocators,
  };
}

function draftAuditWeeklyLogFor(wikiRoot: string): DraftAuditWeeklyLog {
  const outcome = readWeeklyLog(wikiRoot);
  switch (outcome.kind) {
    case "no-folder":
      return { kind: "ready", logRowRecords: new Map() };
    case "valid":
      return {
        kind: "ready",
        logRowRecords: logRowRecordMapFromOutcome(outcome),
      };
    case "invalid": {
      const first = outcome.findings[0];
      return {
        kind: "invalid",
        detail: `Weekly log is invalid (${first.detail}). Repair: fix the weekly-log finding and run \`family check\` before approving this draft.`,
      };
    }
    case "unreadable":
      return {
        kind: "unreadable",
        detail: weeklyLogReadFailureText(outcome.failure),
      };
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export function auditDraftForPlan(input: {
  readonly wikiRoot: string;
  readonly draftText: string;
  readonly section: SectionRead;
  readonly projection: ChapterPlanProjection;
  readonly relationship: RelationshipSettings;
  readonly sources: IngestionDeclarations["sources"];
}): DraftAuditAnswer {
  return auditChapterDraft({
    draftText: input.draftText,
    section: input.section,
    plan: input.projection.plan,
    summaryStem: input.projection.summaryStem,
    provenanceStem: input.projection.provenanceStem,
    today: input.projection.today,
    relationship: input.relationship,
    declaredSources: new Set(Object.keys(input.sources)),
    heldSourceLocators: input.projection.heldSourceLocators,
    weeklyLog: draftAuditWeeklyLogFor(input.wikiRoot),
    summaryMaxLength: summaryMaxLengthForWiki(input.wikiRoot),
    isPersonRecord:
      effectiveFamilyForSection(input.wikiRoot, input.section) === "person",
    noteName: noteNameForSection(input.section),
    parseHeader: parseHeaderOutcome,
    sealOf: sealOfBlock,
    sealForText: sealForSealedText,
  });
}
