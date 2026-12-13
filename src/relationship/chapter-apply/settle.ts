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
import type { ViewFinding } from "./generated/rules.ts";
import type {
  ChapterApplyCommandOptions,
  PrepareApplyOutcome,
} from "./prepare.ts";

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
      message:
        "Chapter apply stopped before recording an effect. Repair: check the state folder and run chapter apply again.",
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
