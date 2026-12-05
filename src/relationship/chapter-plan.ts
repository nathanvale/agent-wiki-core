import { resolve } from "node:path";
import { command } from "agent-cli-kernel";
import type {
  NoteSurfaceFactory,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionHeading,
  SectionReadOutcome,
} from "../note-surface/rules.ts";
import { selectItemStore } from "../shared/item-store/identity.ts";
import { readItemStore } from "../shared/item-store/read.ts";
import {
  formatInstantInTimeZone,
  localDayOf,
} from "../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../shared/record-resolution.ts";
import { sealOfBlock } from "../shared/section-seals.ts";
import { wikiStateFolders } from "../shared/state-folders.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import {
  noInput,
  preconditionUnmet,
  refused,
  report,
  stringOption,
  succeeded,
  wikiOption,
  wikiStations,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import type { ChapterPlanWindow } from "./chapter-plan/rules.ts";
import {
  chapterPlanPlainLines,
  lastApprovedChapterWindow,
  planChapterWindow,
} from "./chapter-plan/rules.ts";
import { parseRelationshipSection } from "./section/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

type ChapterPlanCommandOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly families: readonly string[];
  readonly relationship: RelationshipSettings;
  readonly noteSurface: NoteSurfaceFactory;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
  readonly readSection: (
    access: SectionAccess,
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
  ) => Promise<SectionReadOutcome>;
};

type ChapterPlanData = ChapterPlanWindow & {
  readonly summaryNow: string | null;
  readonly cutoff: string;
};

type ChapterPlanAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: ChapterPlanData;
    }
  | { readonly kind: "refused"; readonly message: string };

function readSummaryNow(
  headerFields: Readonly<Record<string, unknown>>,
): string | null {
  const raw = Object.hasOwn(headerFields, "summary")
    ? headerFields["summary"]
    : undefined;
  return typeof raw === "string" ? raw : null;
}

function captureClock(
  clock: (() => Date) | undefined,
):
  | { readonly ok: true; readonly now: Date }
  | { readonly ok: false; readonly message: string } {
  const now = clock === undefined ? new Date() : clock();
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return {
      ok: false,
      message:
        "The configured clock returned an invalid instant. Repair: return a valid Date from relationship.clock and run the command again.",
    };
  }
  return { ok: true, now };
}

function checkItemStoreReadable(
  cli: string,
  environment: Readonly<Record<string, string | undefined>>,
  wikiRoot: string,
): string | null {
  const folders = wikiStateFolders(cli, environment, wikiRoot);
  if (!folders.resolved) return folders.message;
  const selected = selectItemStore(wikiRoot, folders.itemStore);
  if (!selected.ok) return selected.message;
  const stored = readItemStore(selected.selection);
  return stored.kind === "refused" ? stored.message : null;
}

async function resolveRecordForPlan(
  access: SectionAccess,
  recordId: string,
  families: readonly string[],
): Promise<string | null> {
  const listed = await filedRecords(access.surface);
  if (!listed.ok) return surfaceRefusalMessage(listed.fault);
  const resolution = resolveFiledRecord(listed.filed, recordId);
  if (resolution.kind === "one") return null;
  if (resolution.kind === "refused") {
    return surfaceRefusalMessage(resolution.fault);
  }
  if (resolution.kind === "shared") {
    return `Record "${recordId}" is shared by more than one filed record. Repair: give each filed record a unique record_id, then run the command again.`;
  }
  const familyList = families.join(", ");
  return `Record "${recordId}" was not found among filed records of enabled families (${familyList}). Repair: pass --record the record_id of one filed record in an enabled family and run the command again.`;
}

function planMessageFor(recordId: string, plan: ChapterPlanWindow): string {
  const span = `${plan.window.firstLocalDate} to ${plan.window.lastLocalDate}`;
  const status = plan.due ? "due" : `not due; closes ${plan.dueOn}`;
  return `Chapter plan for ${recordId}: ${plan.chapterKey} (${span}, ${status}).`;
}

async function runChapterPlan(
  cli: string,
  wikiRoot: string,
  rawRecordId: string,
  options: ChapterPlanCommandOptions,
): Promise<ChapterPlanAnswer> {
  const recordId = rawRecordId.trim();
  if (recordId === "") {
    return {
      kind: "refused",
      message:
        "Record ID cannot be blank. Repair: pass --record a non-empty record_id and run the command again.",
    };
  }
  const timeZone = options.relationship.timeZone;
  if (timeZone === undefined) {
    return {
      kind: "refused",
      message:
        "Relationship timeZone is missing. Repair: set relationship.timeZone and run the command again.",
    };
  }
  const clockOutcome = captureClock(options.relationship.clock);
  if (!clockOutcome.ok) {
    return { kind: "refused", message: clockOutcome.message };
  }
  const storeFault = checkItemStoreReadable(cli, options.environment, wikiRoot);
  if (storeFault !== null) {
    return { kind: "refused", message: storeFault };
  }
  const access = options.sectionAccessFor(wikiRoot);
  const recordFault = await resolveRecordForPlan(
    access,
    recordId,
    options.families,
  );
  if (recordFault !== null) {
    return { kind: "refused", message: recordFault };
  }
  const sectionOutcome = await options.readSection(
    access,
    recordId,
    options.relationship.sectionHeading,
  );
  if (sectionOutcome.kind === "refused") {
    return {
      kind: "refused",
      message: surfaceRefusalMessage(sectionOutcome.fault),
    };
  }
  const parsed = parseRelationshipSection(
    sectionOutcome.section,
    options.relationship.sectionHeading,
    { sealOf: sealOfBlock },
  );
  const plan = planChapterWindow({
    today: localDayOf(clockOutcome.now, timeZone),
    timeZone,
    chapterLength: options.relationship.chapterLength ?? "quarterly",
    latestApprovedWindow: lastApprovedChapterWindow(parsed),
  });
  const data: ChapterPlanData = {
    ...plan,
    summaryNow: readSummaryNow(
      sectionOutcome.section.note.context.headerFields,
    ),
    cutoff: formatInstantInTimeZone(clockOutcome.now, timeZone),
  };
  return {
    kind: "ok",
    message: planMessageFor(recordId, plan),
    data,
  };
}

export function chapterPlanFor<const Cli extends string>(
  cli: Cli,
  options: ChapterPlanCommandOptions,
) {
  const identity: `${Cli}.chapter.plan` = `${cli}.chapter.plan`;
  return command({
    identity,
    route: ["chapter", "plan"],
    summary:
      "Plan the next chapter window for one record without changing the wiki or item store.",
    input: { ...noInput, options: [wikiOption, recordOption] },
    capabilities: {},
    stations: wikiStations(identity),
    plain: chapterPlanPlainLines,
    run: async (parsed, context) => {
      const profile = surfaceProfileFor(
        options.noteSurface,
        resolve(parsed["--wiki"]),
      );
      const outcome = await withWikiRoot(
        parsed["--wiki"],
        async (wikiRoot) =>
          runChapterPlan(cli, wikiRoot, parsed["--record"], options),
        profile,
      );
      if (!outcome.ok) {
        return context.result(preconditionUnmet(identity), outcome.refusal);
      }
      if (outcome.value.kind === "refused") {
        return context.result(
          preconditionUnmet(identity),
          refused(outcome.value.message),
        );
      }
      return context.result(
        succeeded(identity),
        report(outcome.value.message, outcome.value.data),
      );
    },
  });
}
