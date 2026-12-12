import { resolveFiledRecord } from "../../shared/record-resolution.ts";
import type { UnattendedMode } from "../../shared/unattended/rules.ts";
import { recordChapterKeysForSection } from "../chapter-keys/rules.ts";
import { detectorSpansFor } from "../pattern/decisions/rules.ts";
import type {
  RelationshipPlanCommandOptions,
  RelationshipPlanContext,
} from "../plan-prepare.ts";
import {
  type WeeklyLogDraftAuditAnswer,
  auditWeeklyLogDraft,
} from "./plan/draft-audit/rules.ts";
import { unattendedRowFindings } from "./plan/draft-audit/unattended/rules.ts";

export async function auditWeeklyLogDraftInContext(input: {
  readonly context: RelationshipPlanContext;
  readonly draftText: string;
  readonly unattended: UnattendedMode;
  readonly options: Pick<
    RelationshipPlanCommandOptions,
    "sources" | "relationship"
  > & { readonly excludedSources: ReadonlySet<string> };
}): Promise<WeeklyLogDraftAuditAnswer> {
  const { context, draftText, options } = input;
  const existingRows =
    context.weeklyLog.kind === "valid" ? context.weeklyLog.rows : [];
  const existingFiles =
    context.weeklyLog.kind === "valid" ? context.weeklyLog.files : [];
  const targetChapterKeys = recordChapterKeysForSection(context.parsedSection);
  return auditWeeklyLogDraft({
    draftText,
    today: context.today,
    targetRecordId: context.recordId,
    existingFiles,
    existingRows,
    resolveRecord: (id) =>
      resolveFiledRecord(context.filed, id).kind === "one"
        ? "found"
        : "missing",
    chapterKeysForRecord: (id) =>
      id === context.recordId ? targetChapterKeys : null,
    declaredSources: new Set(Object.keys(options.sources)),
    heldSourceLocators: context.heldSourceLocators,
    labelWords: options.relationship.labelWords ?? [],
    archetypeTable: context.archetypeTable,
    recordArchetypes: new Set(context.archetypes),
    expectedLevel: context.noteLevel,
    detectorSpans: detectorSpansFor({
      approvedChapters: context.approvedChapters,
      openWindow: context.plan.window,
    }),
    unattendedRowFindings: (rows) =>
      input.unattended.kind === "attended"
        ? []
        : unattendedRowFindings({
            rows,
            existingRows,
            heldSourceLocators: context.heldSourceLocators,
            excludedSources: options.excludedSources,
          }),
    ...(options.relationship.linkGuard === undefined
      ? {}
      : { linkGuard: options.relationship.linkGuard }),
    ...(options.relationship.linkGuardTimeoutMs === undefined
      ? {}
      : { linkGuardTimeoutMs: options.relationship.linkGuardTimeoutMs }),
  });
}
