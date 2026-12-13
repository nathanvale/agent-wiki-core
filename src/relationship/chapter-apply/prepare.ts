import type { stateAddon } from "agent-cli-kernel/addons/state";
import type { Family, FamilyField } from "../../family-table/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type {
  BlockKey,
  NoteSurfaceFactory,
  PreparedSectionPublication,
  PublishSectionOutcome,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionHeading,
  SectionRead,
  SectionReadOutcome,
  SectionWrite,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import type { DeclaredCalendar } from "../../shared/calendar/rules.ts";
import type { StoreRefusalAnswer } from "../../shared/item-store/store-refusals.ts";
import { parseHeaderOutcome } from "../../shared/markdown-sections.ts";
import {
  sealOfBlock,
  type MatchedSectionEntries,
} from "../../shared/section-seals.ts";
import {
  draftSummaryFromHeader,
  parseDraftSection,
} from "../draft-audit/parse/rules.ts";
import { isHeaderFieldInvalidFinding } from "../draft-audit/rules.ts";
import type { DraftAuditAnswer } from "../draft-audit/rules.ts";
import {
  type RelationshipPlanContext,
  prepareRelationshipPlanContext,
  resolveRecordForPlan,
} from "../plan-prepare.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import {
  auditDraftForApply,
  hasBlockingSealFindings,
  prepareGeneratedBlocksPlan,
} from "./generated/prepare.ts";
import {
  type FormatFindingLine,
  type ViewFinding,
  buildMinuteOf,
  hasDraftGeneratedBlock,
  sectionWithoutGeneratedBlocks,
  withGeneratedBlocksPlan,
} from "./generated/rules.ts";
import { findingsRefusalText } from "./plain/rules.ts";
import { archetypeFieldMapOf } from "./read-back.ts";
import type { ChapterRepairSectionPlan } from "./repair/rules.ts";
import { isDraftLanded, planChapterApplySection } from "./rules.ts";
import type { ChapterApplySectionPlan } from "./rules.ts";
import { surfaceFaultOutcome, unchangedApplyOutcome } from "./settle.ts";

type SealFindingView = {
  readonly path: string;
  readonly check: "seal";
  readonly kind: "seal-broken" | "seal-missing";
  readonly detail: string;
};

type StateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction"
>;

export type ChapterApplyCommandOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly sources: IngestionDeclarations["sources"];
  readonly families: readonly string[];
  readonly state: StateHandle;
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
  readonly publishSection: (
    access: SectionAccess,
    write: SectionWrite,
  ) => PublishSectionOutcome;
  readonly matchedEntriesOf: (
    section: SectionRead,
  ) => MatchedSectionEntries | null;
  readonly formatSectionFindingLine: FormatFindingLine;
  readonly sealFindingsFor: (
    note: SectionRead["note"],
    matched: MatchedSectionEntries["matched"],
    missing: MatchedSectionEntries["missing"],
    options?: { readonly skipGeneratedBlockKeys?: ReadonlySet<BlockKey> },
  ) => readonly SealFindingView[];
};

type ChapterApplyRefusalData =
  | { readonly findings: DraftAuditAnswer["findings"] }
  | { readonly findings: readonly SealFindingView[] }
  | { readonly fault: SurfaceFault };

export type PrepareApplyOutcome =
  | StoreRefusalAnswer
  | { readonly kind: "precondition"; readonly message: string }
  | {
      readonly kind: "unavailable";
      readonly message: string;
      readonly retryAfterMs: number | null;
    }
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly data: ChapterApplyRefusalData;
    }
  | {
      readonly kind: "unchanged";
      readonly mode: "draft" | "repair";
      readonly access: SectionAccess;
      readonly wikiRoot: string;
      readonly recordId: string;
      readonly location: string;
      readonly family: Family | null;
      readonly archetypeFields: ReadonlyMap<string, FamilyField>;
      readonly preservedHandEditedKeys: ReadonlySet<BlockKey>;
      readonly findings: readonly ViewFinding[];
    }
  | {
      readonly kind: "unchanged-settle";
      readonly mode: "draft" | "repair";
      readonly access: SectionAccess;
      readonly wikiRoot: string;
      readonly recordId: string;
      readonly location: string;
      readonly now: Date;
      readonly family: Family | null;
      readonly archetypeFields: ReadonlyMap<string, FamilyField>;
      readonly preservedHandEditedKeys: ReadonlySet<BlockKey>;
      readonly findings: readonly ViewFinding[];
      readonly publication: PreparedSectionPublication;
    }
  | {
      readonly kind: "ready";
      readonly access: SectionAccess;
      readonly wikiRoot: string;
      readonly recordId: string;
      readonly location: string;
      readonly now: Date;
      readonly family: Family | null;
      readonly archetypeFields: ReadonlyMap<string, FamilyField>;
      readonly editPlan: ChapterApplySectionPlan;
      readonly preservedHandEditedKeys: ReadonlySet<BlockKey>;
      readonly findings: readonly ViewFinding[];
      readonly publication: PreparedSectionPublication;
    }
  | {
      readonly kind: "ready-repair";
      readonly access: SectionAccess;
      readonly wikiRoot: string;
      readonly recordId: string;
      readonly location: string;
      readonly now: Date;
      readonly family: Family | null;
      readonly archetypeFields: ReadonlyMap<string, FamilyField>;
      readonly repairPlan: ChapterRepairSectionPlan;
      readonly publication: PreparedSectionPublication;
    };

