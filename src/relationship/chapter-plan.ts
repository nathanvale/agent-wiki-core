import type { IngestionDeclarations } from "../ingestion/rules.ts";
import type {
  NoteSurfaceFactory,
  ReadOptions,
  RecordId,
  SectionAccess,
  SectionHeading,
  SectionReadOutcome,
} from "../note-surface/rules.ts";
import type { DeclaredCalendar } from "../shared/calendar/rules.ts";
import { readPeopleList } from "../shared/item-store/people-list.ts";
import {
  storeReadRefusalAnswer,
  storeRefusalFromFault,
} from "../shared/item-store/store-refusals.ts";
import type { StoreRefusalAnswer } from "../shared/item-store/store-refusals.ts";
import { formatInstantInTimeZone } from "../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  noInput,
  stringOption,
  wikiOption,
  wikiStoreReadCommand,
} from "../shared/wiki-command.ts";
import type { ChapterPlanEvidenceMix } from "./chapter-plan/evidence-mix/rules.ts";
import {
  auditDraftForPlan,
  buildChapterPlan,
  readDraftFile,
  readItemStoreForPlan,
  resolveRecordForPlan,
} from "./chapter-plan/prepare.ts";
import type {
  ChapterPlanWindow,
  DanglingLocatorChapter,
} from "./chapter-plan/rules.ts";
import { chapterPlanPlainLines } from "./chapter-plan/plain/rules.ts";
import type { DraftAuditAnswer } from "./draft-audit/rules.ts";
import type { ProvenanceCoverageGap } from "./section/provenance/rules.ts";
import type { RelationshipSettings } from "./settings/rules.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const draftOption = stringOption(
  "--draft",
  "Path to a draft relationship section file in plain form to audit against the plan.",
  false,
);

type ChapterPlanCommandOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly sources: IngestionDeclarations["sources"];
  readonly families: readonly string[];
  readonly relationship: RelationshipSettings;
  readonly calendar: DeclaredCalendar;
  readonly noteSurface: NoteSurfaceFactory;
  readonly sectionAccessFor: (wikiRoot: string) => SectionAccess;
  readonly readSection: (
    access: SectionAccess,
    recordId: RecordId,
    section: SectionHeading,
    options?: ReadOptions,
  ) => Promise<SectionReadOutcome>;
};

type ChapterPlanData = ChapterPlanWindow &
  ChapterPlanEvidenceMix & {
    readonly summaryNow: string | null;
    readonly cutoff: string;
    readonly coverageGaps: readonly ProvenanceCoverageGap[];
    readonly danglingLocators: readonly DanglingLocatorChapter[];
    readonly readThrough: number;
    readonly evidenceBasis: string;
    readonly summaryStem: string;
    readonly provenanceStem: string;
    readonly draft?: DraftAuditAnswer;
  };

type ChapterPlanAnswer =
  | {
      readonly kind: "ok";
      readonly message: string;
      readonly data: ChapterPlanData;
    }
  | { readonly kind: "refused"; readonly message: string }
  | StoreRefusalAnswer;

function readSummaryNow(
  headerFields: Readonly<Record<string, unknown>>,
): string | null {
  const raw = Object.hasOwn(headerFields, "summary")
    ? headerFields["summary"]
    : undefined;
  return typeof raw === "string" ? raw : null;
}

function planMessageFor(recordId: string, plan: ChapterPlanWindow): string {
  const span = `${plan.window.firstLocalDate} to ${plan.window.lastLocalDate}`;
  const status = plan.due ? "due" : `not due; due on ${plan.dueOn}`;
  return `Chapter plan for ${recordId}: ${plan.chapterKey} (${span}, ${status}).`;
}

async function loadSectionForPlan(
  wikiRoot: string,
  recordId: string,
  options: ChapterPlanCommandOptions,
): Promise<
  | {
      readonly kind: "ok";
      readonly section: Extract<
        SectionReadOutcome,
        { readonly kind: "read" }
      >["section"];
    }
  | Exclude<ChapterPlanAnswer, { readonly kind: "ok" }>
