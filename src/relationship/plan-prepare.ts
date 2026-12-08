import { basename, dirname, resolve } from "node:path";
import type { IngestionDeclarations } from "../ingestion/rules.ts";
import { initialStoreEpoch } from "../ingestion/batch/retractions/rules.ts";
import type { StoreEpoch } from "../ingestion/batch/rules.ts";
import type {
  NoteSurfaceFactory,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionHeading,
  SectionRead,
  SectionReadOutcome,
  SurfaceFault,
} from "../note-surface/rules.ts";
import { readBoundedUtf8File } from "../shared/bounded-file.ts";
import type { DeclaredCalendar } from "../shared/calendar/rules.ts";
import { resolveRequiredItemStore } from "../shared/item-store/blocks.ts";
import { resolveItemSubjects } from "../shared/item-store/item-subject.ts";
import {
  type PeopleListRow,
  readPeopleList,
} from "../shared/item-store/people-list.ts";
import {
  type ItemStoreContents,
  readItemStore,
} from "../shared/item-store/read.ts";
import {
  locatorEligibleStateOf,
  recordLocatorStatesOf,
} from "../shared/item-store/retractions.ts";
import {
  type StoreRefusalAnswer,
  type StoreRefusalInfo,
  storeReadRefusalAnswer,
  storeRefusalFromFault,
} from "../shared/item-store/store-refusals.ts";
import { type LocalDay, localDayOf } from "../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";
import { sealOfBlock } from "../shared/section-seals.ts";
import {
  type ChapterPlanWindow,
  approvedChaptersOf,
  lastApprovedChapter,
  planChapterWindow,
} from "./chapter-plan/rules.ts";
import { parseRelationshipSection } from "./section/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";

const draftLimitBytes = 4 * 1024 * 1024;

type RelationshipPlanDraftMode =
  | { readonly kind: "plan-only" }
  | {
      readonly kind: "audit-draft";
      readonly draftPath: string;
      readonly rejectBom?: true;
    };

export type RelationshipPlanCommandOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly sources: IngestionDeclarations["sources"];
  readonly families: readonly string[];
  readonly relationship: RelationshipSettings;
  readonly calendar: DeclaredCalendar;
  readonly noteSurface: NoteSurfaceFactory;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
  readonly readSection: (
    access: SectionAccess,
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
  ) => Promise<SectionReadOutcome>;
};

type RelationshipPlanRequest = Pick<
  RelationshipPlanCommandOptions,
  | "environment"
  | "families"
  | "relationship"
  | "sectionAccessFor"
  | "readSection"
> & {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly draftMode: RelationshipPlanDraftMode;
  readonly calendar: Pick<DeclaredCalendar, "timeZone" | "read">;
};

type LoadedPlanStore = {
  readonly storeId: string;
  readonly storePath: string;
  readonly storeEpoch: StoreEpoch;
  readonly items: ItemStoreContents["items"];
  readonly coverage: ItemStoreContents["coverage"];
  readonly readThrough: number;
};

type ResolvedStoredItem = ItemStoreContents["items"][number] & {
  readonly record: string;
};

type FiledRecords = Extract<
  Awaited<ReturnType<typeof filedRecords>>,
  { readonly ok: true }
>["filed"];
type ParsedSection = ReturnType<typeof parseRelationshipSection>;
type ApprovedChapters = ReturnType<typeof approvedChaptersOf>;
type LatestApprovedChapter = ReturnType<typeof lastApprovedChapter>;

export type RelationshipPlanContext = {
  readonly recordId: RecordId;
  readonly draftText?: string;
  readonly access: SectionAccess;
  readonly filed: FiledRecords;
  readonly section: SectionRead;
  readonly parsedSection: ParsedSection;
  readonly approvedChapters: ApprovedChapters;
  readonly latestApproved: LatestApprovedChapter;
  readonly now: Date;
  readonly today: LocalDay;
  readonly timeZone: string;
  readonly reflectionSource: string;
  readonly store: LoadedPlanStore;
  readonly peopleListRows: readonly PeopleListRow[];
  readonly eligibleItems: readonly ResolvedStoredItem[];
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly plan: ChapterPlanWindow;
};

