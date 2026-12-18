import type {
  ObservedBlock,
  PrivacyLevel,
  RecordId,
  SectionRead,
} from "../../note-surface/rules.ts";
import type { ReopenRequest } from "../../shared/item-store/reopen-requests/rules.ts";
import { archetypeSectionPrivacyFindings } from "../archetypes/sections/evidence/rules.ts";
import type { ArchetypeSection } from "../archetypes/table/rules.ts";
import type { ChapterPlanRevisionContext } from "../chapter-plan/revision/rules.ts";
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
import { draftGeneratedBlockFindings } from "./generated/rules.ts";
import { parseDraftSection } from "./parse/rules.ts";
import type { DraftHeaderParseOutcome } from "./parse/rules.ts";
import {
  type LensBook,
  type RecalledIdeasAuditFindingKind,
  recalledIdeasAuditFindings,
} from "./recalled-ideas/rules.ts";
import {
  type RevisionAuditFindingKind,
  chapterModeAuditFindings,
  draftChapterBlockOf,
  draftChapterKeyFor,
} from "./revision/rules.ts";
import { draftAuditSection } from "./section/rules.ts";
import type { DraftChangedLine } from "./section/rules.ts";
import {
  draftThroughLineChangeForSection,
  type DraftThroughLineChange,
} from "./through-line/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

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
  | RevisionAuditFindingKind
  | RecalledIdeasAuditFindingKind
  | FoldAuditFindingKind
  | "view-drafted"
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
  readonly mode: ChapterPlanRevisionContext;
  readonly plan: ChapterPlanWindow;
  readonly openWindow: ChapterPlanWindow["window"];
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
  readonly reopenRequests: readonly ReopenRequest[];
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
  readonly readyLogRowRecords: ReadonlyMap<LogRowId, RecordId> | null;
  readonly rows: readonly WeeklyLogRow[];
  readonly findings: readonly DraftAuditFinding[];
} {
  if (weeklyLog === undefined) {
    return {
      logRowRecords: undefined,
      readyLogRowRecords: null,
      rows: [],
      findings: [],
    };
  }
  switch (weeklyLog.kind) {
    case "no-folder":
      return {
        logRowRecords: { kind: "available", records: new Map() },
        readyLogRowRecords: null,
        rows: [],
        findings: [],
      };
    case "ready":
      return {
        logRowRecords: { kind: "available", records: weeklyLog.logRowRecords },
        readyLogRowRecords: weeklyLog.logRowRecords,
        rows: weeklyLog.rows,
        findings: [],
      };
    case "invalid":
      return {
        logRowRecords: { kind: "unavailable" },
        readyLogRowRecords: null,
        rows: [],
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
        readyLogRowRecords: null,
        rows: [],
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

function relationshipRulesForDraft(input: {
  readonly audit: AuditChapterDraftInput;
  readonly logRowRecords: ReturnType<
    typeof weeklyLogAuditInputs
  >["logRowRecords"];
  readonly auditedChapterKey: string | undefined;
  readonly briefHeading: string;
}): ReturnType<typeof relationshipAuditRulesFor> {
  return relationshipAuditRulesFor(input.audit.relationship, {
    sealOf: input.audit.sealOf,
    declaredSources: input.audit.declaredSources,
    briefHeading: input.briefHeading,
    ...(input.logRowRecords === undefined
      ? {}
      : { logRowRecords: input.logRowRecords }),
    ...(input.auditedChapterKey === undefined
      ? {}
      : { auditedChapterKey: input.auditedChapterKey }),
    ...(input.audit.archetypeSections === undefined
      ? {}
      : { archetypeSections: input.audit.archetypeSections }),
  });
}

function evaluateHeaderOrSectionFailure(
  parsedDraft: Exclude<
    ReturnType<typeof parseDraftSection>,
    { readonly kind: "ok" }
  >,
  input: AuditChapterDraftInput,
): DraftAuditAnswer {
  const isHeader = parsedDraft.kind === "invalid-header";
  return {
    status: "findings",
    findings: [
      auditFinding(
        isHeader ? "header-field-invalid" : "draft-without-section",
        1,
        isHeader
          ? refusalLine({
              problem: `Draft front matter could not be parsed: ${parsedDraft.detail}.`,
              repair: "fix the YAML front matter at the top of the draft file.",
            })
          : refusalLine({
              problem: `Draft file is missing the "## ${input.relationship.sectionHeading}" heading line.`,
              repair: `start the draft section with "## ${input.relationship.sectionHeading}" after any front matter.`,
            }),
      ),
    ],
    changedLines: [],
    proposedSummary: draftThroughLineChangeForSection(
      input.section,
      isHeader ? null : parsedDraft.header,
    ),
  };
}

async function evaluateParsedDraft(input: {
  readonly audit: AuditChapterDraftInput;
  readonly parsedDraft: Extract<
    ReturnType<typeof parseDraftSection>,
    { readonly kind: "ok" }
  >;
  readonly briefHeading: string;
}): Promise<DraftAuditAnswer> {
  const { audit, parsedDraft, briefHeading } = input;
  const spliced = draftAuditSection({
    section: audit.section,
    sectionHeading: audit.relationship.sectionHeading,
    sectionHeadingLine: parsedDraft.sectionHeadingLine,
    draftBlocks: parsedDraft.blocks,
    unmarkedBlocks: parsedDraft.unmarkedBlocks,
    due: audit.plan.due,
    briefHeading,
    sealForText: audit.sealForText,
  });
  const {
    logRowRecords,
    readyLogRowRecords,
    rows: weeklyLogRows,
    findings: weeklyLogFindings,
  } = weeklyLogAuditInputs(audit.weeklyLog, parsedDraft.sectionHeadingLine);
  const relationshipRules = relationshipRulesForDraft({
    audit,
    logRowRecords,
    auditedChapterKey: draftChapterKeyFor({
      mode: audit.mode,
      singleNewChapter: spliced.singleNewChapter,
    }),
    briefHeading,
  });
  const relationshipFindings: DraftAuditFinding[] = relationshipRules(
    spliced.stepOneSection,
  ).map((finding) => ({
    check: "relationship",
    kind: finding.kind,
    line: spliced.resolveLine(finding.location),
    detail: finding.detail,
  }));
  const recordLogRows = weeklyLogRows.filter(
    (row) => row.record === audit.section.note.recordId,
  );
  const logProjection = projectLogRowsByPrivacy({
    rows: recordLogRows,
    noteLevel: audit.noteLevel,
  });
  const auditedChapter = draftChapterBlockOf({
    mode: audit.mode,
    due: audit.plan.due,
    spliced,
  });
  const foldedChapterKeys = draftFoldedChapterKeys(
    parsedDraft.blocks,
    audit.section,
  );
  const linkAuditFindings = await chapterLinkAuditFindings({
    singleNewChapter: auditedChapter,
    citingRecord: audit.section.note.recordId,
    heldSourceLocators: audit.heldSourceLocators,
    reflectionSource: audit.relationship.reflectionSource,
    linkGuard: audit.relationship.linkGuard,
    linkGuardTimeoutMs: audit.relationship.linkGuardTimeoutMs,
  });
  const findings: DraftAuditFinding[] = [
    ...weeklyLogFindings,
    ...draftGeneratedBlockFindings({
      draftBlocks: parsedDraft.blocks,
      briefHeading,
    }),
    ...relationshipFindings,
    ...earlierChapterFindings({
      spliced,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      foldedChapterKeys,
      revisedChapterKey:
        audit.mode.kind === "revise" ? audit.mode.chapterKey : null,
    }),
    ...foldAuditFindings({
      spliced,
      draftBlocks: parsedDraft.blocks,
      section: audit.section,
      sectionHeading: audit.relationship.sectionHeading,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      today: audit.today,
      foldDue: audit.foldDue ?? [],
      recordLogRows: logProjection.visible,
      ordinaryWords: audit.relationship.ordinaryWords ?? [],
      ...(audit.relationship.healthWords === undefined
        ? {}
        : { healthWords: audit.relationship.healthWords }),
    }),
    ...chapterModeAuditFindings({
      mode: audit.mode,
      spliced,
      header: parsedDraft.header,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      plan: audit.plan,
      summaryStem: audit.summaryStem,
      provenanceStem: audit.provenanceStem,
      today: audit.today,
      healthWords: audit.relationship.healthWords,
      summaryMaxLength: audit.summaryMaxLength,
      isPersonRecord: audit.isPersonRecord,
      noteName: audit.noteName,
    }),
    ...factTableAuditFindings({
      staleFacts: audit.staleFacts,
      uncitedFactRows: audit.uncitedFactRows,
      singleNewChapter: auditedChapter,
      draftBlocks: parsedDraft.blocks,
      section: audit.section,
      sectionHeading: audit.relationship.sectionHeading,
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
      weeklyLogRows,
      noteLevel: audit.noteLevel,
    }),
    ...factRetentionAuditFindings({
      singleNewChapter: auditedChapter,
      header: parsedDraft.header,
      draftBlocks: parsedDraft.blocks,
      recordLogRows: logProjection.visible,
      ordinaryWords: audit.relationship.ordinaryWords ?? [],
      sectionHeadingLine: parsedDraft.sectionHeadingLine,
    }),
    ...archetypeSectionPrivacyFindings({
      draftBlocks: parsedDraft.blocks,
      composedSections: audit.archetypeSections ?? [],
      weeklyLogRows,
      noteLevel: audit.noteLevel,
    }),
    ...evidenceLocatorFindings({
      singleNewChapter: auditedChapter,
      draftBlocks: parsedDraft.blocks,
      section: audit.section,
      sectionHeading: audit.relationship.sectionHeading,
      briefHeading,
      heldSourceLocators: audit.heldSourceLocators,
      ...(audit.archetypeSections === undefined
        ? {}
        : { archetypeSections: audit.archetypeSections }),
    }),
    ...linkAuditFindings,
    ...withheldRowClaimFindings({
      singleNewChapter: auditedChapter,
      withheldRowIds: logProjection.withheldIds,
      noteLevel: audit.noteLevel,
    }),
    ...(readyLogRowRecords === null
      ? []
      : patternClaimAuditFindings({
          singleNewChapter: auditedChapter,
          section: audit.section,
          sectionHeading: audit.relationship.sectionHeading,
          openWindow: audit.openWindow,
          recordId: audit.section.note.recordId,
          logRowRecords: readyLogRowRecords,
          recordLogRows,
          reopenRequests: audit.reopenRequests,
          withheldIds: logProjection.withheldIds,
          withdrawnIds: logProjection.withdrawnIds,
        })),
    ...recalledIdeasAuditFindings({
      singleNewChapter: auditedChapter,
      activeLenses: audit.activeLenses ?? [],
    }),
  ];
  return {
    status: findings.length === 0 ? "awaiting-approval" : "findings",
    findings,
    changedLines: spliced.changedLines,
    proposedSummary: draftThroughLineChangeForSection(
      audit.section,
      parsedDraft.header,
    ),
  };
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
  if (parsedDraft.kind !== "ok") {
    return evaluateHeaderOrSectionFailure(parsedDraft, input);
  }
  return evaluateParsedDraft({ audit: input, parsedDraft, briefHeading });
}
