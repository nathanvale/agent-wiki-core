import { familyCheckFor } from "../family/check.ts";
import { familyDriftFor } from "../family/drift.ts";
import { familyExampleFor } from "../family/example.ts";
import { familyListFor } from "../family/list.ts";
import { sealFindingsForSection } from "../family/surface-seal-check.ts";
import { assertFamilyOptions, familyRenderFor } from "../family/render.ts";
import type { FamilyOptions } from "../family/render.ts";
import type { FamilyCheckOptions } from "../family/rules.ts";
import { ingestionCauses } from "../ingestion/causes/rules.ts";
import { assertIngestionOption } from "../ingestion/option.ts";
import type { IngestionOption } from "../ingestion/option.ts";
import { ingestionBatchPlanFor } from "../ingestion/plan.ts";
import { ingestionBatchPushFor } from "../ingestion/push.ts";
import { assertIngestionDeclarations } from "../ingestion/rules.ts";
import type { IngestionDeclarations } from "../ingestion/rules.ts";
import { stateReportFor } from "../ingestion/state-report.ts";
import { itemStoreSummaryFor } from "../ingestion/summary.ts";
import { notesCauses } from "../note/causes.ts";
import { noteCheckFor } from "../note/check.ts";
import type { NoteCheckOptions } from "../note/check.ts";
import { noteCreateFor } from "../note/create.ts";
import { noteFileFor } from "../note/file.ts";
import { checkRecordId, checkSharedNoteName } from "../note-name/record-id.ts";
import type {
  NoteSurfaceFactory,
  SectionAccess,
  SectionHeading,
} from "../note-surface/rules.ts";
import { createSectionAccessFor } from "../note-section/access.ts";
import {
  matchedSectionEntriesOf,
  publishSection,
  readSection,
} from "../note-section/section.ts";
import { obsidianNoteSurface } from "../note-surface/obsidian.ts";
import { relationshipCauses } from "../relationship/causes.ts";
import { chapterApplyFor } from "../relationship/chapter-apply.ts";
import { chapterPlanFor } from "../relationship/chapter-plan.ts";
import { weeklyLogApplyFor } from "../relationship/weekly-log/apply.ts";
import { weeklyLogPlanFor } from "../relationship/weekly-log/plan.ts";
import { relationshipRulesFor } from "../relationship/rules.ts";
import { assertRelationshipSettings } from "../relationship/settings/rules.ts";
import type { RelationshipSettings } from "../relationship/settings/rules.ts";
import { assertCalendars } from "../shared/calendar/rules.ts";
import type {
  CalendarSettings,
  Calendars,
  DeclaredCalendar,
} from "../shared/calendar/rules.ts";
import { sealOfBlock } from "../shared/section-seals.ts";
import { stateReportIdentity } from "../shared/state-folders.ts";
import type { WikiWriteSeam } from "../shared/wiki-write.ts";

export type WikiStateHandle = IngestionOption["state"];

export type WikiCoreOptions = NoteCheckOptions &
  FamilyCheckOptions & {
    readonly calendar?: {
      readonly timeZone?: string;
      readonly clock?: () => Date;
    };
    readonly family?: FamilyOptions;
    readonly state?: WikiStateHandle;
    readonly noteCreateFileSeam?: WikiWriteSeam;
    readonly noteFileFileSeam?: WikiWriteSeam;
    readonly weeklyLogApplyFileSeam?: WikiWriteSeam;
    readonly ingestion?: IngestionOption;
    readonly relationship?: RelationshipSettings;
    readonly noteSurface?: NoteSurfaceFactory;
    readonly commandOwnedSections?: readonly SectionHeading[];
  };

type ResolvedWikiCoreOptions = WikiCoreOptions & {
  readonly calendars: Calendars;
  readonly noteSurface: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
};

function calendarSettingsFrom(options: WikiCoreOptions): CalendarSettings {
  if (
    options.calendar !== undefined &&
    (typeof options.calendar !== "object" ||
      options.calendar === null ||
      Array.isArray(options.calendar))
  ) {
    throw new Error(
      "Invalid calendar option: calendar must be an object. Repair: pass an object with optional timeZone and clock fields as calendar, or omit it.",
    );
  }
  return {
    calendarTimeZone: options.calendar?.timeZone,
    relationshipTimeZone: options.relationship?.timeZone,
    calendarClock: options.calendar?.clock,
    familyClock: options.family?.clock,
    ingestionClock: options.ingestion?.clock,
    relationshipClock: options.relationship?.clock,
    zone:
      options.ingestion !== undefined && options.relationship !== undefined
        ? "required"
        : "optional",
  };
}

function commandOwnedSectionsFor(
  options: WikiCoreOptions,
): readonly SectionHeading[] | undefined {
  if (options.relationship === undefined) return options.commandOwnedSections;
  const heading = options.relationship.sectionHeading;
  const existing = options.commandOwnedSections ?? [];
  return existing.includes(heading) ? existing : [...existing, heading];
}

