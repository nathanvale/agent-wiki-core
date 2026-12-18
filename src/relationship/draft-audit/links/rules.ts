import {
  type LinkGuard,
  type LinkGuardAnswer,
  type LinkReference,
  checkLinkReferences,
  linkUnavailableText,
} from "../../link-guard/rules.ts";
import type {
  ClaimEvidenceMap,
  EvidenceEntry,
} from "../../section/claim-evidence/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import type { ParsedDraftBlock } from "../parse/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

type LinkAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: "link-unavailable" | "link-only-claim";
  readonly line: number;
  readonly detail: string;
};

function collectChapterLinkReferences(
  claimEvidence: ClaimEvidenceMap,
): readonly LinkReference[] {
  const references: LinkReference[] = [];
  for (const entries of claimEvidence.values()) {
    for (const entry of entries) {
      if (entry.kind === "link") references.push(entry.reference);
    }
  }
  return references;
}

function claimLinkOnlyFinding(input: {
  readonly entries: readonly EvidenceEntry[];
  readonly linkEntries: readonly Extract<
    EvidenceEntry,
    { readonly kind: "link" }
  >[];
  readonly claimMark: string | null | undefined;
  readonly line: number;
  readonly answers: ReadonlyMap<LinkReference, LinkGuardAnswer>;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly reflectionSource: string | undefined;
}): LinkAuditFinding | null {
  const allLinkOnlyOrShown =
    input.entries.length > 0 &&
    input.entries.every((entry) => {
      if (entry.kind !== "link") return false;
      const answer = input.answers.get(entry.reference);
      return answer === "link-only" || answer === "shown-to-owner";
    });
  if (allLinkOnlyOrShown) {
    return {
      check: "draft-audit",
      kind: "link-only-claim",
      line: input.line,
      detail: refusalLine({
        problem:
          "A chapter claim cannot rest on a link-only or shown-to-owner link reference alone.",
        repair:
          "cite held evidence alongside the link reference, or remove the claim.",
      }),
    };
  }
  const hasParaphrase = input.linkEntries.some(
    (entry) => input.answers.get(entry.reference) === "paraphrase",
  );
  if (!hasParaphrase) return null;
  const citesHeldReflection =
    input.reflectionSource !== undefined &&
    input.entries.some(
      (entry) =>
        entry.kind === "locator" &&
        entry.source === input.reflectionSource &&
        input.heldSourceLocators.has(entry.raw),
    );
  if (input.claimMark === "Owner's word" && citesHeldReflection) return null;
  return {
    check: "draft-audit",
    kind: "link-only-claim",
    line: input.line,
    detail: refusalLine({
      problem:
        'A chapter claim resting on a paraphrase link reference must open with "Owner\'s word:" and cite a held reflection.',
      repair:
        'open the claim with "Owner\'s word:" and cite a held reflection locator alongside the link reference.',
    }),
  };
}

function claimLinkAuditFindingsFor(input: {
  readonly entries: readonly EvidenceEntry[];
  readonly claimMark: string | null | undefined;
  readonly line: number;
  readonly answers: ReadonlyMap<LinkReference, LinkGuardAnswer>;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly reflectionSource: string | undefined;
}): readonly LinkAuditFinding[] {
  const linkEntries = input.entries.filter((entry) => entry.kind === "link");
  if (linkEntries.length === 0) return [];
  const findings: LinkAuditFinding[] = [];
  for (const entry of linkEntries) {
    if (
      (input.answers.get(entry.reference) ?? "unavailable") === "unavailable"
    ) {
      findings.push({
        check: "draft-audit",
        kind: "link-unavailable",
        line: input.line,
        detail: linkUnavailableText(entry.reference),
      });
    }
  }
  const linkOnly = claimLinkOnlyFinding({
    entries: input.entries,
    linkEntries,
    claimMark: input.claimMark,
    line: input.line,
    answers: input.answers,
    heldSourceLocators: input.heldSourceLocators,
    reflectionSource: input.reflectionSource,
  });
  if (linkOnly !== null) findings.push(linkOnly);
  return findings;
}

export async function chapterLinkAuditFindings(input: {
  readonly singleNewChapter: ParsedDraftBlock | null;
  readonly citingRecord: string;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly reflectionSource: string | undefined;
  readonly linkGuard: LinkGuard | undefined;
  readonly linkGuardTimeoutMs: number | undefined;
}): Promise<readonly LinkAuditFinding[]> {
  const chapter = input.singleNewChapter;
  if (chapter === null || chapter.provenanceRaw === null) return [];
  const parsed = parseChapterProvenance(chapter.provenanceRaw, false);
  if (parsed.claimEvidence === null) return [];
  const references = collectChapterLinkReferences(parsed.claimEvidence);
  if (references.length === 0) return [];
  const answers = await checkLinkReferences({
    references,
    citingRecord: input.citingRecord,
    purpose: "audit",
    ...(input.linkGuard === undefined ? {} : { guard: input.linkGuard }),
    ...(input.linkGuardTimeoutMs === undefined
      ? {}
      : { timeoutMs: input.linkGuardTimeoutMs }),
  });
  const findings: LinkAuditFinding[] = [];
  for (const [position, entries] of parsed.claimEvidence) {
    const line =
      chapter.claimLines[position - 1] ??
      chapter.provenanceLine ??
      chapter.headingLine;
    findings.push(
      ...claimLinkAuditFindingsFor({
        entries,
        claimMark: chapter.claims[position - 1]?.mark,
        line,
        answers,
        heldSourceLocators: input.heldSourceLocators,
        reflectionSource: input.reflectionSource,
      }),
    );
  }
  return findings;
}
