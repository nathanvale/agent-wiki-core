import { normalizePlainBlock } from "../../../note-surface/rules.ts";
import type { ChapterPlanRevisionContext } from "../../chapter-plan/revision/rules.ts";
import type { ChapterPlanWindow } from "../../chapter-plan/rules.ts";
import { wordsPattern } from "../../rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import { summaryLineStemMatch } from "../../section/summary-line/rules.ts";
import {
  chapterProvenanceStemFindings,
  newChapterFindings,
} from "../new-chapter/rules.ts";
import type {
  ParsedDraftBlock,
  ValidParsedDraftHeader,
} from "../parse/rules.ts";
import type { DraftAuditSection } from "../section/rules.ts";
import { newChapterThroughLineFindings } from "../through-line/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

export type RevisionAuditFindingKind =
  | "new-chapter-count"
  | "new-chapter-key"
  | "revision-unchanged"
  | "revision-reason"
  | "summary-differs"
  | "provenance-missing"
  | "provenance-malformed"
  | "provenance-differs"
  | "approval-date"
  | "inferred-health"
  | "through-line-missing"
  | "through-line-too-long"
  | "through-line-name";

type RevisionAuditFinding = {
  readonly check: "draft-audit";
  readonly kind: RevisionAuditFindingKind;
  readonly line: number;
  readonly detail: string;
};

type ActiveRevisionMode = Extract<
  ChapterPlanRevisionContext,
  { readonly kind: "revise" }
>;

function revisionFinding(
  kind: RevisionAuditFindingKind,
  line: number,
  detail: string,
): RevisionAuditFinding {
  return { check: "draft-audit", kind, line, detail };
}

export function draftChapterKeyFor(input: {
  readonly mode: ChapterPlanRevisionContext;
  readonly singleNewChapter: ParsedDraftBlock | null;
}): string | undefined {
  switch (input.mode.kind) {
    case "revise":
      return input.mode.chapterKey;
    case "next-chapter":
      return input.singleNewChapter?.chapterTitle?.key ?? undefined;
    default: {
      const unhandled: never = input.mode;
      return unhandled;
    }
  }
}

export function draftChapterBlockOf(input: {
  readonly mode: ChapterPlanRevisionContext;
  readonly due: boolean;
  readonly spliced: DraftAuditSection;
}): ParsedDraftBlock | null {
  switch (input.mode.kind) {
    case "revise":
      return revisedDraftBlockOf({ spliced: input.spliced, mode: input.mode });
    case "next-chapter":
      return input.due ? input.spliced.singleNewChapter : null;
    default: {
      const unhandled: never = input.mode;
      return unhandled;
    }
  }
}

function revisedDraftBlockOf(input: {
  readonly spliced: DraftAuditSection;
  readonly mode: ChapterPlanRevisionContext;
}): ParsedDraftBlock | null {
  if (input.mode.kind !== "revise") return null;
  const { chapterKey } = input.mode;
  const noteChapter = input.spliced.earlierApproved.find(
    (chapter) => chapter.chapterKey === chapterKey,
  );
  if (noteChapter === undefined) return null;
  return input.spliced.earlierMatchByNoteKey.get(noteChapter.blockKey) ?? null;
}

function revisionKeyFindings(
  chapter: ParsedDraftBlock,
  mode: ActiveRevisionMode,
  plan: ChapterPlanWindow,
): RevisionAuditFinding[] {
  const title = chapter.chapterTitle;
  if (title === null) return [];
  if (title.key !== mode.chapterKey) {
    return [
      revisionFinding(
        "new-chapter-key",
        chapter.headingLine,
        refusalLine({
          problem: `Revised chapter key "${title.key ?? chapter.heading}" does not match reopened chapter key "${mode.chapterKey}".`,
          repair: `keep chapter key "${mode.chapterKey}" in the heading.`,
        }),
      ),
    ];
  }
  if (title.kind === "approved") {
    const titleLength =
      title.chapterLength === "month" ? "monthly" : "quarterly";
    if (titleLength !== plan.chapterLength) {
      return [
        revisionFinding(
          "new-chapter-key",
          chapter.headingLine,
          refusalLine({
            problem: `Revised chapter title "${title.windowLabel}" is ${titleLength}, but the chapter plan is ${plan.chapterLength}.`,
            repair: `match the heading to the ${plan.chapterLength} window "${mode.chapterKey}".`,
          }),
        ),
      ];
    }
  }
  return [];
}