function declaredFamilyHeaderKeys(
  context: RelationshipPlanContext,
): ReadonlySet<string> | null {
  if (context.effectiveFamily === null) return null;
  return new Set(
    context.effectiveFamily.familyFields.map((field) => field.name),
  );
}

function approvedChapterSealFindings(
  section: SectionRead,
  options: ChapterApplyCommandOptions,
): readonly SealFindingView[] {
  const matched = options.matchedEntriesOf(section);
  if (matched === null) return [];
  const approvedMatched = matched.matched.filter(
    (p) => p.entry.plainText !== null,
  );
  const approvedMissing = matched.missing.filter((e) => e.plainText !== null);
  if (approvedMatched.length === 0 && approvedMissing.length === 0) return [];
  return options.sealFindingsFor(
    section.note,
    approvedMatched,
    approvedMissing,
  );
}

function auditRefusalMessage(findings: DraftAuditAnswer["findings"]): string {
  const first = findings[0];
  const head = `Draft audit refused with ${String(findings.length)} finding${findings.length === 1 ? "" : "s"}`;
  const fallback =
    findings.length === 1 &&
    first !== undefined &&
    isHeaderFieldInvalidFinding(first)
      ? first.detail
      : `${head}. Repair: fix every finding in the draft and run chapter apply again.`;
  return findingsRefusalText(head, findings, fallback);
}

type AuditAndPlanApplyInput = {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly context: RelationshipPlanContext;
  readonly draftText: string;
  readonly options: ChapterApplyCommandOptions;
};

type PublishPlannedApplyInput = AuditAndPlanApplyInput & {
  readonly roundedNow: Date;
  readonly editPlan: ChapterApplySectionPlan;
  readonly preservedHandEditedKeys: ReadonlySet<BlockKey>;
  readonly findings: readonly ViewFinding[];
};

function publishPlannedApply(
  input: PublishPlannedApplyInput,
): PrepareApplyOutcome {
  const {
    identity,
    wikiRoot,
    context,
    roundedNow,
    editPlan,
    preservedHandEditedKeys,
    findings,
    options,
  } = input;
  const published = options.publishSection(context.access, {
    base: context.section,
    edit: editPlan.edit,
    headerFields: editPlan.headerFields,
    fields: editPlan.fields,
    privacy: context.noteLevel,
    commandIdentity: identity,
    ...(editPlan.replaceBrokenSealKeys.length === 0
      ? {}
      : { replaceBrokenSealKeys: editPlan.replaceBrokenSealKeys }),
  });
  if (published.kind === "refused") {
    return surfaceFaultOutcome(published.fault);
  }
  return {
    kind: "ready",
    access: context.access,
    wikiRoot,
    recordId: context.recordId,
    location: context.section.note.location.label,
    now: roundedNow,
    family: context.effectiveFamily,
    archetypeFields: archetypeFieldMapOf(context.composedArchetype),
    editPlan,
    preservedHandEditedKeys,
    findings,
    publication: published.publication,
  };
}