> {
  const access = options.sectionAccessFor(wikiRoot);
  const recordOutcome = await resolveRecordForPlan(
    access,
    recordId,
    options.families,
  );
  if (recordOutcome.kind === "refused") {
    return { kind: "refused", message: recordOutcome.message };
  }
  if (recordOutcome.kind === "unavailable") {
    return {
      kind: "refused",
      message: surfaceRefusalMessage(recordOutcome.fault),
    };
  }
  const sectionOutcome = await options.readSection(
    access,
    recordId,
    options.relationship.sectionHeading,
  );
  if (sectionOutcome.kind === "refused") {
    const storeRefusal = storeRefusalFromFault(sectionOutcome.fault);
    if (storeRefusal !== null) {
      return storeReadRefusalAnswer(storeRefusal);
    }
    return {
      kind: "refused",
      message: surfaceRefusalMessage(sectionOutcome.fault),
    };
  }
  return { kind: "ok", section: sectionOutcome.section };
}

async function runChapterPlan(
  cli: string,
  wikiRoot: string,
  rawRecordId: string,
  rawDraftPath: string | undefined,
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
  let draftText: string | undefined;
  if (rawDraftPath !== undefined) {
    const draftRead = readDraftFile(rawDraftPath);
    if (!draftRead.ok) {
      return { kind: "refused", message: draftRead.message };
    }
    draftText = draftRead.text;
  }
  const timeZone = options.calendar.timeZone;
  const reflectionSource = options.relationship.reflectionSource;
  if (reflectionSource === undefined) {
    return {
      kind: "refused",
      message:
        "Relationship reflectionSource is missing. Repair: set relationship.reflectionSource and run the command again.",
    };
  }
  const clockOutcome = options.calendar.read();
  if (!clockOutcome.ok) {
    return { kind: "refused", message: clockOutcome.message };
  }
  const storeOutcome = readItemStoreForPlan(cli, options.environment, wikiRoot);
  if (!storeOutcome.ok) {
    return storeOutcome.storeRefusal === undefined
      ? { kind: "refused", message: storeOutcome.message }
      : storeReadRefusalAnswer(storeOutcome.storeRefusal);
  }
  const peopleListOutcome = readPeopleList(wikiRoot);
  if (!peopleListOutcome.ok) {
    return { kind: "refused", message: peopleListOutcome.message };
  }
  const loadedSection = await loadSectionForPlan(wikiRoot, recordId, options);
  if (loadedSection.kind !== "ok") {
    return loadedSection;
  }
  const section = loadedSection.section;
  const projection = buildChapterPlan({
    section,
    recordId,
    now: clockOutcome.instant,
    timeZone,
    reflectionSource,
    relationship: options.relationship,
    sources: options.sources,
    store: storeOutcome,
    peopleListRows: peopleListOutcome.rows,
  });
  const draft =
    draftText === undefined
      ? undefined
      : auditDraftForPlan({
          wikiRoot,
          draftText,
          section,
          projection,
          relationship: options.relationship,
          sources: options.sources,
        });
  const data: ChapterPlanData = {
    ...projection.plan,
    ...projection.evidenceMix,
    summaryNow: readSummaryNow(section.note.context.headerFields),
    cutoff: formatInstantInTimeZone(clockOutcome.instant, timeZone),
    coverageGaps: projection.localGaps,
    danglingLocators: projection.danglingLocators,
    readThrough: storeOutcome.readThrough,
    evidenceBasis: projection.evidenceBasis,
    summaryStem: projection.summaryStem,
    provenanceStem: projection.provenanceStem,
    ...(draft === undefined ? {} : { draft }),
  };
  return {
    kind: "ok",
    message: planMessageFor(recordId, projection.plan),
    data,
  };
}

export function chapterPlanFor<const Cli extends string>(
  cli: Cli,
  options: ChapterPlanCommandOptions,
) {
  const identity: `${Cli}.chapter.plan` = `${cli}.chapter.plan`;
  return wikiStoreReadCommand(
    {
      identity,
      route: ["chapter", "plan"],
      summary:
        "Plan the next chapter window for one record without changing the wiki or item store.",
      noteSurface: options.noteSurface,
      plain: chapterPlanPlainLines,
    },
    { ...noInput, options: [wikiOption, recordOption, draftOption] } as const,
    (wikiRoot, parsed) =>
      runChapterPlan(
        cli,
        wikiRoot,
        parsed["--record"],
        parsed["--draft"],
        options,
      ),
  );
}
