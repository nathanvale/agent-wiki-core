import type { ChapterPlanWindow } from "../../chapter-plan/rules.ts";
import { wordsPattern } from "../../rules.ts";
import {
  parseChapterProvenance,
  parseProvenanceStemFields,
  provenanceStemFieldKeys,
} from "../../section/provenance/rules.ts";
import { summaryLineStemMatch } from "../../section/summary-line/rules.ts";
import type {
  ParsedDraftBlock,
  ValidParsedDraftHeader,
} from "../parse/rules.ts";
import type { DraftAuditSection } from "../section/rules.ts";
import { newChapterThroughLineFindings } from "../through-line/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

type NewChapterAuditFindingKind =
  | "new-chapter-count"
  | "new-chapter-too-soon"
  | "new-chapter-key"
  | "summary-differs"
  | "provenance-missing"
  | "provenance-malformed"
  | "provenance-differs"
  | "approval-date"
  | "inferred-health"
  | "through-line-missing"
  | "through-line-too-long"
  | "through-line-name";

type NewChapterAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: NewChapterAuditFindingKind;
  readonly line: number;
  readonly detail: string;
};

function auditFinding(
  kind: NewChapterAuditFindingKind,
  line: number,
  detail: string,
): NewChapterAuditFinding {
  return { check: "draft-audit", kind, line, detail };
}

function newChapterKeyFindings(
  chapter: ParsedDraftBlock,
  plan: ChapterPlanWindow,
): NewChapterAuditFinding[] {
  const title = chapter.chapterTitle;
  if (title === null) return [];
  if (title.key !== plan.chapterKey) {
    return [
      auditFinding(
        "new-chapter-key",
        chapter.headingLine,
        refusalLine({
          problem: `New chapter key "${title.key ?? chapter.heading}" does not match the chapter plan's key "${plan.chapterKey}".`,
          repair: `use chapter key "${plan.chapterKey}" in the heading.`,
        }),
      ),
    ];
  }
  if (title.kind === "approved") {
    const titleLength =
      title.chapterLength === "month" ? "monthly" : "quarterly";
    if (titleLength !== plan.chapterLength) {
      return [
        auditFinding(
          "new-chapter-key",
          chapter.headingLine,
          refusalLine({
            problem: `New chapter title "${title.windowLabel}" is ${titleLength}, but the chapter plan is ${plan.chapterLength}.`,
            repair: `match the heading to the ${plan.chapterLength} window "${plan.chapterKey}".`,
          }),
        ),
      ];
    }
  }
  return [];
}

function newChapterSummaryFindings(
  chapter: ParsedDraftBlock,
  summaryStem: string,
): NewChapterAuditFinding[] {
  if (
    chapter.summaryLineRaw === null ||
    chapter.summaryLine === null ||
    !chapter.summaryLine.ok
  ) {
    return [];
  }
  if (summaryLineStemMatch(chapter.summaryLine, summaryStem)) return [];
  return [
    auditFinding(
      "summary-differs",
      chapter.summaryLineNumber ?? chapter.headingLine,
      refusalLine({
        problem: `New chapter summary line ("${chapter.summaryLineRaw}") does not match the chapter plan's summaryStem ("${summaryStem}").`,
        repair:
          'copy summaryStem from chapter plan and append " · approved by <attribution>".',
      }),
    ),
  ];
}

type ProvenanceStemFinding = {
  readonly check: "draft-audit";
  readonly kind: "provenance-malformed" | "provenance-differs";
  readonly line: number;
  readonly detail: string;
};

function chapterLinksProvenanceFindings(
  parsed: ReturnType<typeof parseChapterProvenance>,
  provenanceLine: number,
): ProvenanceStemFinding[] {
  const distinctLinks = new Set<string>();
  for (const entries of parsed.claimEvidence?.values() ?? []) {
    for (const entry of entries) {
      if (entry.kind === "link") distinctLinks.add(entry.reference);
    }
  }
  const expectedLinks =
    distinctLinks.size > 0 ? String(distinctLinks.size) : undefined;
  const actualLinks = parsed.fields.get("links");
  if (actualLinks === expectedLinks) return [];
  const repair =
    expectedLinks === undefined
      ? 'remove the "links" field from the provenance line'
      : `set "links ${expectedLinks}" at the end of the provenance line`;
  return [
    {
      check: "draft-audit",
      kind: "provenance-differs",
      line: provenanceLine,
      detail: refusalLine({
        problem: `Provenance field "links" differs from the drafted chapter's distinct link references (draft has "${actualLinks ?? "none"}", claims cite "${expectedLinks ?? "none"}").`,
        repair: `${repair}.`,
      }),
    },
  ];
}

export function chapterProvenanceStemFindings(input: {
  readonly parsed: ReturnType<typeof parseChapterProvenance>;
  readonly provenanceStem: string;
  readonly provenanceLine: number;
  readonly label: string;
  readonly repairSource: string;
}): readonly ProvenanceStemFinding[] {
  if (input.parsed.faults.length > 0) {
    const firstDetail =
      input.parsed.faults[0]?.detail ?? "Provenance line is malformed.";
    return [
      {
        check: "draft-audit",
        kind: "provenance-malformed",
        line: input.provenanceLine,
        detail: refusalLine({
          problem: `${input.label} provenance line is malformed: ${firstDetail}`,
          repair: `spell the provenance line from ${input.repairSource}.`,
        }),
      },
    ];
  }
  const findings: ProvenanceStemFinding[] = [];
  const expectedStemFields = parseProvenanceStemFields(input.provenanceStem);
  for (const fieldKey of provenanceStemFieldKeys) {
    const expected = expectedStemFields.get(fieldKey);
    const actual = input.parsed.fields.get(fieldKey);
    if (actual !== expected) {
      findings.push({
        check: "draft-audit",
        kind: "provenance-differs",
        line: input.provenanceLine,
        detail: refusalLine({
          problem: `Provenance field "${fieldKey}" differs from the chapter plan (draft has "${actual ?? "none"}", plan expects "${expected ?? "none"}").`,
          repair: `copy provenanceStem from ${input.repairSource}.`,
        }),
      });
    }
  }
  findings.push(
    ...chapterLinksProvenanceFindings(input.parsed, input.provenanceLine),
  );
  return findings;
}

