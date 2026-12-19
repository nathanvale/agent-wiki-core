import { readFamilyFindings } from "../family/check-read.ts";
import type { FamilyCheckCommandOptions } from "../family/check-read.ts";
import { formatSectionFindingLine } from "../family/section-finding-line.ts";
import { sealFindingsForSection } from "../family/surface-seal-check.ts";
import type { IngestionOption } from "../ingestion/option.ts";
import { runPreparedBatchPush } from "../ingestion/push-batch.ts";
import { obsidianNoteSurface } from "../note-surface/obsidian.ts";
import type {
  NoteSurfaceFactory,
  SectionHeading,
} from "../note-surface/rules.ts";
import { createSectionAccessFor } from "../note-section/access.ts";
import {
  matchedSectionEntriesOf,
  publishSection,
  readSection,
} from "../note-section/section.ts";
import { briefRefreshFor } from "../relationship/brief-refresh.ts";
import { chapterApplyFor } from "../relationship/chapter-apply.ts";
import type {
  ChapterApplyCommandOptions,
  ChapterReopenStoreSeam,
} from "../relationship/chapter-apply/prepare.ts";
import { chapterPlanFor } from "../relationship/chapter-plan.ts";
import { chapterReopenFor } from "../relationship/chapter-reopen.ts";
import { chapterShowFor } from "../relationship/chapter-show.ts";
import { evidenceShowFor } from "../relationship/evidence-show.ts";
import { wikiHighestLevelOf } from "../relationship/privacy/rules.ts";
import { readStateReport } from "../ingestion/state-report/read.ts";
import { reflectionAddFor } from "../relationship/reflection/add.ts";
import { rhythmStatusFor } from "../relationship/rhythm-status.ts";
import { readRhythmRecords } from "../relationship/rhythm-status/records.ts";
import type { RelationshipSettings } from "../relationship/settings/rules.ts";
import { weeklyLogApplyFor } from "../relationship/weekly-log/apply.ts";
import { weeklyLogPlanFor } from "../relationship/weekly-log/plan.ts";
import {
  assertCalendars,
  type CalendarSettings,
  type Calendars,
  type DeclaredCalendar,
} from "../shared/calendar/rules.ts";
import type { SuiteFolder } from "../shared/state-folders.ts";
import type { WikiWriteSeam } from "../shared/wiki-write.ts";
import { refusalLine } from "../shared/refusal-line.ts";

export function commandOwnedSectionsFor(options: {
  readonly relationship?: Pick<RelationshipSettings, "sectionHeading">;
  readonly commandOwnedSections?: readonly SectionHeading[];
}): readonly SectionHeading[] | undefined {
  if (options.relationship === undefined) return options.commandOwnedSections;
  const heading = options.relationship.sectionHeading;
  const existing = options.commandOwnedSections ?? [];
  return existing.includes(heading) ? existing : [...existing, heading];
}

type ChapterMountOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly noteSurface: NoteSurfaceFactory;
  readonly calendars: Calendars;
  readonly commandOwnedSections?: readonly SectionHeading[];
  readonly weeklyLogApplyFileSeam?: WikiWriteSeam;
  readonly chapterReopenStoreSeam?: ChapterReopenStoreSeam;
};

function chapterApplyOptionsFor(input: {
  readonly options: ChapterMountOptions;
  readonly ingestion: IngestionOption;
  readonly relationship: RelationshipSettings;
  readonly calendar: DeclaredCalendar;
}): ChapterApplyCommandOptions {
  const { options, ingestion, relationship, calendar } = input;
  const accessFor = (wikiRoot: string) =>
    createSectionAccessFor(
      {
        ...options,
        ingestion,
        calendar: options.calendars.ingestion,
        relationshipHighestLevel: wikiHighestLevelOf(relationship),
      },
      wikiRoot,
    );
  return {
    environment: options.environment,
    ...(options.suite === undefined ? {} : { suite: options.suite }),
    sources: ingestion.sources,
    families: ingestion.families,
    state: ingestion.state,
    relationship,
    calendar,
    noteSurface: options.noteSurface,
    sectionAccessFor: accessFor,
    readSection,
    publishSection,
    matchedEntriesOf: matchedSectionEntriesOf,
    formatSectionFindingLine,
    sealFindingsFor: (note, matched, missing, sealOptions) =>
      sealFindingsForSection(note, matched, missing, sealOptions).flatMap(
        (finding) =>
          finding.check === "seal" &&
          (finding.kind === "seal-broken" || finding.kind === "seal-missing")
            ? [
                {
                  path: finding.path,
                  check: finding.check,
                  kind: finding.kind,
                  detail: finding.detail,
                },
              ]
            : [],
      ),
    ...(options.chapterReopenStoreSeam === undefined
      ? {}
      : { reopenStoreSeam: options.chapterReopenStoreSeam }),
  };
}