function declaredIngestionFor(
  ingestion: IngestionOption | undefined,
): IngestionDeclarations | undefined {
  if (ingestion === undefined) return undefined;
  assertIngestionDeclarations(ingestion);
  return ingestion;
}

function withDefaultNoteSurface(
  options: WikiCoreOptions,
): ResolvedWikiCoreOptions {
  if (options.family !== undefined) {
    assertFamilyOptions(options.family);
  }
  if (options.relationship !== undefined) {
    assertRelationshipSettings(
      options.relationship,
      declaredIngestionFor(options.ingestion),
    );
  }
  const calendars = assertCalendars(calendarSettingsFrom(options));
  const commandOwnedSections = commandOwnedSectionsFor(options);
  return {
    ...options,
    calendars,
    noteSurface: options.noteSurface ?? obsidianNoteSurface,
    ...(commandOwnedSections === undefined ? {} : { commandOwnedSections }),
  };
}

export function sectionAccessFor(
  options: WikiCoreOptions,
  wikiRoot: string,
): SectionAccess {
  const resolved = withDefaultNoteSurface(options);
  return createSectionAccessFor(
    { ...resolved, calendar: resolved.calendars.ingestion },
    wikiRoot,
  );
}

function baseCommandsFor<const Cli extends string>(
  cli: Cli,
  options: ResolvedWikiCoreOptions,
) {
  const { relationship, ...restOptions } = options;
  const declaredSources =
    options.ingestion === undefined
      ? undefined
      : new Set(Object.keys(options.ingestion.sources));
  const relationshipSlot =
    relationship === undefined
      ? undefined
      : {
          sectionHeading: relationship.sectionHeading,
          labelWords: relationship.labelWords,
          rules: relationshipRulesFor(relationship, {
            sealOf: sealOfBlock,
            ...(declaredSources === undefined ? {} : { declaredSources }),
          }),
        };
  return [
    noteCheckFor(cli, restOptions),
    familyCheckFor(cli, {
      ...restOptions,
      ...(relationshipSlot === undefined
        ? {}
        : { relationship: relationshipSlot }),
    }),
    familyDriftFor(cli, { noteSurface: options.noteSurface }),
    familyExampleFor(cli),
    familyListFor(cli, { noteSurface: options.noteSurface }),
    familyRenderFor(cli, {
      noteSurface: options.noteSurface,
      calendar: options.calendars.family,
    }),
  ] as const;
}

function assertStateHandle(cli: string, state: WikiStateHandle): void {
  const step = state.descriptor.ifNoResult.step;
  if (
    step.kind !== "command" ||
    step.command !== stateReportIdentity(cli) ||
    step.args.length !== 0
  ) {
    throw new Error(
      "The state add-on must report through the core's state report command with no arguments. Repair: build the state add-on with report: stateReportIdentity(cli).",
    );
  }
}

function noteWriteCommandsFor<const Cli extends string>(
  cli: Cli,
  options: ResolvedWikiCoreOptions,
  state: WikiStateHandle,
) {
  assertStateHandle(cli, state);
  const shared = {
    state,
    calendar: options.calendars.family,
    noteSurface: options.noteSurface,
    checkRecordId,
    checkSharedNoteName,
  };
  return [
    noteCreateFor(cli, {
      ...shared,
      ...(options.noteCreateFileSeam === undefined
        ? {}
        : { fileSeam: options.noteCreateFileSeam }),
    }),
    noteFileFor(cli, {
      ...shared,
      ...(options.noteFileFileSeam === undefined
        ? {}
        : { fileSeam: options.noteFileFileSeam }),
    }),
  ] as const;
}

function stateOnlyCommandsFor<const Cli extends string>(
  cli: Cli,
  options: ResolvedWikiCoreOptions,
  state: WikiStateHandle,
) {
  return [
    ...noteWriteCommandsFor(cli, options, state),
    stateReportFor(cli, { state }, options.environment),
  ] as const;
}

function ingestionCommandsFor<const Cli extends string>(
  cli: Cli,
  options: ResolvedWikiCoreOptions,
  ingestion: IngestionOption,
) {
  assertIngestionOption(cli, ingestion);
  return [
    ...noteWriteCommandsFor(cli, options, ingestion.state),
    ingestionBatchPlanFor(cli, {
      environment: options.environment,
      ingestion,
      calendar: options.calendars.ingestion,
      noteSurface: options.noteSurface,
    }),
    ingestionBatchPushFor(cli, {
      environment: options.environment,
      ingestion,
      calendar: options.calendars.ingestion,
      noteSurface: options.noteSurface,
      ...(options.relationship === undefined
        ? {}
        : { relationshipSectionHeading: options.relationship.sectionHeading }),
    }),
    itemStoreSummaryFor(cli, {
      environment: options.environment,
      ingestion,
      noteSurface: options.noteSurface,
    }),
    stateReportFor(cli, ingestion, options.environment),
  ] as const;
}

