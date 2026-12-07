import type { ErasureRequestId } from "../../ingestion/erasure/rules.ts";
import type {
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import {
  storeReadRefusalAnswer,
  storeRefusalFromFault,
} from "../../shared/item-store/store-refusals.ts";
import type { StoreRefusalInfo } from "../../shared/item-store/store-refusals.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import type {
  ChapterApplyCommandOptions,
  PrepareApplyOutcome,
} from "./prepare.ts";

export function storeRefusalApplyOutcome(
  storeRefusal: StoreRefusalInfo | undefined,
  fallbackMessage: string,
): PrepareApplyOutcome {
  if (storeRefusal !== undefined) {
    const mapped = storeReadRefusalAnswer(storeRefusal);
    if (mapped.kind === "erasure-pending" || mapped.kind === "below-floor") {
      return mapped;
    }
  }
  return { kind: "precondition", message: fallbackMessage };
}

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

export function surfaceFaultOutcome(fault: SurfaceFault): PrepareApplyOutcome {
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
    data: { fault },
  };
}

type UnchangedApplyInput = {
  readonly mode: "draft" | "repair";
  readonly identity: string;
  readonly wikiRoot: string;
  readonly access: SectionAccess;
  readonly section: SectionRead;
  readonly recordId: string;
  readonly now: Date;
  readonly options: ChapterApplyCommandOptions;
};

export function unchangedApplyOutcome(
  input: UnchangedApplyInput,
): PrepareApplyOutcome {
  const { mode, identity, wikiRoot, access, section, recordId, now, options } =
    input;
  if (section.pending === null) {
    return {
      kind: "unchanged",
      mode,
      access,
      wikiRoot,
      recordId,
      location: section.note.location.label,
    };
  }
  const published = options.publishSection(access, {
    base: section,
    edit: section.note.blocks.map((block) => ({ kind: "keep", block })),
    headerFields: [],
    fields: {},
    privacy: "normal",
    commandIdentity: identity,
  });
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
    publication: published.publication,
  };
}
