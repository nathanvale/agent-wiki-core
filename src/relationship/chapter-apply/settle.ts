import type {
  SectionAccess,
  SectionRead,
  SurfaceFault,
} from "../../note-surface/rules.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import type {
  ChapterApplyCommandOptions,
  PrepareApplyOutcome,
} from "./prepare.ts";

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

export function unchangedApplyOutcome(
  mode: "draft" | "repair",
  identity: string,
  wikiRoot: string,
  access: SectionAccess,
  section: SectionRead,
  recordId: string,
  now: Date,
  options: ChapterApplyCommandOptions,
): PrepareApplyOutcome {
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
