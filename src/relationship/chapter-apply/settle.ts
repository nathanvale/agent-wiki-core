import type { Family, FamilyField } from "../../family-table/rules.ts";
import type { ErasureRequestId } from "../../ingestion/erasure/rules.ts";
import type {
  BlockKey,
  PrivacyLevel,
  PublishSectionOutcome,
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import {
  storeReadRefusalAnswer,
  storeRefusalFromFault,
} from "../../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import type { parseDraftSection } from "../draft-audit/parse/rules.ts";
import {
  type RelationshipPlanContext,
  prepareRelationshipPlanContext,
} from "../plan-prepare.ts";
import { prepareGeneratedBlocksPlan } from "./generated/prepare.ts";
import {
  type GeneratedBlocksApplyPlan,
  type ViewFinding,
  hasDraftGeneratedBlock,
} from "./generated/rules.ts";
import type {
  ChapterApplyCommandOptions,
  PrepareApplyOutcome,
} from "./prepare.ts";
import type { ChapterApplySectionPlan } from "./rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

type UnchangedFaultReply =
  | {
      readonly causeCode: "DOMAIN_INGESTION_ERASURE_PENDING";
      readonly message: string;
      readonly data: { readonly requestId: ErasureRequestId };
    }
  | {
      readonly causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR";
      readonly message: string;
      readonly data: null;
    }
  | {
      readonly causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE";
      readonly message: string;
      readonly data: { readonly retryAfterMs: number | null };
    }
  | {
      readonly causeCode: "DOMAIN_WIKI_WRITE_REFUSED";
      readonly message: string;
      readonly data: { readonly fault: SurfaceFault };
    };

export function unchangedFaultAnswer(
  fault: SurfaceFault | null,
): UnchangedFaultReply {
  if (fault === null) {
    return {
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      message: refusalLine({
        problem: "Chapter apply stopped before recording an effect.",
        repair: "check the state folder and run chapter apply again.",
      }),
      data: { retryAfterMs: null },
    };
  }
  const storeRefusal = storeRefusalFromFault(fault);
  if (storeRefusal !== null) {
    const mapped = storeReadRefusalAnswer(storeRefusal);
    if (mapped.kind === "erasure-pending") {
      return {
        causeCode: "DOMAIN_INGESTION_ERASURE_PENDING",
        message: mapped.message,
        data: { requestId: mapped.requestId },
      };
    }
    if (mapped.kind === "below-floor") {
      return {
        causeCode: "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
        message: mapped.message,
        data: null,
      };
    }
  }
  if (fault.kind === "unavailable") {
    return {
      causeCode: "DOMAIN_WIKI_WRITE_UNAVAILABLE",
      message: surfaceRefusalMessage(fault),
      data: { retryAfterMs: fault.retryAfterMs ?? null },
    };
  }
  return {
    causeCode: "DOMAIN_WIKI_WRITE_REFUSED",
    message: surfaceRefusalMessage(fault),
    data: { fault },
  };
}

export function mapSurfaceFaultOutcome(fault: SurfaceFault):
  | {
      readonly kind: "erasure-pending";
      readonly message: string;
      readonly requestId: ErasureRequestId;
    }
  | { readonly kind: "below-floor"; readonly message: string }
  | {
      readonly kind: "unavailable";
      readonly message: string;
      readonly retryAfterMs: number | null;
    }
  | { readonly kind: "precondition"; readonly message: string }
  | {
      readonly kind: "refused";
      readonly message: string;
      readonly fault: SurfaceFault;
    } {
  const storeRefusal = storeRefusalFromFault(fault);
  if (storeRefusal !== null) {
    const mapped = storeReadRefusalAnswer(storeRefusal);
    if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
      return mapped;
    }
  }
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
    fault,
  };
}

export function surfaceFaultOutcome(fault: SurfaceFault): PrepareApplyOutcome {
  const mapped = mapSurfaceFaultOutcome(fault);
  if (mapped.kind === "refused") {
    return {
      kind: "refused",
      message: mapped.message,
      data: { fault: mapped.fault },
    };
  }
  return mapped;
}

type UnchangedApplyInput = {
  readonly mode: "draft" | "repair";
  readonly identity: string;
  readonly wikiRoot: string;
  readonly access: SectionAccess;
  readonly section: SectionRead;
  readonly recordId: string;
  readonly now: Date;
  readonly privacy: PrivacyLevel;
  readonly family: Family | null;
  readonly archetypeFields: ReadonlyMap<string, FamilyField>;
  readonly preservedHandEditedKeys?: ReadonlySet<BlockKey>;
  readonly findings?: readonly ViewFinding[];
  readonly options: ChapterApplyCommandOptions;
};

