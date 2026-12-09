import { resolveFiledRecord } from "../../shared/record-resolution.ts";
import { composedArchetypesFor } from "../archetypes/composed/rules.ts";
import {
  type ArchetypeName,
  parseArchetypeName,
} from "../archetypes/table/text/rules.ts";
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

function activeRecordArchetypesOf(
  context: RelationshipPlanContext,
): ReadonlySet<ArchetypeName> {
  const table = context.archetypeTable;
  if (table === null) return new Set();
  const active = new Set<ArchetypeName>();
  for (const name of composedArchetypesFor(
    context.section.note.context.headerFields,
    table,
  )) {
    const parsed = parseArchetypeName(name);
    if (parsed !== null && table.archetypes.get(parsed)?.retired !== true) {
      active.add(parsed);
    }
  }
  return active;
}

export async function auditWeeklyLogDraftInContext(input: {
  readonly context: RelationshipPlanContext;
  readonly draftText: string;
  readonly options: Pick<
    RelationshipPlanCommandOptions,
    "sources" | "relationship"
  >;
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
    recordArchetypes: activeRecordArchetypesOf(context),
    expectedLevel: context.noteLevel,
    detectorSpans: detectorSpansFor({
      approvedChapters: context.approvedChapters,
      openWindow: context.plan.window,
    }),
    ...(options.relationship.linkGuard === undefined
      ? {}
      : { linkGuard: options.relationship.linkGuard }),
    ...(options.relationship.linkGuardTimeoutMs === undefined
      ? {}
      : { linkGuardTimeoutMs: options.relationship.linkGuardTimeoutMs }),
  });
}