function revisionSummaryFindings(
  chapter: ParsedDraftBlock,
  summaryStem: string,
  mode: ActiveRevisionMode,
): RevisionAuditFinding[] {
  if (
    chapter.summaryLineRaw === null ||
    chapter.summaryLine === null ||
    !chapter.summaryLine.ok
  ) {
    return [];
  }
  const line = chapter.summaryLineNumber ?? chapter.headingLine;
  const findings: RevisionAuditFinding[] = [];
  if (!summaryLineStemMatch(chapter.summaryLine, summaryStem)) {
    findings.push(
      revisionFinding(
        "summary-differs",
        line,
        refusalLine({
          problem: `Revised chapter summary line ("${chapter.summaryLineRaw}") does not match the chapter plan's summaryStem ("${summaryStem}").`,
          repair: `copy summaryStem from chapter plan --revise and append " · approved by <attribution>${mode.summaryRevisionTail}".`,
        }),
      ),
    );
  }
  if (chapter.summaryLine.revision.kind !== "revised") {
    findings.push(
      revisionFinding(
        "summary-differs",
        line,
        refusalLine({
          problem: `Revised chapter summary line is missing its revision tail "${mode.summaryRevisionTail}".`,
          repair: `append "${mode.summaryRevisionTail}" after "approved by <attribution>".`,
        }),
      ),
    );
  }
  return findings;
}

function revisionReasonFindings(
  chapter: ParsedDraftBlock,
  mode: ActiveRevisionMode,
): RevisionAuditFinding[] {
  switch (chapter.revisionReason.kind) {
    case "absent":
      return [
        revisionFinding(
          "revision-reason",
          chapter.summaryLineNumber ?? chapter.headingLine,
          refusalLine({
            problem: `Revised chapter "${chapter.heading}" is missing its "Revised because: " line.`,
            repair: `add "Revised because: ${mode.revisionReason}" directly under the summary line.`,
          }),
        ),
      ];
    case "present":
      return chapter.revisionReason.reason === mode.revisionReason
        ? []
        : [
            revisionFinding(
              "revision-reason",
              chapter.revisionReason.line,
              refusalLine({
                problem:
                  "Revised chapter reason line does not match the open reopen request verbatim.",
                repair: `set the line directly under the summary line to "Revised because: ${mode.revisionReason}".`,
              }),
            ),
          ];
    default: {
      const unhandled: never = chapter.revisionReason;
      return unhandled;
    }
  }
}

function revisionTailProvenanceFindings(input: {
  readonly parsed: ReturnType<typeof parseChapterProvenance>;
  readonly provenanceLine: number;
  readonly today: string;
  readonly mode: ActiveRevisionMode;
}): readonly RevisionAuditFinding[] {
  const { parsed, provenanceLine, today, mode } = input;
  const findings: RevisionAuditFinding[] = [];
  if (
    parsed.approvedDate !== null &&
    parsed.approvedDate !== mode.originalApprovedDate
  ) {
    findings.push(
      revisionFinding(
        "approval-date",
        provenanceLine,
        refusalLine({
          problem: `Provenance approved date "${parsed.approvedDate}" must keep the chapter's first closing date "${mode.originalApprovedDate}".`,
          repair: `set the provenance approved date to "${mode.originalApprovedDate}".`,
        }),
      ),
    );
  }
  switch (parsed.revision.kind) {
    case "none":
      findings.push(
        revisionFinding(
          "provenance-differs",
          provenanceLine,
          refusalLine({
            problem: `Revised chapter provenance line is missing "${mode.provenanceRevisionTail}".`,
            repair: `append "${mode.provenanceRevisionTail}" straight after the approved field.`,
          }),
        ),
      );
      break;
    case "revised":
      if (parsed.revision.replacesSeal !== mode.targetSeal) {
        findings.push(
          revisionFinding(
            "provenance-differs",
            provenanceLine,
            refusalLine({
              problem: `Provenance field "replaces" does not match the version in force ("${mode.targetSeal}").`,
              repair: "copy provenanceRevisionTail from chapter plan --revise.",
            }),
          ),
        );
      }
      if (parsed.revision.revisedDate !== today) {
        findings.push(
          revisionFinding(
            "approval-date",
            provenanceLine,
            refusalLine({
              problem: `Provenance revised date "${parsed.revision.revisedDate}" does not match today's closing day "${today}".`,
              repair: `set the provenance revised date to "${today}".`,
            }),
          ),
        );
      }
      break;
    default: {
      const unhandled: never = parsed.revision;
      void unhandled;
    }
  }
  return findings;
}