function chapterCommandsFor<const Cli extends string>(
  cli: Cli,
  options: ResolvedWikiCoreOptions,
  ingestion: IngestionOption,
  relationship: RelationshipSettings,
  calendar: DeclaredCalendar,
) {
  const accessFor = (wikiRoot: string) =>
    createSectionAccessFor(
      { ...options, calendar: options.calendars.ingestion },
      wikiRoot,
    );
  return [
    chapterPlanFor(cli, {
      environment: options.environment,
      sources: ingestion.sources,
      families: ingestion.families,
      relationship,
      calendar,
      noteSurface: options.noteSurface,
      sectionAccessFor: accessFor,
      readSection,
    }),
    chapterApplyFor(cli, {
      environment: options.environment,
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
      sealFindingsFor: (note, matched, missing) =>
        sealFindingsForSection(note, matched, missing).flatMap((finding) =>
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
    }),
    weeklyLogPlanFor(cli, {
      environment: options.environment,
      sources: ingestion.sources,
      families: ingestion.families,
      relationship,
      calendar,
      noteSurface: options.noteSurface,
      sectionAccessFor: accessFor,
      readSection,
    }),
    weeklyLogApplyFor(cli, {
      environment: options.environment,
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
  ] as const;
}

type BaseCommands<Cli extends string> = ReturnType<typeof baseCommandsFor<Cli>>;
type StateOnlyCommands<Cli extends string> = ReturnType<
  typeof stateOnlyCommandsFor<Cli>
>;
type IngestionCommands<Cli extends string> = ReturnType<
  typeof ingestionCommandsFor<Cli>
>;
type ChapterCommands<Cli extends string> = ReturnType<
  typeof chapterCommandsFor<Cli>
>;

export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions & {
    readonly ingestion: IngestionOption;
    readonly relationship: RelationshipSettings;
  },
): readonly [
  ...BaseCommands<Cli>,
  ...IngestionCommands<Cli>,
  ...ChapterCommands<Cli>,
];
export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions & {
    readonly ingestion: IngestionOption;
    readonly relationship?: undefined;
  },
): readonly [...BaseCommands<Cli>, ...IngestionCommands<Cli>];
export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions & { readonly ingestion: IngestionOption },
):
  | readonly [
      ...BaseCommands<Cli>,
      ...IngestionCommands<Cli>,
      ...ChapterCommands<Cli>,
    ]
  | readonly [...BaseCommands<Cli>, ...IngestionCommands<Cli>];
export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions & {
    readonly state: WikiStateHandle;
    readonly ingestion?: undefined;
  },
): readonly [...BaseCommands<Cli>, ...StateOnlyCommands<Cli>];
export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions & {
    readonly state?: undefined;
    readonly ingestion?: undefined;
  },
): BaseCommands<Cli>;
export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions,
) {
  const resolved = withDefaultNoteSurface(options);
  const base = baseCommandsFor(cli, resolved);
  if (options.ingestion === undefined) {
    if (options.state === undefined) return base;
    return [
      ...base,
      ...stateOnlyCommandsFor(cli, resolved, options.state),
    ] as const;
  }
  const ingestion = ingestionCommandsFor(cli, resolved, options.ingestion);
  if (options.relationship === undefined) {
    return [...base, ...ingestion] as const;
  }
  switch (resolved.calendars.zone) {
    case "declared":
      return [
        ...base,
        ...ingestion,
        ...chapterCommandsFor(
          cli,
          resolved,
          options.ingestion,
          options.relationship,
          resolved.calendars.relationship,
        ),
      ] as const;
    case "default-utc":
      return [...base, ...ingestion] as const;
    default: {
      const unhandled: never = resolved.calendars;
      return unhandled;
    }
  }
}

export type { FamilyOptions } from "../family/render.ts";
export type {
  CrossRecordRules,
  NoteRules,
  WikiRuleFinding,
} from "../family/rules.ts";
export type { IngestionOption } from "../ingestion/option.ts";
export type { RelationshipSettings } from "../relationship/settings/rules.ts";

export const wikiCoreCauses = {
  ...notesCauses,
  ...ingestionCauses,
  ...relationshipCauses,
} as const;
export { programPath, usePathParser } from "../shared/program-path.ts";
export {
  stateReportIdentity,
  wikiStateFolders,
} from "../shared/state-folders.ts";
export {
  noInput,
  preconditionUnmet,
  refused,
  report,
  stringOption,
  succeeded,
  wikiInput,
  wikiOption,
  wikiReadCommand,
  wikiStations,
  withWikiRoot,
} from "../shared/wiki-command.ts";
