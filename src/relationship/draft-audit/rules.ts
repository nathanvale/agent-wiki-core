import { blockKeyMark } from "../../note-surface/rules.ts";
import type {
  BlockKey,
  ObservedBlock,
  SectionRead,
} from "../../note-surface/rules.ts";
import type { ChapterPlanWindow } from "../chapter-plan/rules.ts";
import { relationshipAuditRulesFor } from "../rules.ts";
import {
  parseChapterProvenance,
  parseProvenanceStemFields,
  provenanceStemFieldKeys,
} from "../section/provenance/rules.ts";
import { parseSummaryLine } from "../section/summary-line/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { parseDraftSection } from "./parse/rules.ts";
import type { ParsedDraftBlock } from "./parse/rules.ts";
import { draftAuditSection } from "./section/rules.ts";
import type { DraftAuditSection } from "./section/rules.ts";

type DraftAuditFinding = {
  readonly check: "draft-audit" | "relationship";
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
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly sealForText: (sealedText: string) => string;
};

function auditFinding(
  kind: string,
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
  if (chapter.summaryLineRaw === null) return [];
  const parsed = parseSummaryLine(chapter.summaryLineRaw, {
    isDraft: false,
    allowOutOfOrderCounted: true,
    allowSingleMiddlePart: true,
  });
  if (!parsed.ok) return [];
  const parts = chapter.summaryLineRaw.split(blockKeyMark);
  const actualStem = parts.slice(0, -1).join(blockKeyMark);
  if (actualStem === summaryStem) return [];
  return [
    auditFinding(
      "summary-differs",
      chapter.summaryLineNumber ?? chapter.headingLine,
      `New chapter summary line stem ("${actualStem}") differs from the chapter plan's summaryStem ("${summaryStem}"). Repair: copy summaryStem from chapter plan and append " · approved by <attribution>".`,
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

function newChapterFindings(
  spliced: DraftAuditSection,
  sectionHeadingLine: number,
  plan: ChapterPlanWindow,
  summaryStem: string,
  provenanceStem: string,
  today: string,
): DraftAuditFinding[] {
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
    ...newChapterSummaryFindings(chapter, summaryStem),
    ...newChapterProvenanceFindings(chapter, provenanceStem, today),
  ];
}

export function auditChapterDraft(
  input: AuditChapterDraftInput,
): DraftAuditAnswer {
  const parsedDraft = parseDraftSection(
    input.draftText,
    input.relationship.sectionHeading,
  );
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
    ...newChapterFindings(
      spliced,
      parsedDraft.sectionHeadingLine,
      input.plan,
      input.summaryStem,
      input.provenanceStem,
      input.today,
    ),
  ];

  return {
    status: findings.length === 0 ? "awaiting-approval" : "findings",
    findings,
  };
}
