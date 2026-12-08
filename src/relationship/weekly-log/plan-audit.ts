import { resolveFiledRecord } from "../../shared/record-resolution.ts";
import type {
  RelationshipPlanCommandOptions,
  RelationshipPlanContext,
} from "../plan-prepare.ts";
import {
  type WeeklyLogDraftAuditAnswer,
  auditWeeklyLogDraft,
} from "./plan/draft-audit/rules.ts";

function chapterKeysOfSection(
  blocks: readonly {
    readonly kind: string;
    readonly title?: { readonly key: string | null };
  }[],
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const block of blocks) {
    if (
      block.kind === "chapter" &&
      block.title !== undefined &&
      block.title.key !== null
    ) {
      keys.add(block.title.key);
    }
  }
  return keys;
}

export function auditWeeklyLogDraftInContext(input: {
  readonly context: RelationshipPlanContext;
  readonly draftText: string;
  readonly options: Pick<
    RelationshipPlanCommandOptions,
    "sources" | "relationship"
  >;
}): WeeklyLogDraftAuditAnswer {
  const { context, draftText, options } = input;
  const existingRows =
    context.weeklyLog.kind === "valid" ? context.weeklyLog.rows : [];
  const existingFiles =
    context.weeklyLog.kind === "valid" ? context.weeklyLog.files : [];
  const targetChapterKeys = chapterKeysOfSection(context.parsedSection.blocks);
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
  });
}
