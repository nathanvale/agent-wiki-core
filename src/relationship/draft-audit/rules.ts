import type {
  ObservedBlock,
  RecordId,
  SectionRead,
} from "../../note-surface/rules.ts";
import type { ChapterPlanWindow } from "../chapter-plan/rules.ts";
import type { LogRowId } from "../weekly-log/rules.ts";
import { relationshipAuditRulesFor, wordsPattern } from "../rules.ts";
import { relationshipSectionWords } from "../section/body/rules.ts";
import {
  parseChapterProvenance,
  parseProvenanceStemFields,
  provenanceStemFieldKeys,
} from "../section/provenance/rules.ts";
import { summaryLineStemMatch } from "../section/summary-line/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { earlierChapterFindings } from "./earlier-chapters/rules.ts";
import { evidenceLocatorFindings } from "./evidence/rules.ts";
import { parseDraftSection } from "./parse/rules.ts";
import type {
  DraftHeaderParseOutcome,
  ParsedDraftBlock,
  ValidParsedDraftHeader,
} from "./parse/rules.ts";
import { draftAuditSection } from "./section/rules.ts";
import type { DraftAuditSection, DraftChangedLine } from "./section/rules.ts";
import {
  draftThroughLineChangeForSection,
  newChapterThroughLineFindings,
  type DraftThroughLineChange,
} from "./through-line/rules.ts";

type DraftAuditFindingKind =
  | "draft-without-section"
  | "header-field-invalid"
  | "earlier-chapter-changed"
  | "earlier-chapter-missing"
  | "earlier-chapter-out-of-order"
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
  | "through-line-name"
  | "locator-not-held"
  | "weekly-log-invalid"
  | "weekly-log-unreadable";

export type DraftAuditWeeklyLog =
  | {
      readonly kind: "ready";
      readonly logRowRecords: ReadonlyMap<LogRowId, RecordId>;
    }
  | {
      readonly kind: "invalid";
      readonly detail: string;
    }
  | {
      readonly kind: "unreadable";
      readonly detail: string;
    };

type DraftAuditFinding =
  | {
      readonly check: "draft-audit";
      readonly kind: DraftAuditFindingKind;
      readonly line: number;
      readonly detail: string;
    }
  | {
      readonly check: "relationship";
      readonly kind: string;
      readonly line: number;
      readonly detail: string;
    };

type DraftAuditStatus = "awaiting-approval" | "findings";

export type DraftAuditAnswer = {
  readonly status: DraftAuditStatus;
  readonly findings: readonly DraftAuditFinding[];
  readonly changedLines: readonly DraftChangedLine[];
  readonly proposedSummary: DraftThroughLineChange;
};

type AuditChapterDraftInput = {
  readonly draftText: string;
  readonly section: SectionRead;
  readonly plan: ChapterPlanWindow;
  readonly summaryStem: string;
  readonly provenanceStem: string;
  readonly today: string;
  readonly relationship: RelationshipSettings;
  readonly declaredSources: ReadonlySet<string>;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly weeklyLog?: DraftAuditWeeklyLog;
  readonly summaryMaxLength: number | null;
  readonly isPersonRecord: boolean;
  readonly noteName: string | null;
  readonly parseHeader: (text: string) => DraftHeaderParseOutcome;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly sealForText: (sealedText: string) => string;
};

export function isHeaderFieldInvalidFinding(
  finding: DraftAuditFinding,
): boolean {
  if (finding.check !== "draft-audit") return false;
  const kind = finding.kind;
  switch (kind) {
    case "header-field-invalid":
      return true;
    case "draft-without-section":
    case "earlier-chapter-changed":
    case "earlier-chapter-missing":
    case "earlier-chapter-out-of-order":
    case "new-chapter-count":
    case "new-chapter-too-soon":
    case "new-chapter-key":
    case "summary-differs":
    case "provenance-missing":
    case "provenance-malformed":
    case "provenance-differs":
    case "approval-date":
    case "inferred-health":
    case "through-line-missing":
    case "through-line-too-long":
    case "through-line-name":
    case "locator-not-held":
    case "weekly-log-invalid":
    case "weekly-log-unreadable":
      return false;
    default: {
      const unhandled: never = kind;
      return unhandled;
    }
  }
}

function auditFinding(
  kind: DraftAuditFindingKind,
  line: number,
  detail: string,
): DraftAuditFinding {
  return { check: "draft-audit", kind, line, detail };
}