function newChapterProvenanceFindings(
  chapter: ParsedDraftBlock,
  provenanceStem: string,
  today: string,
): NewChapterAuditFinding[] {
  if (chapter.provenanceRaw === null) {
    return [
      auditFinding(
        "provenance-missing",
        chapter.headingLine,
        refusalLine({
          problem: `New chapter "${chapter.heading}" is missing its provenance: line.`,
          repair: `end the new chapter with "provenance: <provenanceStem>; claim evidence ...; approved ${today} by <attribution>".`,
        }),
      ),
    ];
  }
  const provenanceLine = chapter.provenanceLine ?? chapter.headingLine;
  const parsed = parseChapterProvenance(chapter.provenanceRaw, false);
  const findings: NewChapterAuditFinding[] = [
    ...chapterProvenanceStemFindings({
      parsed,
      provenanceStem,
      provenanceLine,
      label: "New chapter",
      repairSource: "chapter plan's provenanceStem",
    }),
  ];
  if (parsed.faults.length > 0) return findings;
  if (parsed.approvedDate !== null && parsed.approvedDate !== today) {
    findings.push(
      auditFinding(
        "approval-date",
        provenanceLine,
        refusalLine({
          problem: `Provenance approval date "${parsed.approvedDate}" does not match the closing day "${today}".`,
          repair: `set the provenance approved date to "${today}".`,
        }),
      ),
    );
  }
  return findings;
}

function newChapterHealthFindings(
  chapter: ParsedDraftBlock,
  healthWords: readonly string[] | undefined,
): NewChapterAuditFinding[] {
  if (healthWords === undefined) return [];
  const pattern = wordsPattern(healthWords);
  if (pattern === null) return [];
  const findings: NewChapterAuditFinding[] = [];
  for (const claim of chapter.claims) {
    if (claim.mark !== "Inferred") continue;
    if (!pattern.test(claim.text)) continue;
    findings.push(
      auditFinding(
        "inferred-health",
        claim.line,
        refusalLine({
          problem: `New chapter "${chapter.heading}" has an Inferred claim holding a health word.`,
          repair:
            "remove the inferred health claim, or record a confirmed health fact as an Owner's word claim or standing fact.",
        }),
      ),
    );
  }
  return findings;
}

export function newChapterFindings(input: {
  readonly spliced: DraftAuditSection;
  readonly header: ValidParsedDraftHeader;
  readonly sectionHeadingLine: number;
  readonly plan: ChapterPlanWindow;
  readonly summaryStem: string;
  readonly provenanceStem: string;
  readonly today: string;
  readonly healthWords: readonly string[] | undefined;
  readonly summaryMaxLength: number | null;
  readonly isPersonRecord: boolean;
  readonly noteName: string | null;
}): NewChapterAuditFinding[] {
  const { spliced, sectionHeadingLine, plan } = input;
  if (!plan.due) {
    if (spliced.newChapters.length > 0) {
      const first = spliced.newChapters[0];
      return [
        auditFinding(
          "new-chapter-too-soon",
          first?.headingLine ?? sectionHeadingLine,
          refusalLine({
            problem: `Chapter "${plan.chapterKey}" is not due until ${plan.dueOn}; a draft cannot add a chapter before the first due day.`,
            repair: `remove the new chapter from the draft or wait until ${plan.dueOn}.`,
          }),
        ),
      ];
    }
    return [];
  }
  if (spliced.newChapters.length > 1) {
    const second = spliced.newChapters[1];
    return [
      auditFinding(
        "new-chapter-count",
        second?.headingLine ?? sectionHeadingLine,
        refusalLine({
          problem: `Draft adds ${String(spliced.newChapters.length)} new chapters; at most one new chapter is allowed per closing.`,
          repair: `keep only the single new chapter for "${plan.chapterKey}".`,
        }),
      ),
    ];
  }
  if (spliced.newChapters.length === 0) {
    if (plan.due && !spliced.otherBlockChanged) {
      return [
        auditFinding(
          "new-chapter-count",
          sectionHeadingLine,
          refusalLine({
            problem: `Chapter "${plan.chapterKey}" is due, but the draft adds no new chapter and changes no other block.`,
            repair: `add the new chapter for "${plan.chapterKey}" built from chapter plan's stems.`,
          }),
        ),
      ];
    }
    return [];
  }
  const chapter = spliced.singleNewChapter;
  if (chapter === null) return [];
  return [
    ...newChapterKeyFindings(chapter, plan),
    ...newChapterSummaryFindings(chapter, input.summaryStem),
    ...newChapterProvenanceFindings(chapter, input.provenanceStem, input.today),
    ...newChapterHealthFindings(chapter, input.healthWords),
    ...newChapterThroughLineFindings(
      input.header,
      input.summaryMaxLength,
      input.isPersonRecord,
      input.noteName,
    ),
  ];
}
