import type { stateAddon } from "agent-cli-kernel/addons/state";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type {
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
import { readFamilyTable } from "../../shared/family-table.ts";
import {
  readPeopleList,
  type PeopleListRow,
} from "../../shared/item-store/people-list.ts";
import { parseHeaderOutcome } from "../../shared/markdown-sections.ts";
import {
  sealOfBlock,
  type MatchedSectionEntries,
} from "../../shared/section-seals.ts";
import {
  auditDraftForPlan,
  buildChapterPlan,
  effectiveFamilyForSection,
  readDraftFile,
  readItemStoreForPlan,
  resolveRecordForPlan,
} from "../chapter-plan/prepare.ts";
import {
  draftSummaryFromHeader,
  parseDraftSection,
} from "../draft-audit/parse/rules.ts";
import { isHeaderFieldInvalidFinding } from "../draft-audit/rules.ts";
import type { DraftAuditAnswer } from "../draft-audit/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { isDraftLanded, planChapterApplySection } from "./rules.ts";
import type { ChapterApplySectionPlan } from "./rules.ts";
import { findingsRefusalText } from "./plain/rules.ts";
import type { ChapterRepairSectionPlan } from "./repair/rules.ts";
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
  readonly sealFindingsFor: (
    note: SectionRead["note"],
    matched: MatchedSectionEntries["matched"],
    missing: MatchedSectionEntries["missing"],
  ) => readonly SealFindingView[];
};

type ChapterApplyRefusalData =
  | { readonly findings: DraftAuditAnswer["findings"] }
  | { readonly findings: readonly SealFindingView[] }
  | { readonly fault: SurfaceFault };

export type PrepareApplyOutcome =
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
    }
  | {
      readonly kind: "unchanged-settle";
      readonly mode: "draft" | "repair";
      readonly access: SectionAccess;
      readonly wikiRoot: string;
      readonly recordId: string;
      readonly location: string;
      readonly now: Date;
      readonly publication: PreparedSectionPublication;
    }
  | {
      readonly kind: "ready";
      readonly access: SectionAccess;
      readonly wikiRoot: string;
      readonly recordId: string;
      readonly location: string;
      readonly now: Date;
      readonly editPlan: ChapterApplySectionPlan;
      readonly publication: PreparedSectionPublication;
    }
  | {
      readonly kind: "ready-repair";
      readonly access: SectionAccess;
      readonly wikiRoot: string;
      readonly recordId: string;
      readonly location: string;
      readonly now: Date;
      readonly repairPlan: ChapterRepairSectionPlan;
      readonly publication: PreparedSectionPublication;
    };

function declaredFamilyHeaderKeys(
  wikiRoot: string,
  section: SectionRead,
): ReadonlySet<string> | null {
  const familyName = effectiveFamilyForSection(wikiRoot, section);
  if (familyName === null) return null;
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) return null;
  const family = loaded.table.families.find(
    (entry) => entry.family === familyName,
  );
  if (family === undefined) return null;
  return new Set(family.familyFields.map((field) => field.name));
}

function approvedChapterSealFindings(
  section: SectionRead,
  options: ChapterApplyCommandOptions,
): readonly SealFindingView[] {
  const matched = options.matchedEntriesOf(section);
  if (matched === null) return [];
  const approvedMatched = matched.matched.filter(
    (pair) => pair.entry.plainText !== null,
  );
  const approvedMissing = matched.missing.filter(
    (entry) => entry.plainText !== null,
  );
  if (approvedMatched.length === 0 && approvedMissing.length === 0) {
    return [];
  }
  return options.sealFindingsFor(
    section.note,
    approvedMatched,
    approvedMissing,
  );
}

type ValidatedApplyInputs = {
  readonly recordId: string;
  readonly draftText: string;
  readonly timeZone: string;
  readonly reflectionSource: string;
  readonly now: Date;
  readonly store: Extract<
    ReturnType<typeof readItemStoreForPlan>,
    { readonly ok: true }
  >;
  readonly peopleListRows: readonly PeopleListRow[];
};