function revisionProvenanceFindings(
  chapter: ParsedDraftBlock,
  provenanceStem: string,
  today: string,
  mode: ActiveRevisionMode,
): RevisionAuditFinding[] {
  if (chapter.provenanceRaw === null) {
    return [
      revisionFinding(
        "provenance-missing",
        chapter.headingLine,
        refusalLine({
          problem: `Revised chapter "${chapter.heading}" is missing its provenance: line.`,
          repair: `end the revised chapter with "provenance: <provenanceStem>; claim evidence ...; approved ${mode.originalApprovedDate} by <attribution>; ${mode.provenanceRevisionTail}".`,
        }),
      ),
    ];
  }
  const provenanceLine = chapter.provenanceLine ?? chapter.headingLine;
  const parsed = parseChapterProvenance(chapter.provenanceRaw, false);
  const stemFindings: RevisionAuditFinding[] = [
    ...chapterProvenanceStemFindings({
      parsed,
      provenanceStem,
      provenanceLine,
      label: "Revised chapter",
      repairSource: "chapter plan --revise",
    }),
  ];
  if (parsed.faults.length > 0) return stemFindings;
  return [
    ...stemFindings,
    ...revisionTailProvenanceFindings({
      parsed,
      provenanceLine,
      today,
      mode,
    }),
  ];
}

function revisionHealthFindings(
  chapter: ParsedDraftBlock,
  healthWords: readonly string[] | undefined,
): RevisionAuditFinding[] {
  if (healthWords === undefined) return [];
  const pattern = wordsPattern(healthWords);
  if (pattern === null) return [];
  const findings: RevisionAuditFinding[] = [];
  for (const claim of chapter.claims) {
    if (claim.mark !== "Inferred" || !pattern.test(claim.text)) continue;
    findings.push(
      revisionFinding(
        "inferred-health",
        claim.line,
        refusalLine({
          problem: `Revised chapter "${chapter.heading}" has an Inferred claim holding a health word.`,
          repair:
            "remove the inferred health claim, or record a confirmed health fact as an Owner's word claim or standing fact.",
        }),
      ),
    );
  }
  return findings;
}

function revisionChapterFindings(input: {
  readonly spliced: DraftAuditSection;
  readonly mode: ActiveRevisionMode;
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
}): readonly RevisionAuditFinding[] {
  const findings: RevisionAuditFinding[] = [];
  if (input.spliced.newChapters.length > 0) {
    const first = input.spliced.newChapters[0];
    findings.push(
      revisionFinding(
        "new-chapter-count",
        first?.headingLine ?? input.sectionHeadingLine,
        refusalLine({
          problem: `A chapter revision draft adds ${String(input.spliced.newChapters.length)} new chapter(s); a revision draft may add no new chapter.`,
          repair: `remove the new chapter and keep only the revised chapter "${input.mode.chapterKey}".`,
        }),
      ),
    );
  }
  const revisedChapter = revisedDraftBlockOf({
    spliced: input.spliced,
    mode: input.mode,
  });
  if (revisedChapter === null) return findings;
  if (revisedChapter.plain === normalizePlainBlock(input.mode.inForcePlain)) {
    return [
      ...findings,
      revisionFinding(
        "revision-unchanged",
        revisedChapter.headingLine,
        refusalLine({
          problem: `Revised chapter "${revisedChapter.heading}" is unchanged from the kept version in force.`,
          repair:
            'revise the chapter\'s claims, summary line, and "Revised because:" line before auditing.',
        }),
      ),
    ];
  }
  return [
    ...findings,
    ...revisionKeyFindings(revisedChapter, input.mode, input.plan),
    ...revisionSummaryFindings(revisedChapter, input.summaryStem, input.mode),
    ...revisionReasonFindings(revisedChapter, input.mode),
    ...revisionProvenanceFindings(
      revisedChapter,
      input.provenanceStem,
      input.today,
      input.mode,
    ),
    ...revisionHealthFindings(revisedChapter, input.healthWords),
    ...newChapterThroughLineFindings(
      input.header,
      input.summaryMaxLength,
      input.isPersonRecord,
      input.noteName,
    ),
  ];
}

export function chapterModeAuditFindings(input: {
  readonly mode: ChapterPlanRevisionContext;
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
}): readonly (
  | RevisionAuditFinding
  | ReturnType<typeof newChapterFindings>[number]
)[] {
  const { mode, ...base } = input;
  switch (mode.kind) {
    case "revise":
      return revisionChapterFindings({ ...base, mode });
    case "next-chapter":
      return newChapterFindings(base);
    default: {
      const unhandled: never = mode;
      return unhandled;
    }
  }
}