type RelationshipPlanContextOutcome =
  | { readonly kind: "ok"; readonly context: RelationshipPlanContext }
  | { readonly kind: "precondition"; readonly message: string }
  | { readonly kind: "surface-fault"; readonly fault: SurfaceFault }
  | StoreRefusalAnswer;

type StoreReadOutcome =
  | ({ readonly ok: true } & LoadedPlanStore)
  | {
      readonly ok: false;
      readonly message: string;
      readonly storeRefusal?: StoreRefusalInfo;
    };

function readItemStoreForPlan(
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
    return { ok: false, message: stored.message, storeRefusal: stored };
  }
  const value = stored.kind === "ok" ? stored.value : null;
  return {
    ok: true,
    storeId: resolved.selection.storeId,
    storePath: resolved.selection.path,
    storeEpoch: value?.storeEpoch ?? initialStoreEpoch,
    items: value?.items ?? [],
    coverage: value?.coverage ?? [],
    readThrough: value?.readThrough ?? 0,
  };
}

function readDraftFile(
  rawDraftPath: string,
  rejectBom: true | undefined,
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly message: string } {
  const trimmed = rawDraftPath.trim();
  const repair = `Repair: pass --draft one regular UTF-8 file of at most ${String(draftLimitBytes)} bytes.`;
  if (trimmed === "") {
    return { ok: false, message: `Draft path cannot be blank. ${repair}` };
  }
  const absolute = resolve(trimmed);
  const read = readBoundedUtf8File(
    dirname(absolute),
    basename(absolute),
    draftLimitBytes,
    rejectBom === true ? { rejectBom: true } : undefined,
  );
  if (!read.ok) {
    const message =
      read.reason === "utf8-bom"
        ? "The draft file starts with a UTF-8 BOM. Repair: save the draft file as UTF-8 without a BOM and run the command again."
        : `The draft file cannot be read (${read.reason}). ${repair}`;
    return { ok: false, message };
  }
  return { ok: true, text: read.text };
}

type RecordResolutionOutcome =
  | { readonly kind: "ok"; readonly filed: FiledRecords }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "unavailable"; readonly fault: SurfaceFault };

function surfaceRecordFault(fault: SurfaceFault): RecordResolutionOutcome {
  return fault.kind === "unavailable"
    ? { kind: "unavailable", fault }
    : { kind: "refused", message: surfaceRefusalMessage(fault) };
}

export async function resolveRecordForPlan(
  access: SectionAccess,
  recordId: string,
  families: readonly string[],
): Promise<RecordResolutionOutcome> {
  const listed = await filedRecords(access.surface);
  if (!listed.ok) return surfaceRecordFault(listed.fault);
  const resolution = resolveFiledRecord(listed.filed, recordId);
  if (resolution.kind === "one") return { kind: "ok", filed: listed.filed };
  if (resolution.kind === "refused") {
    return surfaceRecordFault(resolution.fault);
  }
  const message =
    resolution.kind === "shared"
      ? `Record "${recordId}" is shared by more than one filed record. Repair: give each filed record a unique record_id, then run the command again.`
      : `Record "${recordId}" was not found among filed records of enabled families (${families.join(", ")}). Repair: pass --record the record_id of one filed record in an enabled family and run the command again.`;
  return { kind: "refused", message };
}

function mapStoreRefusal(
  storeRefusal: StoreRefusalInfo | undefined,
  fallbackMessage: string,
): Extract<
  RelationshipPlanContextOutcome,
  { readonly kind: "precondition" | "erasure-pending" | "below-floor" }