export function chapterCommandsFor<const Cli extends string>(input: {
  readonly cli: Cli;
  readonly options: ChapterMountOptions;
  readonly ingestion: IngestionOption;
  readonly relationship: RelationshipSettings;
  readonly calendar: DeclaredCalendar;
  readonly familyCheck: FamilyCheckCommandOptions;
}) {
  const { cli, options, ingestion, relationship, calendar, familyCheck } =
    input;
  const applyOptions = chapterApplyOptionsFor({
    options,
    ingestion,
    relationship,
    calendar,
  });
  const accessFor = applyOptions.sectionAccessFor;
  const excludedSources: ReadonlySet<string> = new Set(
    [relationship.reflectionSource, ingestion.ownWordsSource].flatMap(
      (source) => (source === undefined ? [] : [source]),
    ),
  );
  const suiteOption =
    options.suite === undefined ? {} : { suite: options.suite };
  const recordsOptions = {
    cli,
    environment: options.environment,
    ...suiteOption,
    sources: ingestion.sources,
    kinds: ingestion.kinds,
    families: ingestion.families,
    relationship,
    calendar,
    sectionAccessFor: accessFor,
    readSection,
  };
  return [
    rhythmStatusFor(cli, {
      environment: options.environment,
      ...suiteOption,
      calendar,
      readStateReport: () =>
        readStateReport({
          ingestion,
          environment: options.environment,
          cli,
          ...suiteOption,
        }),
      readRecords: (wikiRoot, run) =>
        readRhythmRecords(recordsOptions, wikiRoot, run),
      readFamilyFindings: (wikiRoot, storeUse) =>
        readFamilyFindings({ cli, wikiRoot, options: familyCheck, storeUse }),
    }),
    chapterPlanFor(cli, {
      environment: options.environment,
      ...suiteOption,
      sources: ingestion.sources,
      families: ingestion.families,
      relationship,
      calendar,
      noteSurface: options.noteSurface,
      sectionAccessFor: accessFor,
      readSection,
      matchedEntriesOf: matchedSectionEntriesOf,
    }),
    chapterApplyFor(cli, applyOptions),
    chapterReopenFor(cli, {
      cli,
      environment: options.environment,
      ...suiteOption,
      families: ingestion.families,
      state: ingestion.state,
      relationship,
      calendar,
      noteSurface: options.noteSurface,
      sectionAccessFor: accessFor,
      readSection,
      publishSection,
      matchedEntriesOf: matchedSectionEntriesOf,
    }),
    briefRefreshFor(cli, {
      ...applyOptions,
      cli,
      declarations: ingestion,
      ...(options.weeklyLogApplyFileSeam === undefined
        ? {}
        : { fileSeam: options.weeklyLogApplyFileSeam }),
    }),
    chapterShowFor(cli, {
      environment: options.environment,
      ...suiteOption,
      families: ingestion.families,
      relationship,
      noteSurface: options.noteSurface,
      sectionAccessFor: accessFor,
    }),
    evidenceShowFor(cli, {
      environment: options.environment,
      ...suiteOption,
      sources: ingestion.sources,
      families: ingestion.families,
      relationship,
      calendar,
      noteSurface: options.noteSurface,
      sectionAccessFor: accessFor,
    }),
    weeklyLogPlanFor(cli, {
      environment: options.environment,
      ...suiteOption,
      excludedSources,
      sources: ingestion.sources,
      kinds: ingestion.kinds,
      families: ingestion.families,
      relationship,
      calendar,
      noteSurface: options.noteSurface,
      sectionAccessFor: accessFor,
      readSection,
    }),
    weeklyLogApplyFor(cli, {
      environment: options.environment,
      ...suiteOption,
      excludedSources,
      sources: ingestion.sources,
      families: ingestion.families,
      state: ingestion.state,
      relationship,
      calendar,
      noteSurface: options.noteSurface,
      sectionAccessFor: accessFor,
      readSection,
      ...(options.weeklyLogApplyFileSeam === undefined
        ? {}
        : { fileSeam: options.weeklyLogApplyFileSeam }),
    }),
    reflectionAddFor(cli, {
      environment: options.environment,
      ...suiteOption,
      declarations: ingestion,
      state: ingestion.state,
      relationship,
      calendar,
      noteSurface: options.noteSurface,
      runPreparedBatchPush,
    }),
  ] as const;
}

export function chapterApplyWithReopenSeam<const Cli extends string>(input: {
  readonly cli: Cli;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly ingestion: IngestionOption;
  readonly relationship: RelationshipSettings;
  readonly calendarSettings: CalendarSettings;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
  readonly chapterReopenStoreSeam: ChapterReopenStoreSeam;
}): ReturnType<typeof chapterApplyFor<Cli>> {
  const calendars = assertCalendars(input.calendarSettings);
  if (calendars.zone !== "declared") {
    throw new Error(
      refusalLine({
        problem: "Expected declared calendar zone for chapter apply seam.",
        repair:
          "set calendarTimeZone or relationshipTimeZone to a valid time zone.",
      }),
    );
  }
  const commandOwnedSections = commandOwnedSectionsFor({
    relationship: input.relationship,
    ...(input.commandOwnedSections === undefined
      ? {}
      : { commandOwnedSections: input.commandOwnedSections }),
  });
  const applyOptions = chapterApplyOptionsFor({
    options: {
      environment: input.environment,
      noteSurface: input.noteSurface ?? obsidianNoteSurface,
      calendars,
      ...(commandOwnedSections === undefined ? {} : { commandOwnedSections }),
      chapterReopenStoreSeam: input.chapterReopenStoreSeam,
    },
    ingestion: input.ingestion,
    relationship: input.relationship,
    calendar: calendars.relationship,
  });
  return chapterApplyFor(input.cli, applyOptions);
}
