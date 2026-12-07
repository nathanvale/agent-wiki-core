import type {
  BlockKey,
  ObservedBlock,
  SectionRead,
} from "../../note-surface/rules.ts";
import type { ChapterPlanWindow } from "../chapter-plan/rules.ts";
import { relationshipAuditRulesFor, wordsPattern } from "../rules.ts";
import { relationshipSectionWords } from "../section/body/rules.ts";
import {
  parseChapterProvenance,
  parseProvenanceStemFields,
  provenanceStemFieldKeys,
} from "../section/provenance/rules.ts";
import { summaryLineStemMatch } from "../section/summary-line/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { evidenceLocatorFindings } from "./evidence/rules.ts";
import { parseDraftSection } from "./parse/rules.ts";
import type {
  DraftHeaderParseOutcome,
  ParsedDraftBlock,
  ValidParsedDraftHeader,
} from "./parse/rules.ts";
import { draftAuditSection } from "./section/rules.ts";
import type { DraftAuditSection } from "./section/rules.ts";
import { newChapterThroughLineFindings } from "./through-line/rules.ts";

type DraftAuditFindingKind =
  | "draft-without-section"
  | "header-field-invalid"
  | "earlier-chapter-changed"
  | "earlier-chapter-missing"
  | "earlier-chapter-out-of-order"
  | "new-chapter-count"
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
  | "locator-not-held";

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

function earlierChapterContentFindings(
  spliced: DraftAuditSection,
  sectionHeadingLine: number,
): DraftAuditFinding[] {
  const findings: DraftAuditFinding[] = [];
  for (const chapter of spliced.earlierApproved) {
    const matched = spliced.earlierMatchByNoteKey.get(chapter.blockKey);
    if (matched === undefined) {
      findings.push(
        auditFinding(
          "earlier-chapter-missing",
          sectionHeadingLine,
          `Earlier approved chapter "${chapter.blockKey}" is missing from the draft. Repair: include every earlier approved chapter unchanged.`,
        ),
      );
      continue;
    }
    if (matched.plain !== chapter.plain) {
      findings.push(
        auditFinding(
          "earlier-chapter-changed",
          matched.headingLine,
          `Earlier approved chapter "${chapter.blockKey}" differs from the note's plain form. Repair: keep earlier approved chapters byte for byte unchanged.`,
        ),
      );
      continue;
    }
    if (
      matched.provenanceRaw !== null &&
      chapter.entry !== null &&
      matched.provenanceRaw !== chapter.entry.fields
    ) {
      findings.push(
        auditFinding(
          "earlier-chapter-changed",
          matched.provenanceLine ?? matched.headingLine,
          `Earlier approved chapter "${chapter.blockKey}" carries a provenance line that differs from its recorded block entry. Repair: omit the provenance line on unchanged earlier chapters or match its recorded fields.`,
        ),
      );
    }
  }
  return findings;
}

function earlierChapterOrderFindings(
  spliced: DraftAuditSection,
  sectionHeadingLine: number,
): DraftAuditFinding[] {
  const findings: DraftAuditFinding[] = [];
  const noteOrderByKey = new Map<BlockKey, number>(
    spliced.earlierApproved.map((chapter, index) => [chapter.blockKey, index]),
  );
  let maxSeenIndex = -1;
  for (const blockKey of spliced.draftEarlierKeysInOrder) {
    const noteIndex = noteOrderByKey.get(blockKey);
    if (noteIndex === undefined) continue;
    if (noteIndex < maxSeenIndex) {
      const draftBlock = spliced.earlierMatchByNoteKey.get(blockKey);
      findings.push(
        auditFinding(
          "earlier-chapter-out-of-order",
          draftBlock?.headingLine ?? sectionHeadingLine,
          `Earlier approved chapter "${blockKey}" appears out of order compared with the note. Repair: keep earlier approved chapters in the same order as the note.`,
        ),
      );
    } else {
      maxSeenIndex = noteIndex;
    }
  }
  return findings;
}

function historyFindings(
  spliced: DraftAuditSection,
  sectionHeadingLine: number,
): DraftAuditFinding[] {
  return [
    ...earlierChapterContentFindings(spliced, sectionHeadingLine),
    ...earlierChapterOrderFindings(spliced, sectionHeadingLine),
  ];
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
    };
  }

  const spliced = draftAuditSection({
    section: input.section,
    sectionHeading: input.relationship.sectionHeading,
    sectionHeadingLine: parsedDraft.sectionHeadingLine,
    draftBlocks: parsedDraft.blocks,
    unmarkedBlocks: parsedDraft.unmarkedBlocks,
    sealForText: input.sealForText,
  });

  const auditedChapterKey =
    spliced.singleNewChapter?.chapterTitle?.key ?? undefined;
  const relationshipRules = relationshipAuditRulesFor(input.relationship, {
    sealOf: input.sealOf,
    declaredSources: input.declaredSources,
    ...(auditedChapterKey === undefined ? {} : { auditedChapterKey }),
  });

  const relationshipFindings: DraftAuditFinding[] = relationshipRules(
    spliced.splicedSection,
  ).map((finding) => ({
    check: "relationship",
    kind: finding.kind,
    line: spliced.resolveLine(finding.location),
    detail: finding.detail,
  }));

  const findings: DraftAuditFinding[] = [
    ...relationshipFindings,
    ...historyFindings(spliced, parsedDraft.sectionHeadingLine),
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
      singleNewChapter: spliced.singleNewChapter,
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
  };
}