function validateApplyInputs(
  cli: string,
  wikiRoot: string,
  rawRecordId: string,
  rawDraftPath: string,
  options: ChapterApplyCommandOptions,
):
  | { readonly ok: true; readonly value: ValidatedApplyInputs }
  | { readonly ok: false; readonly outcome: PrepareApplyOutcome } {
  const recordId = rawRecordId.trim();
  if (recordId === "") {
    return {
      ok: false,
      outcome: {
        kind: "precondition",
        message:
          "Record ID cannot be blank. Repair: pass --record a non-empty record_id and run the command again.",
      },
    };
  }
  const draftRead = readDraftFile(rawDraftPath);
  if (!draftRead.ok) {
    return {
      ok: false,
      outcome: { kind: "precondition", message: draftRead.message },
    };
  }
  const timeZone = options.calendar.timeZone;
  const reflectionSource = options.relationship.reflectionSource;
  if (reflectionSource === undefined) {
    return {
      ok: false,
      outcome: {
        kind: "precondition",
        message:
          "Relationship reflectionSource is missing. Repair: set relationship.reflectionSource and run the command again.",
      },
    };
  }
  const clockOutcome = options.calendar.read();
  if (!clockOutcome.ok) {
    return {
      ok: false,
      outcome: { kind: "precondition", message: clockOutcome.message },
    };
  }
  const storeOutcome = readItemStoreForPlan(cli, options.environment, wikiRoot);
  if (!storeOutcome.ok) {
    return {
      ok: false,
      outcome: { kind: "precondition", message: storeOutcome.message },
    };
  }
  const peopleListOutcome = readPeopleList(wikiRoot);
  if (!peopleListOutcome.ok) {
    return {
      ok: false,
      outcome: { kind: "precondition", message: peopleListOutcome.message },
    };
  }
  return {
    ok: true,
    value: {
      recordId,
      draftText: draftRead.text,
      timeZone,
      reflectionSource,
      now: clockOutcome.instant,
      store: storeOutcome,
      peopleListRows: peopleListOutcome.rows,
    },
  };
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

type PublishPlannedApplyInput = {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly access: SectionAccess;
  readonly section: SectionRead;
  readonly inputs: ValidatedApplyInputs;
  readonly editPlan: ChapterApplySectionPlan;
  readonly options: ChapterApplyCommandOptions;
};

function publishPlannedApply(
  input: PublishPlannedApplyInput,
): PrepareApplyOutcome {
  const { identity, wikiRoot, access, section, inputs, editPlan, options } =
    input;
  const published = options.publishSection(access, {
    base: section,
    edit: editPlan.edit,
    headerFields: editPlan.headerFields,
    fields: editPlan.fields,
    privacy: "normal",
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
    access,
    wikiRoot,
    recordId: inputs.recordId,
    location: section.note.location.label,
    now: inputs.now,
    editPlan,
    publication: published.publication,
  };
}

type AuditAndPlanApplyInput = {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly access: SectionAccess;
  readonly section: SectionRead;
  readonly inputs: ValidatedApplyInputs;
  readonly options: ChapterApplyCommandOptions;
};

function auditAndPlanApply(input: AuditAndPlanApplyInput): PrepareApplyOutcome {
  const { identity, wikiRoot, access, section, inputs, options } = input;
  const approvedSealFaults = approvedChapterSealFindings(section, options);
  if (approvedSealFaults.length > 0) {
    const label = `${String(approvedSealFaults.length)} finding${approvedSealFaults.length === 1 ? "" : "s"}`;
    return {
      kind: "refused",
      message: findingsRefusalText(
        `Approved chapter seal check refused with ${label}`,
        approvedSealFaults,
        "An approved chapter no longer matches its seal. Repair: run `chapter apply --repair` to restore it.",
      ),
      data: { findings: approvedSealFaults },
    };
  }
  const parsedDraft = parseDraftSection(
    inputs.draftText,
    options.relationship.sectionHeading,
    parseHeaderOutcome,
  );
  const draftSummary =
    parsedDraft.kind === "invalid-header"
      ? null
      : draftSummaryFromHeader(parsedDraft.header);
  const declaredHeaderKeys = declaredFamilyHeaderKeys(wikiRoot, section);
  const matchedEntries = options.matchedEntriesOf(section);
  const hasAnySealFinding =
    matchedEntries !== null &&
    options.sealFindingsFor(
      section.note,
      matchedEntries.matched,
      matchedEntries.missing,
    ).length > 0;
  if (
    parsedDraft.kind === "ok" &&
    isDraftLanded({
      draftBlocks: parsedDraft.blocks,
      unmarkedDraftCount: parsedDraft.unmarkedBlocks.length,
      draftSummary,
      section,
      sealOf: sealOfBlock,
      hasAnySealFinding,
      declaredHeaderKeys,
    })
  ) {
    return unchangedApplyOutcome({
      mode: "draft",
      identity,
      wikiRoot,
      access,
      section,
      recordId: inputs.recordId,
      now: inputs.now,
      options,
    });
  }
  const projection = buildChapterPlan({
    section,
    recordId: inputs.recordId,
    now: inputs.now,
    timeZone: inputs.timeZone,
    reflectionSource: inputs.reflectionSource,
    relationship: options.relationship,
    sources: options.sources,
    store: inputs.store,
    peopleListRows: inputs.peopleListRows,
  });
  const audit = auditDraftForPlan({
    wikiRoot,
    draftText: inputs.draftText,
    section,
    projection,
    relationship: options.relationship,
    sources: options.sources,
  });
  if (audit.findings.length > 0 || parsedDraft.kind !== "ok") {
    return {
      kind: "refused",
      message: auditRefusalMessage(audit.findings),
      data: { findings: audit.findings },
    };
  }
  const editPlan = planChapterApplySection({
    draftBlocks: parsedDraft.blocks,
    draftSummary,
    section,
    today: projection.today,
    sealOf: sealOfBlock,
    declaredHeaderKeys,
  });
  return publishPlannedApply({
    identity,
    wikiRoot,
    access,
    section,
    inputs,
    editPlan,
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
  return { ok: true, access, section: sectionOutcome.section };
}

export async function prepareChapterApply(
  cli: string,
  identity: string,
  wikiRoot: string,
  rawRecordId: string,
  rawDraftPath: string,
  options: ChapterApplyCommandOptions,
): Promise<PrepareApplyOutcome> {
  const validated = validateApplyInputs(
    cli,
    wikiRoot,
    rawRecordId,
    rawDraftPath,
    options,
  );
  if (!validated.ok) return validated.outcome;
  const inputs = validated.value;
  const loaded = await readSectionForApply(wikiRoot, inputs.recordId, options);
  if (!loaded.ok) return loaded.outcome;
  return auditAndPlanApply({
    identity,
    wikiRoot,
    access: loaded.access,
    section: loaded.section,
    inputs,
    options,
  });
}
