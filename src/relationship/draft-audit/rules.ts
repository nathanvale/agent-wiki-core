import type {
  PrivacyLevel,
  ObservedBlock,
  RecordId,
  SectionRead,
} from "../../note-surface/rules.ts";
import { archetypeSectionPrivacyFindings } from "../archetypes/sections/evidence/rules.ts";
import type { ArchetypeSection } from "../archetypes/table/rules.ts";
import type { ChapterPlanWindow } from "../chapter-plan/rules.ts";
import type {
  StaleFactEntry,
  UncitedFactRowEntry,
} from "../fact-tables/plan/rules.ts";
import { patternClaimAuditFindings } from "../pattern/claim-audit/rules.ts";
import { projectLogRowsByPrivacy } from "../privacy/rules.ts";
import { relationshipAuditRulesFor } from "../rules.ts";
import { relationshipSectionWords } from "../section/body/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import type { LogRowId, WeeklyLogRow } from "../weekly-log/rules.ts";
import { earlierChapterFindings } from "./earlier-chapters/rules.ts";
import {
  evidenceLocatorFindings,
  withheldRowClaimFindings,
} from "./evidence/rules.ts";
import { chapterLinkAuditFindings } from "./links/rules.ts";
import { factRetentionAuditFindings } from "./fact-retention/rules.ts";
import { factTableAuditFindings } from "./fact-tables/rules.ts";
import {
  type FoldAuditFindingKind,
  draftFoldedChapterKeys,
  foldAuditFindings,
} from "./fold/rules.ts";
import { newChapterFindings } from "./new-chapter/rules.ts";
import { parseDraftSection } from "./parse/rules.ts";
import type { DraftHeaderParseOutcome } from "./parse/rules.ts";
import {
  type LensBook,
  type RecalledIdeasAuditFindingKind,
  recalledIdeasAuditFindings,
} from "./recalled-ideas/rules.ts";
import { draftAuditSection } from "./section/rules.ts";
import type { DraftChangedLine } from "./section/rules.ts";
import {
  draftThroughLineChangeForSection,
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
  | "stale-fact-unflagged"
  | "fact-row-uncited"
  | "fact-privacy-exceeds-note"
  | "fact-dropped"
  | "superseded-fact-changed"
  | "fact-not-retained"
  | "locator-not-held"
  | "link-unavailable"
  | "link-only-claim"
  | "row-withheld"
  | "pattern-not-in-force"
  | RecalledIdeasAuditFindingKind
  | FoldAuditFindingKind
  | "weekly-log-invalid"
  | "weekly-log-unreadable";

export type DraftAuditWeeklyLog =
  | { readonly kind: "no-folder" }
  | {
      readonly kind: "ready";
      readonly logRowRecords: ReadonlyMap<LogRowId, RecordId>;
      readonly rows: readonly WeeklyLogRow[];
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
  readonly briefHeading?: string;
  readonly declaredSources: ReadonlySet<string>;
  readonly heldSourceLocators: ReadonlySet<string>;
  readonly staleFacts: readonly StaleFactEntry[];
  readonly uncitedFactRows: readonly UncitedFactRowEntry[];
  readonly foldDue?: readonly string[];
  readonly noteLevel: PrivacyLevel;
  readonly archetypeSections?: readonly ArchetypeSection[];
  readonly activeLenses?: readonly LensBook[];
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
  return (
    finding.check === "draft-audit" && finding.kind === "header-field-invalid"
  );
}

function auditFinding(
  kind: DraftAuditFindingKind,
  line: number,
  detail: string,
): DraftAuditFinding {
  return { check: "draft-audit", kind, line, detail };
}

function weeklyLogAuditInputs(
  weeklyLog: DraftAuditWeeklyLog | undefined,
  sectionHeadingLine: number,
): {
  readonly logRowRecords:
    | {
        readonly kind: "available";
        readonly records: ReadonlyMap<LogRowId, RecordId>;
      }
    | { readonly kind: "unavailable" }
    | undefined;
  readonly findings: readonly DraftAuditFinding[];
} {
  if (weeklyLog === undefined) {
    return { logRowRecords: undefined, findings: [] };
  }
  switch (weeklyLog.kind) {
    case "no-folder":
      return {
        logRowRecords: { kind: "available", records: new Map() },
        findings: [],
      };
    case "ready":
      return {
        logRowRecords: { kind: "available", records: weeklyLog.logRowRecords },
        findings: [],
      };
    case "invalid":
      return {
        logRowRecords: { kind: "unavailable" },
        findings: [
          auditFinding(
            "weekly-log-invalid",
            sectionHeadingLine,
            weeklyLog.detail,
          ),
        ],
      };
    case "unreadable":
      return {
        logRowRecords: { kind: "unavailable" },
        findings: [
          auditFinding(
            "weekly-log-unreadable",
            sectionHeadingLine,
            weeklyLog.detail,
          ),
        ],
      };
    default: {
      const unhandled: never = weeklyLog;
      return unhandled;
    }
  }
}

function relationshipRulesForDraft(
  input: AuditChapterDraftInput,
  logRowRecords: ReturnType<typeof weeklyLogAuditInputs>["logRowRecords"],
  auditedChapterKey: string | undefined,
  briefHeading: string,
) {
  return relationshipAuditRulesFor(input.relationship, {
    sealOf: input.sealOf,
    declaredSources: input.declaredSources,
    briefHeading,
    ...(logRowRecords === undefined ? {} : { logRowRecords }),
    ...(auditedChapterKey === undefined ? {} : { auditedChapterKey }),
    ...(input.archetypeSections === undefined
      ? {}
      : { archetypeSections: input.archetypeSections }),
  });
}

function patternClaimFindingsForDraft(input: {
  readonly weeklyLog: DraftAuditWeeklyLog | undefined;
  readonly singleNewChapter: ReturnType<
    typeof draftAuditSection
  >["singleNewChapter"];
  readonly section: SectionRead;
  readonly sectionHeading: string;
  readonly openWindow: ChapterPlanWindow["window"];
  readonly recordLogRows: readonly WeeklyLogRow[];
  readonly withheldIds: ReadonlySet<LogRowId>;
  readonly withdrawnIds: ReadonlySet<LogRowId>;
}): readonly DraftAuditFinding[] {
  if (input.weeklyLog === undefined) {
    return [];
  }
  switch (input.weeklyLog.kind) {
    case "no-folder":
    case "invalid":
    case "unreadable":
      return [];
    case "ready":
      return patternClaimAuditFindings({
        singleNewChapter: input.singleNewChapter,
        section: input.section,
        sectionHeading: input.sectionHeading,
        openWindow: input.openWindow,
        recordId: input.section.note.recordId,
        logRowRecords: input.weeklyLog.logRowRecords,
        recordLogRows: input.recordLogRows,
        withheldIds: input.withheldIds,
        withdrawnIds: input.withdrawnIds,
      });
    default: {
      const unhandled: never = input.weeklyLog;
      return unhandled;
    }
  }
}

export async function auditChapterDraft(
  input: AuditChapterDraftInput,
): Promise<DraftAuditAnswer> {
  const briefHeading =
    input.briefHeading ?? relationshipSectionWords.briefHeading;
  const parsedDraft = parseDraftSection(
    input.draftText,
    input.relationship.sectionHeading,
    input.parseHeader,
    { briefHeading },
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
    briefHeading,
    sealForText: input.sealForText,
  });

  const { logRowRecords, findings: weeklyLogFindings } = weeklyLogAuditInputs(
    input.weeklyLog,
    parsedDraft.sectionHeadingLine,
  );
  const auditedChapterKey =
    spliced.singleNewChapter?.chapterTitle?.key ?? undefined;
  const relationshipRules = relationshipRulesForDraft(
    input,
    logRowRecords,
    auditedChapterKey,
    briefHeading,
  );

  const relationshipFindings: DraftAuditFinding[] = relationshipRules(
    spliced.splicedSection,
  ).map((finding) => ({
    check: "relationship",
    kind: finding.kind,
    line: spliced.resolveLine(finding.location),
    detail: finding.detail,
  }));

  const weeklyLogRows =
    input.weeklyLog?.kind === "ready" ? input.weeklyLog.rows : [];
  const recordLogRows = weeklyLogRows.filter(
    (row) => row.record === input.section.note.recordId,
  );
  const logProjection = projectLogRowsByPrivacy({
    rows: recordLogRows,
    noteLevel: input.noteLevel,
  });
  const draftBrief =
    parsedDraft.blocks.find((block) => block.heading === briefHeading) ?? null;

  const dueNewChapter = input.plan.due ? spliced.singleNewChapter : null;
  const foldedChapterKeys = draftFoldedChapterKeys(
    parsedDraft.blocks,
    input.section,
  );
  const linkAuditFindings = await chapterLinkAuditFindings({
    singleNewChapter: dueNewChapter,
    citingRecord: input.section.note.recordId,
    heldSourceLocators: input.heldSourceLocators,
    reflectionSource: input.relationship.reflectionSource,
    linkGuard: input.relationship.linkGuard,
    linkGuardTimeoutMs: input.relationship.linkGuardTimeoutMs,
  });
  const findings: DraftAuditFinding[] = [
    ...weeklyLogFindings,
    ...relationshipFindings,
    ...earlierChapterFindings(
      spliced,
      parsedDraft.sectionHeadingLine,
      foldedChapterKeys,
    ),
    ...foldAuditFindings({
      spliced,
      draftBlocks: parsedDraft.blocks,
      section: input.section,
      sectionHeading: input.relationship.sectionHeading,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      today: input.today,
      foldDue: input.foldDue ?? [],
      recordLogRows: logProjection.visible,
      ordinaryWords: input.relationship.ordinaryWords ?? [],
      ...(input.relationship.healthWords === undefined
        ? {}
        : { healthWords: input.relationship.healthWords }),
    }),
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
    ...factTableAuditFindings({
      staleFacts: input.staleFacts,
      uncitedFactRows: input.uncitedFactRows,
      singleNewChapter: dueNewChapter,
      draftBlocks: parsedDraft.blocks,
      section: input.section,
      sectionHeading: input.relationship.sectionHeading,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      weeklyLogRows,
      noteLevel: input.noteLevel,
    }),
    ...factRetentionAuditFindings({
      singleNewChapter: dueNewChapter,
      header: parsedDraft.header,
      noteBriefPlain: spliced.noteBriefPlain,
      draftBrief,
      draftBlocks: parsedDraft.blocks,
      recordLogRows: logProjection.visible,
      ordinaryWords: input.relationship.ordinaryWords ?? [],
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
    }),
    ...archetypeSectionPrivacyFindings({
      draftBlocks: parsedDraft.blocks,
      composedSections: input.archetypeSections ?? [],
      weeklyLogRows,
      noteLevel: input.noteLevel,
    }),
    ...evidenceLocatorFindings({
      singleNewChapter: dueNewChapter,
      noteBriefPlain: spliced.noteBriefPlain,
      draftBrief,
      draftBlocks: parsedDraft.blocks,
      section: input.section,
      sectionHeading: input.relationship.sectionHeading,
      briefHeading,
      heldSourceLocators: input.heldSourceLocators,
      ...(input.archetypeSections === undefined
        ? {}
        : { archetypeSections: input.archetypeSections }),
    }),
    ...linkAuditFindings,
    ...withheldRowClaimFindings({
      singleNewChapter: dueNewChapter,
      noteBriefPlain: spliced.noteBriefPlain,
      draftBrief,
      withheldRowIds: logProjection.withheldIds,
      noteLevel: input.noteLevel,
    }),
    ...patternClaimFindingsForDraft({
      weeklyLog: input.weeklyLog,
      singleNewChapter: dueNewChapter,
      section: input.section,
      sectionHeading: input.relationship.sectionHeading,
      openWindow: input.plan.window,
      recordLogRows,
      withheldIds: logProjection.withheldIds,
      withdrawnIds: logProjection.withdrawnIds,
    }),
    ...recalledIdeasAuditFindings({
      singleNewChapter: dueNewChapter,
      activeLenses: input.activeLenses ?? [],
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