> {
  if (storeRefusal !== undefined) {
    const mapped = storeReadRefusalAnswer(storeRefusal);
    if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
      return mapped;
    }
  }
  return { kind: "precondition", message: fallbackMessage };
}

function resolveItemsAndHeldLocators(
  items: ItemStoreContents["items"],
  peopleListRows: readonly PeopleListRow[],
  recordId: RecordId,
): {
  readonly eligibleItems: readonly ResolvedStoredItem[];
  readonly heldSourceLocators: ReadonlySet<string>;
} {
  const resolvedItems: ResolvedStoredItem[] = [];
  for (const { item, resolution } of resolveItemSubjects(
    items,
    peopleListRows,
  )) {
    if (resolution.kind === "named" || resolution.kind === "linked") {
      resolvedItems.push({ ...item, record: resolution.record });
    }
  }
  const locatorStates = recordLocatorStatesOf(resolvedItems, recordId);
  const heldSourceLocators = new Set<string>();
  for (const locator of locatorStates.keys()) {
    if (locatorEligibleStateOf(locatorStates, locator) === "eligible") {
      heldSourceLocators.add(locator);
    }
  }
  return {
    eligibleItems: resolvedItems.filter(
      (item) => item.eligibility === "eligible",
    ),
    heldSourceLocators,
  };
}

type ValidatedPlanInputs = {
  readonly recordId: RecordId;
  readonly draftText?: string;
  readonly reflectionSource: string;
  readonly now: Date;
  readonly timeZone: string;
  readonly store: LoadedPlanStore;
  readonly peopleListRows: readonly PeopleListRow[];
};

type PlanInputFailure = {
  readonly ok: false;
  readonly outcome: Exclude<
    RelationshipPlanContextOutcome,
    { readonly kind: "ok" }
  >;
};

function preconditionFailure(message: string): PlanInputFailure {
  return { ok: false, outcome: { kind: "precondition", message } };
}

function validateRequestHead(request: RelationshipPlanRequest):
  | {
      readonly ok: true;
      readonly recordId: RecordId;
      readonly draftText?: string;
      readonly reflectionSource: string;
      readonly now: Date;
    }
  | PlanInputFailure {
  const recordId = request.rawRecordId.trim();
  if (recordId === "") {
    return preconditionFailure(
      "Record ID cannot be blank. Repair: pass --record a non-empty record_id and run the command again.",
    );
  }
  let draftText: string | undefined;
  if (request.draftMode.kind === "audit-draft") {
    const draftRead = readDraftFile(
      request.draftMode.draftPath,
      request.draftMode.rejectBom,
    );
    if (!draftRead.ok) return preconditionFailure(draftRead.message);
    draftText = draftRead.text;
  }
  const reflectionSource = request.relationship.reflectionSource;
  if (reflectionSource === undefined) {
    return preconditionFailure(
      "Relationship reflectionSource is missing. Repair: set relationship.reflectionSource and run the command again.",
    );
  }
  const clockOutcome = request.calendar.read();
  if (!clockOutcome.ok) return preconditionFailure(clockOutcome.message);
  return {
    ok: true,
    recordId,
    ...(draftText === undefined ? {} : { draftText }),
    reflectionSource,
    now: clockOutcome.instant,
  };
}

function validatePlanInputs(
  request: RelationshipPlanRequest,
):
  | { readonly ok: true; readonly value: ValidatedPlanInputs }
  | PlanInputFailure {
  const head = validateRequestHead(request);
  if (!head.ok) return head;
  const storeOutcome = readItemStoreForPlan(
    request.cli,
    request.environment,
    request.wikiRoot,
  );
  if (!storeOutcome.ok) {
    return {
      ok: false,
      outcome: mapStoreRefusal(storeOutcome.storeRefusal, storeOutcome.message),
    };
  }
  const peopleListOutcome = readPeopleList(request.wikiRoot);
  if (!peopleListOutcome.ok) {
    return preconditionFailure(peopleListOutcome.message);
  }
  return {
    ok: true,
    value: {
      recordId: head.recordId,
      ...(head.draftText === undefined ? {} : { draftText: head.draftText }),
      reflectionSource: head.reflectionSource,
      now: head.now,
      timeZone: request.calendar.timeZone,
      store: storeOutcome,
      peopleListRows: peopleListOutcome.rows,
    },
  };
}