export function publishSectionPlan(input: {
  readonly identity: string;
  readonly context: RelationshipPlanContext;
  readonly editPlan: ChapterApplySectionPlan;
  readonly options: ChapterApplyCommandOptions;
}): PublishSectionOutcome {
  return input.options.publishSection(input.context.access, {
    base: input.context.section,
    edit: input.editPlan.edit,
    headerFields: input.editPlan.headerFields,
    fields: input.editPlan.fields,
    privacy: input.context.noteLevel,
    commandIdentity: input.identity,
    ...(input.editPlan.replaceBrokenSealKeys.length === 0
      ? {}
      : { replaceBrokenSealKeys: input.editPlan.replaceBrokenSealKeys }),
  });
}

export async function planGeneratedForParsedDraft(input: {
  readonly parsedDraft: ReturnType<typeof parseDraftSection>;
  readonly context: RelationshipPlanContext;
  readonly roundedNow: Date;
  readonly options: ChapterApplyCommandOptions;
}): Promise<GeneratedBlocksApplyPlan | null> {
  const canPlan =
    input.parsedDraft.kind === "ok" &&
    !hasDraftGeneratedBlock(
      input.parsedDraft.blocks,
      input.context.briefHeading,
    );
  return canPlan
    ? prepareGeneratedBlocksPlan({
        context: input.context,
        draftBlocks: input.parsedDraft.blocks,
        roundedNow: input.roundedNow,
        options: input.options,
      })
    : null;
}

export async function readPlanContextForApply(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly rawDraftPath: string;
  readonly options: ChapterApplyCommandOptions;
}): Promise<
  | { readonly ok: true; readonly context: RelationshipPlanContext }
  | { readonly ok: false; readonly outcome: PrepareApplyOutcome }
> {
  const { cli, wikiRoot, rawRecordId, rawDraftPath, options } = input;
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
      return { ok: false, outcome: prepared };
    case "surface-fault":
      return { ok: false, outcome: surfaceFaultOutcome(prepared.fault) };
    case "weekly-log-problem":
      return {
        ok: false,
        outcome: {
          kind: "precondition",
          message: refusalLine({
            problem: "Weekly log is invalid.",
            repair:
              "fix the weekly-log finding and run `family check --wiki <root>` before running this command.",
          }),
        },
      };
    case "ok":
      return { ok: true, context: prepared.context };
    default: {
      const unhandled: never = prepared;
      return unhandled;
    }
  }
}

export function preparePendingSectionSettle(input: {
  readonly access: SectionAccess;
  readonly section: SectionRead;
  readonly privacy: PrivacyLevel;
  readonly commandIdentity: string;
  readonly publishSection: ChapterApplyCommandOptions["publishSection"];
}): PublishSectionOutcome | null {
  if (input.section.pending === null) return null;
  return input.publishSection(input.access, {
    base: input.section,
    edit: input.section.note.blocks.map((block) => ({ kind: "keep", block })),
    headerFields: [],
    fields: {},
    privacy: input.privacy,
    commandIdentity: input.commandIdentity,
  });
}

export function unchangedApplyOutcome(
  input: UnchangedApplyInput,
): PrepareApplyOutcome {
  const {
    mode,
    identity,
    wikiRoot,
    access,
    section,
    recordId,
    now,
    privacy,
    family,
    archetypeFields,
    options,
  } = input;
  const preservedHandEditedKeys =
    input.preservedHandEditedKeys ?? new Set<BlockKey>();
  const findings = input.findings ?? [];
  const published = preparePendingSectionSettle({
    access,
    section,
    privacy,
    commandIdentity: identity,
    publishSection: options.publishSection,
  });
  if (published === null) {
    return {
      kind: "unchanged",
      mode,
      access,
      wikiRoot,
      recordId,
      location: section.note.location.label,
      family,
      archetypeFields,
      preservedHandEditedKeys,
      findings,
    };
  }
  if (published.kind === "refused") {
    return surfaceFaultOutcome(published.fault);
  }
  return {
    kind: "unchanged-settle",
    mode,
    access,
    wikiRoot,
    recordId,
    location: section.note.location.label,
    now,
    family,
    archetypeFields,
    preservedHandEditedKeys,
    findings,
    publication: published.publication,
  };
}
