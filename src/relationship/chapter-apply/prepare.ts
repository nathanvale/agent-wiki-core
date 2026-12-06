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
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import {
  sealForSealedText,
  sealOfBlock,
  type MatchedSectionEntries,
} from "../../shared/section-seals.ts";
import {
  buildChapterPlan,
  readDraftFile,
  readItemStoreForPlan,
  resolveRecordForPlan,
} from "../chapter-plan/prepare.ts";
import { parseDraftSection } from "../draft-audit/parse/rules.ts";
import { auditChapterDraft } from "../draft-audit/rules.ts";
import type { DraftAuditAnswer } from "../draft-audit/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { isDraftLanded, planChapterApplySection } from "./rules.ts";
import type { ChapterApplySectionPlan } from "./rules.ts";
import type { ChapterRepairSectionPlan } from "./repair/rules.ts";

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
      readonly storePath: string | null;
      readonly recordId: string;
      readonly location: string;
    }
  | {
      readonly kind: "ready";
      readonly access: SectionAccess;
      readonly wikiRoot: string;
      readonly storePath: string;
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
      readonly storePath: string | null;
      readonly recordId: string;
      readonly location: string;
      readonly now: Date;
      readonly repairPlan: ChapterRepairSectionPlan;
      readonly publication: PreparedSectionPublication;
    };

type DraftSummaryOutcome =
  | { readonly kind: "ok"; readonly summary: string | null }
  | { readonly kind: "invalid"; readonly detail: string };

function draftSummaryFrom(draftText: string): DraftSummaryOutcome {
  const header = parseHeaderOutcome(draftText);
  if (header.kind === "invalid") {
    return { kind: "invalid", detail: header.detail };
  }
  if (header.kind === "none") {
    return { kind: "ok", summary: null };
  }
  const raw = Object.hasOwn(header.properties, "summary")
    ? header.properties["summary"]
    : undefined;
  return {
    kind: "ok",
    summary: typeof raw === "string" && raw.trim().length > 0 ? raw : null,
  };
}

function declaredFamilyHeaderKeys(
  wikiRoot: string,
  section: SectionRead,
): ReadonlySet<string> | null {
  const familyName = section.note.context.headerFields["family"];
  if (typeof familyName !== "string" || familyName === "") return null;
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

export function surfaceFaultOutcome(fault: SurfaceFault): PrepareApplyOutcome {
  if (fault.kind === "unavailable") {
    return {
      kind: "unavailable",
      message: surfaceRefusalMessage(fault),
      retryAfterMs: fault.retryAfterMs ?? null,
    };
  }
  if (fault.kind === "missing-record" || fault.kind === "ambiguous-record") {
    return { kind: "precondition", message: surfaceRefusalMessage(fault) };
  }
  return {
    kind: "refused",
    message: surfaceRefusalMessage(fault),
    data: { fault },
  };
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

function auditAndPlanApply(
  identity: string,
  wikiRoot: string,
  access: SectionAccess,
  section: SectionRead,
  inputs: ValidatedApplyInputs,
  options: ChapterApplyCommandOptions,
): PrepareApplyOutcome {
  const approvedSealFaults = approvedChapterSealFindings(section, options);
  if (approvedSealFaults.length > 0) {
    const first = approvedSealFaults[0];
    return {
      kind: "refused",
      message:
        first?.detail ??
        "An approved chapter no longer matches its seal. Repair: run `chapter apply --repair` to restore it.",
      data: { findings: approvedSealFaults },
    };
  }
  const parsedDraft = parseDraftSection(
    inputs.draftText,
    options.relationship.sectionHeading,
  );
  const draftHeader = draftSummaryFrom(inputs.draftText);
  if (draftHeader.kind === "invalid") {
    const message = `Draft front matter could not be parsed: ${draftHeader.detail}. Repair: fix the YAML front matter at the top of the draft file and run chapter apply again.`;
    return {
      kind: "refused",
      message,
      data: {
        findings: [
          {
            check: "draft-audit",
            kind: "header-field-invalid",
            line: 1,
            detail: message,
          },
        ],
      },
    };
  }
  const draftSummary = draftHeader.summary;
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
    return {
      kind: "unchanged",
      mode: "draft",
      access,
      wikiRoot,
      storePath: inputs.store.storePath,
      recordId: inputs.recordId,
      location: section.note.location.label,
    };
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
  const audit = auditChapterDraft({
    draftText: inputs.draftText,
    section,
    plan: projection.plan,
    summaryStem: projection.summaryStem,
    provenanceStem: projection.provenanceStem,
    today: projection.today,
    relationship: options.relationship,
    declaredSources: new Set(Object.keys(options.sources)),
    sealOf: sealOfBlock,
    sealForText: sealForSealedText,
  });
  if (audit.findings.length > 0 || parsedDraft.kind !== "ok") {
    return {
      kind: "refused",
      message: `Draft audit refused with ${String(audit.findings.length)} finding${audit.findings.length === 1 ? "" : "s"}. Repair: fix every finding in the draft and run chapter apply again.`,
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
  const published = options.publishSection(access, {
    base: section,
    edit: editPlan.edit,
    headerFields: editPlan.headerFields,
    fields: editPlan.fields,
    privacy: "normal",
    commandIdentity: identity,
  });
  if (published.kind === "refused") {
    return surfaceFaultOutcome(published.fault);
  }
  return {
    kind: "ready",
    access,
    wikiRoot,
    storePath: inputs.store.storePath,
    recordId: inputs.recordId,
    location: section.note.location.label,
    now: inputs.now,
    editPlan,
    publication: published.publication,
  };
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
  return auditAndPlanApply(
    identity,
    wikiRoot,
    loaded.access,
    loaded.section,
    inputs,
    options,
  );
}
