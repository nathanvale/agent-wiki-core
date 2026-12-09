import type { RecordId } from "../../note-surface/rules.ts";
import type { StoreRefusalAnswer } from "../../shared/item-store/store-refusals.ts";
import {
  noInput,
  stringOption,
  wikiOption,
  wikiStoreReadCommand,
} from "../../shared/wiki-command.ts";
import {
  type RelationshipPlanCommandOptions,
  type RelationshipPlanContext,
  preparePlanCommandContext,
} from "../plan-prepare.ts";
import { auditWeeklyLogDraftInContext } from "./plan-audit.ts";
import { weeklyLogPlanPlainLines } from "./plain/rules.ts";
import type { WeeklyLogDraftAuditAnswer } from "./plan/draft-audit/rules.ts";
import { type WeeklyLogPlan, buildWeeklyLogPlan } from "./plan/rules.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const draftOption = stringOption(
  "--draft",
  "Path to a headerless TSV file of weekly log rows to audit before appending.",
  false,
);

type WeeklyLogPlanData = WeeklyLogPlan & {
  readonly draft?: WeeklyLogDraftAuditAnswer;
};

type WeeklyLogPlanAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: WeeklyLogPlanData;
    }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer;

function planMessageFor(recordId: RecordId, data: WeeklyLogPlanData): string {
  const uncitedCount = data.uncited.length;
  const uncitedText = `${String(uncitedCount)} uncited item${uncitedCount === 1 ? "" : "s"}`;
  if (data.draft === undefined) {
    return `Weekly log plan for ${recordId}: ${uncitedText}.`;
  }
  if (data.draft.status === "awaiting-approval") {
    return `Weekly log plan for ${recordId}: ${uncitedText}; draft rows await the owner's approval.`;
  }
  const count = data.draft.findings.length;
  return `Weekly log plan for ${recordId}: ${uncitedText}; draft has ${String(count)} finding${count === 1 ? "" : "s"}.`;
}

async function buildWeeklyLogPlanAnswer(input: {
  readonly context: RelationshipPlanContext;
  readonly options: RelationshipPlanCommandOptions;
}): Promise<WeeklyLogPlanAnswer> {
  const { context, options } = input;
  const logRead = context.weeklyLog;
  const existingRows = logRead.kind === "valid" ? logRead.rows : [];
  const plan = buildWeeklyLogPlan({
    recordId: context.recordId,
    noteLevel: context.noteLevel,
    today: context.today,
    cutoffMilliseconds: context.now.getTime(),
    timeZone: context.timeZone,
    reflectionSource: context.reflectionSource,
    window: context.plan.window,
    chapterLength: context.plan.chapterLength,
    eligibleItems: context.eligibleItems,
    heldSourceLocators: context.heldSourceLocators,
    rows: existingRows,
  });
  const draft =
    context.draftText === undefined
      ? undefined
      : await auditWeeklyLogDraftInContext({
          context,
          draftText: context.draftText,
          options,
        });
  const data: WeeklyLogPlanData = {
    ...plan,
    ...(draft === undefined ? {} : { draft }),
  };
  return {
    kind: "ok",
    message: planMessageFor(context.recordId, data),
    data,
  };
}

async function runWeeklyLogPlan(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly rawDraftPath: string | undefined;
  readonly options: RelationshipPlanCommandOptions;
}): Promise<WeeklyLogPlanAnswer> {
  const { cli, wikiRoot, rawRecordId, rawDraftPath, options } = input;
  const prepared = await preparePlanCommandContext({
    cli,
    wikiRoot,
    rawRecordId,
    draftMode:
      rawDraftPath === undefined
        ? { kind: "plan-only" }
        : { kind: "audit-draft", draftPath: rawDraftPath, rejectBom: true },
    environment: options.environment,
    sources: options.sources,
    families: options.families,
    relationship: options.relationship,
    calendar: options.calendar,
    sectionAccessFor: options.sectionAccessFor,
    readSection: options.readSection,
  });
  if (prepared.kind !== "ok") return prepared;
  return buildWeeklyLogPlanAnswer({
    context: prepared.context,
    options,
  });
}

export function weeklyLogPlanFor<const Cli extends string>(
  cli: Cli,
  options: RelationshipPlanCommandOptions,
) {
  const identity: `${Cli}.weekly-log.plan` = `${cli}.weekly-log.plan`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["weekly-log", "plan"],
      summary:
        "Plan weekly log updates for one record without changing the wiki or item store.",
      noteSurface: options.noteSurface,
      plain: weeklyLogPlanPlainLines,
    },
    { ...noInput, options: [wikiOption, recordOption, draftOption] } as const,
    (wikiRoot, parsed) =>
      runWeeklyLogPlan({
        cli,
        wikiRoot,
        rawRecordId: parsed["--record"],
        rawDraftPath: parsed["--draft"],
        options,
      }),
  );
}