async function auditAndPlanApply(
  input: AuditAndPlanApplyInput,
): Promise<PrepareApplyOutcome> {
  const { identity, wikiRoot, context, draftText, options } = input;
  const { access, section } = context;
  const approvedSealFaults = approvedChapterSealFindings(section, options);
  if (approvedSealFaults.length > 0) {
    const label = `${String(approvedSealFaults.length)} finding${approvedSealFaults.length === 1 ? "" : "s"}`;
    return {
      kind: "refused",
      message: findingsRefusalText(
        `Approved chapter seal check refused with ${label}`,
        approvedSealFaults,
        "An approved chapter no longer matches its seal. Repair: run `chapter reopen --record <ID> --reference <yyyy-mm> --from-edit` for an edited chapter, or `chapter apply --repair` for a missing chapter.",
      ),
      data: { findings: approvedSealFaults },
    };
  }
  const parsedDraft = parseDraftSection(
    draftText,
    options.relationship.sectionHeading,
    parseHeaderOutcome,
    { briefHeading: context.briefHeading },
  );
  const draftSummary =
    parsedDraft.kind === "invalid-header"
      ? null
      : draftSummaryFromHeader(parsedDraft.header);
  const declaredHeaderKeys = declaredFamilyHeaderKeys(context);
  const roundedNow = buildMinuteOf(context.now);
  const canPlanGenerated =
    parsedDraft.kind === "ok" &&
    !hasDraftGeneratedBlock(parsedDraft.blocks, context.briefHeading);
  const generatedPlan = canPlanGenerated
    ? await prepareGeneratedBlocksPlan({
        context,
        draftBlocks: parsedDraft.blocks,
        roundedNow,
        options,
      })
    : null;
  const draftLanded =
    parsedDraft.kind === "ok" &&
    generatedPlan !== null &&
    isDraftLanded({
      draftBlocks: parsedDraft.blocks,
      unmarkedDraftCount: parsedDraft.unmarkedBlocks.length,
      draftSummary,
      section: sectionWithoutGeneratedBlocks(section, context.briefHeading),
      sealOf: sealOfBlock,
      hasAnySealFinding: hasBlockingSealFindings(
        section,
        options,
        generatedPlan.preservedHandEditedKeys,
      ),
      declaredHeaderKeys,
    });
  if (draftLanded && !generatedPlan.needsWrite) {
    return unchangedApplyOutcome({
      mode: "draft",
      identity,
      wikiRoot,
      access,
      section,
      recordId: context.recordId,
      now: roundedNow,
      privacy: context.noteLevel,
      family: context.effectiveFamily,
      archetypeFields: archetypeFieldMapOf(context.composedArchetype),
      preservedHandEditedKeys: generatedPlan.preservedHandEditedKeys,
      findings: generatedPlan.findings,
      options,
    });
  }
  if (!draftLanded) {
    const audit = await auditDraftForApply(input);
    if (audit.findings.length > 0) {
      return {
        kind: "refused",
        message: auditRefusalMessage(audit.findings),
        data: { findings: audit.findings },
      };
    }
  }
  if (parsedDraft.kind !== "ok" || generatedPlan === null) {
    return {
      kind: "refused",
      message: auditRefusalMessage([]),
      data: { findings: [] },
    };
  }
  const rawEditPlan = planChapterApplySection({
    draftBlocks: parsedDraft.blocks,
    draftSummary,
    section,
    today: context.today,
    sealOf: sealOfBlock,
    declaredHeaderKeys,
  });
  return publishPlannedApply({
    identity,
    wikiRoot,
    context,
    draftText,
    roundedNow,
    editPlan: withGeneratedBlocksPlan(rawEditPlan, generatedPlan),
    preservedHandEditedKeys: generatedPlan.preservedHandEditedKeys,
    findings: generatedPlan.findings,
    options,
  });
}

export async function readSectionForApply(
  wikiRoot: string,
  recordId: string,
  options: ChapterApplyCommandOptions,
): Promise<
  | {
      readonly ok: true;
      readonly access: SectionAccess;
      readonly section: SectionRead;
      readonly listedFamily: string;
    }
  | { readonly ok: false; readonly outcome: PrepareApplyOutcome }
> {
  const access = options.sectionAccessFor(wikiRoot);
  const recordOutcome = await resolveRecordForPlan(
    access,
    recordId,
    options.families,
  );
  if (recordOutcome.kind === "refused") {
    return {
      ok: false,
      outcome: { kind: "precondition", message: recordOutcome.message },
    };
  }
  if (recordOutcome.kind === "unavailable") {
    return { ok: false, outcome: surfaceFaultOutcome(recordOutcome.fault) };
  }
  const sectionOutcome = await options.readSection(
    access,
    recordId,
    options.relationship.sectionHeading,
  );
  if (sectionOutcome.kind === "refused") {
    return { ok: false, outcome: surfaceFaultOutcome(sectionOutcome.fault) };
  }
  return {
    ok: true,
    access,
    section: sectionOutcome.section,
    listedFamily: recordOutcome.listedFamily,
  };
}

export async function prepareChapterApply(
  cli: string,
  identity: string,
  wikiRoot: string,
  rawRecordId: string,
  rawDraftPath: string,
  options: ChapterApplyCommandOptions,
): Promise<PrepareApplyOutcome> {
  const prepared = await prepareRelationshipPlanContext({
    cli,
    wikiRoot,
    rawRecordId,
    draftMode: { kind: "audit-draft", draftPath: rawDraftPath },
    environment: options.environment,
    sources: options.sources,
    families: options.families,
    relationship: options.relationship,
    calendar: options.calendar,
    sectionAccessFor: options.sectionAccessFor,
    readSection: options.readSection,
  });
  switch (prepared.kind) {
    case "erasure-pending":
    case "below-floor":
    case "precondition":
      return prepared;
    case "surface-fault":
      return surfaceFaultOutcome(prepared.fault);
    case "weekly-log-problem":
      return {
        kind: "precondition",
        message:
          "Weekly log is invalid. Repair: fix the weekly-log finding and run `family check` before running this command.",
      };
    case "ok":
      return auditAndPlanApply({
        identity,
        wikiRoot,
        context: prepared.context,
        draftText: prepared.context.draftText ?? "",
        options,
      });
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}
