import type { RecordId } from "../../note-surface/rules.ts";
import { scheduledSourcesOf } from "../../shared/item-store/late-item.ts";
import type { StoreRefusalAnswer } from "../../shared/item-store/store-refusals.ts";
import {
  type UnattendedMode,
  unattendedModeOf,
  unattendedOption,
} from "../../shared/unattended/rules.ts";
import {
  noInput,
  stringOption,
  wikiOption,
  wikiStoreReadCommand,
} from "../../shared/wiki-command.ts";
import {
  type RelationshipPlanContext,
  preparePlanCommandContext,
} from "../plan-prepare.ts";
import {
  type WeeklyCheckInAnswer,
  type WeeklyCheckInCommandOptions,
  runWeeklyLogCheckIn,
} from "./check-in/prepare.ts";
import { auditWeeklyLogDraftInContext } from "./plan-audit.ts";
import { weeklyLogPlanPlainLines } from "./plain/rules.ts";
import type { WeeklyLogDraftAuditAnswer } from "./plan/draft-audit/rules.ts";
import { type WeeklyLogPlan, buildWeeklyLogPlan } from "./plan/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  false,
);

const draftOption = stringOption(
  "--draft",
  "Path to a headerless TSV file of weekly log rows to audit before appending.",
  false,
);

const checkInOption = {
  name: "--check-in",
  aliases: [],
  summary:
    "List records seen in an ISO week with check-in questions, captured reflections, rows, pending suggestions, and overdue next-time notes.",
  required: false,
  repeatable: false,
  value: null,
} as const;

const weekOption = stringOption(
  "--week",
  "Target ISO week (YYYY-Www) for --check-in. Defaults to the current ISO week.",
  false,
  16,
);

const weeklyLogPlanConstraints = [
  { kind: "exclusive", members: ["--record", "--check-in"] },
  { kind: "requires", ifPresent: "--week", thenPresent: "--check-in" },
  { kind: "requires", ifPresent: "--draft", thenPresent: "--record" },
  { kind: "requires", ifPresent: "--unattended", thenPresent: "--draft" },
] as const;

type WeeklyLogPlanCommandOptions = WeeklyCheckInCommandOptions & {
  readonly excludedSources: ReadonlySet<string>;
};

type WeeklyLogPlanMode =
  | {
      readonly kind: "record";
      readonly rawRecordId: string;
      readonly rawDraftPath: string | undefined;
    }
  | {
      readonly kind: "check-in";
      readonly rawWeek: string | undefined;
    };

type WeeklyLogPlanData = WeeklyLogPlan & {
  readonly draft?: WeeklyLogDraftAuditAnswer;
};

type WeeklyLogPlanAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: WeeklyLogPlanData;
    }
  | WeeklyCheckInAnswer
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer;

function parseWeeklyLogPlanMode(parsed: {
  readonly "--record"?: string;
  readonly "--draft"?: string;
  readonly "--check-in"?: boolean;
  readonly "--week"?: string;
}): WeeklyLogPlanMode | null {
  if (parsed["--check-in"] === true) {
    return {
      kind: "check-in",
      rawWeek: parsed["--week"],
    };
  }
  if (parsed["--record"] !== undefined) {
    return {
      kind: "record",
      rawRecordId: parsed["--record"],
      rawDraftPath: parsed["--draft"],
    };
  }
  return null;
}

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

export function weeklyLogPlanOf(
  context: RelationshipPlanContext,
  scheduledSources: ReadonlySet<string>,
): WeeklyLogPlan {
  const logRead = context.weeklyLog;
  return buildWeeklyLogPlan({
    recordId: context.recordId,
    noteLevel: context.noteLevel,
    today: context.today,
    cutoffMilliseconds: context.now.getTime(),
    timeZone: context.timeZone,
    reflectionSource: context.reflectionSource,
    window: context.plan.window,
    chapterLength: context.plan.chapterLength,
    eligibleItems: context.eligibleItems,
    scheduledSources,
    heldSourceLocators: context.heldSourceLocators,
    rows: logRead.kind === "valid" ? logRead.rows : [],
  });
}

async function buildWeeklyLogPlanAnswer(input: {
  readonly context: RelationshipPlanContext;
  readonly unattended: UnattendedMode;
  readonly options: WeeklyLogPlanCommandOptions;
}): Promise<WeeklyLogPlanAnswer> {
  const { context, options } = input;
  const plan = weeklyLogPlanOf(context, scheduledSourcesOf(options.sources));
  const draft =
    context.draftText === undefined
      ? undefined
      : await auditWeeklyLogDraftInContext({
          context,
          draftText: context.draftText,
          unattended: input.unattended,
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

async function runWeeklyLogPlanForRecord(input: {
  readonly cli: string;
  readonly wikiRoot: string;
  readonly rawRecordId: string;
  readonly rawDraftPath: string | undefined;
  readonly unattended: UnattendedMode;
  readonly options: WeeklyLogPlanCommandOptions;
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
    unattended: input.unattended,
    options,
  });
}

export function weeklyLogPlanFor<const Cli extends string>(
  cli: Cli,
  options: WeeklyLogPlanCommandOptions,
) {
  const identity: `${Cli}.weekly-log.plan` = `${cli}.weekly-log.plan`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["weekly-log", "plan"],
      summary:
        "Plan weekly log updates for one record or run a weekly check-in without changing the wiki or item store.",
      group: "Relationships",
      noteSurface: options.noteSurface,
      plain: weeklyLogPlanPlainLines,
    },
    {
      ...noInput,
      options: [
        wikiOption,
        recordOption,
        draftOption,
        checkInOption,
        weekOption,
        unattendedOption,
      ],
      constraints: weeklyLogPlanConstraints,
    } as const,
    (wikiRoot, parsed) => {
      const mode = parseWeeklyLogPlanMode(parsed);
      if (mode === null) {
        return {
          kind: "refused",
          message: refusalLine({
            problem: "Choose either --record <ID> or --check-in.",
            repair:
              "pass --record <record_id> to plan one record, or --check-in to run a weekly check-in.",
          }),
        };
      }
      switch (mode.kind) {
        case "record":
          return runWeeklyLogPlanForRecord({
            cli,
            wikiRoot,
            rawRecordId: mode.rawRecordId,
            rawDraftPath: mode.rawDraftPath,
            unattended: unattendedModeOf({
              option: parsed["--unattended"],
              environment: options.environment,
            }),
            options,
          });
        case "check-in":
          return runWeeklyLogCheckIn({
            cli,
            wikiRoot,
            rawWeek: mode.rawWeek,
            options,
          });
        default: {
          const unhandled: never = mode;
          return unhandled;
        }
      }
    },
  );
}