function newChapterKeyFindings(
  chapter: ParsedDraftBlock,
  plan: ChapterPlanWindow,
): DraftAuditFinding[] {
  const title = chapter.chapterTitle;
  if (title === null) return [];
  if (title.key !== plan.chapterKey) {
    return [
      auditFinding(
        "new-chapter-key",
        chapter.headingLine,
        `New chapter key "${title.key ?? chapter.heading}" does not match the chapter plan's key "${plan.chapterKey}". Repair: use chapter key "${plan.chapterKey}" in the heading.`,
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
          `New chapter title "${title.windowLabel}" is ${titleLength}, but the chapter plan is ${plan.chapterLength}. Repair: match the heading to the ${plan.chapterLength} window "${plan.chapterKey}".`,
        ),
      ];
    }
  }
  return [];
}

function newChapterSummaryFindings(
  chapter: ParsedDraftBlock,
  summaryStem: string,
): DraftAuditFinding[] {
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
      `New chapter summary line ("${chapter.summaryLineRaw}") does not match the chapter plan's summaryStem ("${summaryStem}"). Repair: copy summaryStem from chapter plan and append " · approved by <attribution>".`,
    ),
  ];
}

function newChapterProvenanceFindings(
  chapter: ParsedDraftBlock,
  provenanceStem: string,
  today: string,
): DraftAuditFinding[] {
  if (chapter.provenanceRaw === null) {
    return [
      auditFinding(
        "provenance-missing",
        chapter.headingLine,
        `New chapter "${chapter.heading}" is missing its provenance: line. Repair: end the new chapter with "provenance: <provenanceStem>; claim evidence ...; approved ${today} by <attribution>".`,
      ),
    ];
  }
  const provenanceLine = chapter.provenanceLine ?? chapter.headingLine;
  const parsed = parseChapterProvenance(chapter.provenanceRaw, false);
  if (parsed.faults.length > 0) {
    const firstDetail =
      parsed.faults[0]?.detail ?? "Provenance line is malformed.";
    return [
      auditFinding(
        "provenance-malformed",
        provenanceLine,
        `New chapter provenance line is malformed: ${firstDetail} Repair: spell the provenance line from chapter plan's provenanceStem.`,
      ),
    ];
  }

  const findings: DraftAuditFinding[] = [];
  const expectedStemFields = parseProvenanceStemFields(provenanceStem);
  for (const fieldKey of provenanceStemFieldKeys) {
    const expected = expectedStemFields.get(fieldKey);
    const actual = parsed.fields.get(fieldKey);
    if (actual !== expected) {
      findings.push(
        auditFinding(
          "provenance-differs",
          provenanceLine,
          `Provenance field "${fieldKey}" differs from the chapter plan (draft has "${actual ?? "none"}", plan expects "${expected ?? "none"}"). Repair: copy provenanceStem from chapter plan.`,
        ),
      );
    }
  }

  if (parsed.approvedDate !== null && parsed.approvedDate !== today) {
    findings.push(
      auditFinding(
        "approval-date",
        provenanceLine,
        `Provenance approval date "${parsed.approvedDate}" does not match the closing day "${today}". Repair: set the provenance approved date to "${today}".`,
      ),
    );
  }

  return findings;
}

function newChapterHealthFindings(
  chapter: ParsedDraftBlock,
  healthWords: readonly string[] | undefined,
): DraftAuditFinding[] {
  if (healthWords === undefined) return [];
  const pattern = wordsPattern(healthWords);
  if (pattern === null) return [];
  const findings: DraftAuditFinding[] = [];
  for (const claim of chapter.claims) {
    if (claim.mark !== "Inferred") continue;
    if (!pattern.test(claim.text)) continue;
    findings.push(
      auditFinding(
        "inferred-health",
        claim.line,
        `New chapter "${chapter.heading}" has an Inferred claim holding a health word. Repair: remove the inferred health claim, or record a confirmed health fact as an Owner's word claim or standing fact.`,
      ),
    );
  }
  return findings;
}