function buildPlanContext(input: {
  readonly inputs: ValidatedPlanInputs;
  readonly access: SectionAccess;
  readonly filed: FiledRecords;
  readonly section: SectionRead;
  readonly relationship: RelationshipSettings;
}): RelationshipPlanContext {
  const { inputs, access, filed, section, relationship } = input;
  const parsedSection = parseRelationshipSection(
    section,
    relationship.sectionHeading,
    { sealOf: sealOfBlock },
  );
  const approvedChapters = approvedChaptersOf(parsedSection);
  const latestApproved = lastApprovedChapter(parsedSection);
  const today = localDayOf(inputs.now, inputs.timeZone);
  const plan = planChapterWindow({
    today,
    timeZone: inputs.timeZone,
    chapterLength: relationship.chapterLength ?? "quarterly",
    latestApprovedWindow: latestApproved?.window ?? null,
  });
  const { eligibleItems, heldSourceLocators } = resolveItemsAndHeldLocators(
    inputs.store.items,
    inputs.peopleListRows,
    inputs.recordId,
  );
  return {
    recordId: inputs.recordId,
    ...(inputs.draftText === undefined ? {} : { draftText: inputs.draftText }),
    access,
    filed,
    section,
    parsedSection,
    approvedChapters,
    latestApproved,
    now: inputs.now,
    today,
    timeZone: inputs.timeZone,
    reflectionSource: inputs.reflectionSource,
    store: inputs.store,
    peopleListRows: inputs.peopleListRows,
    eligibleItems,
    heldSourceLocators,
    plan,
  };
}

export async function prepareRelationshipPlanContext(
  request: RelationshipPlanRequest,
): Promise<RelationshipPlanContextOutcome> {
  const validated = validatePlanInputs(request);
  if (!validated.ok) return validated.outcome;
  const inputs = validated.value;
  const access = request.sectionAccessFor(request.wikiRoot);
  const recordOutcome = await resolveRecordForPlan(
    access,
    inputs.recordId,
    request.families,
  );
  if (recordOutcome.kind === "refused") {
    return { kind: "precondition", message: recordOutcome.message };
  }
  if (recordOutcome.kind === "unavailable") {
    return { kind: "surface-fault", fault: recordOutcome.fault };
  }
  const sectionOutcome = await request.readSection(
    access,
    inputs.recordId,
    request.relationship.sectionHeading,
  );
  if (sectionOutcome.kind === "refused") {
    const storeRefusal = storeRefusalFromFault(sectionOutcome.fault);
    if (storeRefusal !== null) {
      return mapStoreRefusal(
        storeRefusal,
        surfaceRefusalMessage(sectionOutcome.fault),
      );
    }
    return { kind: "surface-fault", fault: sectionOutcome.fault };
  }
  return {
    kind: "ok",
    context: buildPlanContext({
      inputs,
      access,
      filed: recordOutcome.filed,
      section: sectionOutcome.section,
      relationship: request.relationship,
    }),
  };
}

export async function preparePlanCommandContext(
  request: RelationshipPlanRequest,
): Promise<
  | { readonly kind: "ok"; readonly context: RelationshipPlanContext }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer
> {
  const prepared = await prepareRelationshipPlanContext(request);
  switch (prepared.kind) {
    case "ok":
    case "erasure-pending":
    case "below-floor":
      return prepared;
    case "precondition":
      return { kind: "refused", message: prepared.message };
    case "surface-fault":
      return {
        kind: "refused",
        message: surfaceRefusalMessage(prepared.fault),
      };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}