function newChapterFindings(input: {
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
}): DraftAuditFinding[] {
  const { spliced, sectionHeadingLine, plan } = input;
  if (!plan.due) {
    if (spliced.newChapters.length > 0) {
      const first = spliced.newChapters[0];
      return [
        auditFinding(
          "new-chapter-too-soon",
          first?.headingLine ?? sectionHeadingLine,
          `Chapter "${plan.chapterKey}" is not due until ${plan.dueOn}; a draft cannot add a chapter before the first due day. Repair: remove the new chapter from the draft or wait until ${plan.dueOn}.`,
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
        `Draft adds ${String(spliced.newChapters.length)} new chapters; at most one new chapter is allowed per closing. Repair: keep only the single new chapter for "${plan.chapterKey}".`,
      ),
    ];
  }
  if (spliced.newChapters.length === 0) {
    if (plan.due && !spliced.otherBlockChanged) {
      return [
        auditFinding(
          "new-chapter-count",
          sectionHeadingLine,
          `Chapter "${plan.chapterKey}" is due, but the draft adds no new chapter and changes no other block. Repair: add the new chapter for "${plan.chapterKey}" built from chapter plan's stems.`,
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

export function auditChapterDraft(
  input: AuditChapterDraftInput,
): DraftAuditAnswer {
  const parsedDraft = parseDraftSection(
    input.draftText,
    input.relationship.sectionHeading,
    input.parseHeader,
  );
  if (parsedDraft.kind === "invalid-header") {
    return {
      status: "findings",
      findings: [
        auditFinding(
          "header-field-invalid",
          1,
          `Draft front matter could not be parsed: ${parsedDraft.detail}. Repair: fix the YAML front matter at the top of the draft file.`,
        ),
      ],
      changedLines: [],
      proposedSummary: draftThroughLineChangeForSection(input.section, null),
    };
  }
  if (parsedDraft.kind === "missing-section") {
    return {
      status: "findings",
      findings: [
        auditFinding(
          "draft-without-section",
          1,
          `Draft file is missing the "## ${input.relationship.sectionHeading}" heading line. Repair: start the draft section with "## ${input.relationship.sectionHeading}" after any front matter.`,
        ),
      ],
      changedLines: [],
      proposedSummary: draftThroughLineChangeForSection(
        input.section,
        parsedDraft.header,
      ),
    };
  }

  const spliced = draftAuditSection({
    section: input.section,
    sectionHeading: input.relationship.sectionHeading,
    sectionHeadingLine: parsedDraft.sectionHeadingLine,
    draftBlocks: parsedDraft.blocks,
    unmarkedBlocks: parsedDraft.unmarkedBlocks,
    due: input.plan.due,
    sealForText: input.sealForText,
  });

  const weeklyLogBroken =
    input.weeklyLog !== undefined && input.weeklyLog.kind !== "ready";
  const logRowRecords =
    input.weeklyLog?.kind === "ready"
      ? input.weeklyLog.logRowRecords
      : undefined;
  const auditedChapterKey =
    spliced.singleNewChapter?.chapterTitle?.key ?? undefined;
  const relationshipRules = relationshipAuditRulesFor(input.relationship, {
    sealOf: input.sealOf,
    declaredSources: input.declaredSources,
    ...(logRowRecords === undefined ? {} : { logRowRecords }),
    ...(auditedChapterKey === undefined ? {} : { auditedChapterKey }),
  });

  const suppressedLogKinds = new Set([
    "evidence-log-missing",
    "evidence-log-other-record",
    "read-model-log-missing",
    "read-model-log-other-record",
  ]);
  const relationshipFindings: DraftAuditFinding[] = relationshipRules(
    spliced.splicedSection,
  )
    .filter(
      (finding) => !weeklyLogBroken || !suppressedLogKinds.has(finding.kind),
    )
    .map((finding) => ({
      check: "relationship",
      kind: finding.kind,
      line: spliced.resolveLine(finding.location),
      detail: finding.detail,
    }));

  const weeklyLogFindings: DraftAuditFinding[] =
    input.weeklyLog === undefined || input.weeklyLog.kind === "ready"
      ? []
      : [
          auditFinding(
            input.weeklyLog.kind === "invalid"
              ? "weekly-log-invalid"
              : "weekly-log-unreadable",
            parsedDraft.sectionHeadingLine,
            input.weeklyLog.detail,
          ),
        ];

  const findings: DraftAuditFinding[] = [
    ...weeklyLogFindings,
    ...relationshipFindings,
    ...earlierChapterFindings(spliced, parsedDraft.sectionHeadingLine),
    ...newChapterFindings({
      spliced,
      header: parsedDraft.header,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      plan: input.plan,
      summaryStem: input.summaryStem,
      provenanceStem: input.provenanceStem,
      today: input.today,
      healthWords: input.relationship.healthWords,
      summaryMaxLength: input.summaryMaxLength,
      isPersonRecord: input.isPersonRecord,
      noteName: input.noteName,
    }),
    ...evidenceLocatorFindings({
      singleNewChapter: input.plan.due ? spliced.singleNewChapter : null,
      noteBriefPlain: spliced.noteBriefPlain,
      draftBrief:
        parsedDraft.blocks.find(
          (block) => block.heading === relationshipSectionWords.briefHeading,
        ) ?? null,
      heldSourceLocators: input.heldSourceLocators,
    }),
  ];

  return {
    status: findings.length === 0 ? "awaiting-approval" : "findings",
    findings,
    changedLines: spliced.changedLines,
    proposedSummary: draftThroughLineChangeForSection(
      input.section,
      parsedDraft.header,
    ),
  };
}
