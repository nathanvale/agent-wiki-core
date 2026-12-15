import { familyCheckFor } from "../family/check.ts";
import type { FamilyCheckCommandOptions } from "../family/check-read.ts";
import { familyDriftFor } from "../family/drift.ts";
import { familyExampleFor } from "../family/example.ts";
import { familyListFor } from "../family/list.ts";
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
import { noteEditApplyFor, noteEditPlanFor } from "../note/edit.ts";
import { noteEditExampleFor } from "../note/edit/example.ts";
import { noteFileFor } from "../note/file.ts";
import { checkRecordId, checkSharedNoteName } from "../note-name/record-id.ts";
import type {
  NoteSurfaceFactory,
  SectionAccess,
  SectionHeading,
  SurfaceProfile,
} from "../note-surface/rules.ts";
import {
  assertRelationshipHighestLevel,
  createSectionAccessFor,
} from "../note-section/access.ts";
import {
  obsidianNoteSurface,
  obsidianSurfaceProfile,
} from "../note-surface/obsidian.ts";
import { relationshipCauses } from "../relationship/causes.ts";
import { wikiHighestLevelOf } from "../relationship/privacy/rules.ts";
import { relationshipRulesFor } from "../relationship/rules.ts";
import { assertRelationshipSettings } from "../relationship/settings/rules.ts";
import type { RelationshipSettings } from "../relationship/settings/rules.ts";
import { assertCalendars } from "../shared/calendar/rules.ts";
import type { CalendarSettings, Calendars } from "../shared/calendar/rules.ts";
import { sealOfBlock } from "../shared/section-seals.ts";
import { stateReportIdentity } from "../shared/state-folders.ts";
import { unattendedCauses } from "../shared/unattended/causes.ts";
import type { WikiWriteSeam } from "../shared/wiki-write.ts";
import {
  chapterCommandsFor,
  commandOwnedSectionsFor,
} from "./chapter-commands.ts";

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
    readonly noteEditFileSeam?: WikiWriteSeam;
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

function declaredIngestionFor(
  ingestion: IngestionOption | undefined,
): IngestionDeclarations | undefined {
  if (ingestion === undefined) return undefined;
  assertIngestionDeclarations(ingestion);
  return ingestion;
}

function probeSurfaceProfile(
  noteSurface: NoteSurfaceFactory,
): SurfaceProfile | null {
  try {
    return noteSurface({ wikiRoot: "", families: [] }).profile;
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  }
}

function assertStrictestIngestionKinds(
  ingestion: IngestionDeclarations,
  relationship: RelationshipSettings | undefined,
): void {
  const hasStrictestKind = Object.values(ingestion.kinds).some(
    (kind) => kind.holds === "strictest",
  );
  if (!hasStrictestKind) return;
  if (relationship === undefined) {
    throw new Error(
      'Invalid ingestion declarations: an item kind with holds "strictest" requires a wiki that may hold strictest notes, but relationship settings are not enabled. Repair: remove holds "strictest" from this wiki\'s ingestion declarations, or enable relationship with highestLevel "strictest" on a note surface whose SurfaceProfile.highestLevel is "strictest".',
    );
  }
  const highestLevel = wikiHighestLevelOf(relationship);
  if (highestLevel !== "strictest") {
    throw new Error(
      `Invalid ingestion declarations: an item kind with holds "strictest" requires a wiki that may hold strictest notes, but wiki highest level is "${highestLevel}". Repair: remove holds "strictest" from this wiki's ingestion declarations, or raise relationship.highestLevel to "strictest" on a note surface whose SurfaceProfile.highestLevel is "strictest".`,
    );
  }
}

function withDefaultNoteSurface(
  options: WikiCoreOptions,
  wikiRoot?: string,
): ResolvedWikiCoreOptions {
  if (options.family !== undefined) {
    assertFamilyOptions(options.family);
  }
  const noteSurface = options.noteSurface ?? obsidianNoteSurface;
  const ingestionDeclarations = declaredIngestionFor(options.ingestion);
  if (options.relationship !== undefined) {
    assertRelationshipSettings(options.relationship, ingestionDeclarations);
    const highestLevel = wikiHighestLevelOf(options.relationship);
    if (options.noteSurface === undefined) {
      assertRelationshipHighestLevel(highestLevel, obsidianSurfaceProfile);
    } else if (wikiRoot === undefined) {
      const surfaceProfile = probeSurfaceProfile(options.noteSurface);
      if (surfaceProfile !== null) {
        assertRelationshipHighestLevel(highestLevel, surfaceProfile);
      }
    }
  }
  if (ingestionDeclarations !== undefined) {
    assertStrictestIngestionKinds(ingestionDeclarations, options.relationship);
  }
  const calendars = assertCalendars(calendarSettingsFrom(options));
  const commandOwnedSections = commandOwnedSectionsFor(options);
  return {
    ...options,
    calendars,
    noteSurface,
    ...(commandOwnedSections === undefined ? {} : { commandOwnedSections }),
  };
}

export function sectionAccessFor(
  options: WikiCoreOptions,
  wikiRoot: string,
): SectionAccess {
  const resolved = withDefaultNoteSurface(options, wikiRoot);
  const relationshipHighestLevel =
    options.relationship === undefined
      ? undefined
      : wikiHighestLevelOf(options.relationship);
  return createSectionAccessFor(
    {
      ...resolved,
      calendar: resolved.calendars.ingestion,
      ...(relationshipHighestLevel === undefined
        ? {}
        : { relationshipHighestLevel }),
    },
    wikiRoot,
  );
}

function familyCheckOptionsFor(
  options: ResolvedWikiCoreOptions,
): FamilyCheckCommandOptions {
  const { relationship, ...restOptions } = options;
  const declaredSources =
    options.ingestion === undefined
      ? undefined
      : new Set(Object.keys(options.ingestion.sources));
  return {
    ...restOptions,
    ...(relationship === undefined
      ? {}
      : {
          relationship: {
            sectionHeading: relationship.sectionHeading,
            labelWords: relationship.labelWords,
            highestLevel: wikiHighestLevelOf(relationship),
            ...(relationship.chapterLength === undefined
              ? {}
              : { chapterLength: relationship.chapterLength }),
            ...(relationship.briefHeadings === undefined
              ? {}
              : { briefHeadings: relationship.briefHeadings }),
            calendar: options.calendars.relationship,
            rules: relationshipRulesFor(relationship, {
              sealOf: sealOfBlock,
              ...(declaredSources === undefined ? {} : { declaredSources }),
            }),
          },
        }),
  };
}

function baseCommandsFor<const Cli extends string>(
  cli: Cli,
  options: ResolvedWikiCoreOptions,
  familyCheck: FamilyCheckCommandOptions,
) {
  return [
    noteCheckFor(cli, options),
    familyCheckFor(cli, familyCheck),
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
    noteEditPlanFor(cli, {
      noteSurface: options.noteSurface,
      ...(options.commandOwnedSections === undefined
        ? {}
        : { commandOwnedSections: options.commandOwnedSections }),
    }),
    noteEditApplyFor(cli, {
      state,
      noteSurface: options.noteSurface,
      environment: options.environment,
      ...(options.commandOwnedSections === undefined
        ? {}
        : { commandOwnedSections: options.commandOwnedSections }),
      ...(options.noteEditFileSeam === undefined
        ? {}
        : { fileSeam: options.noteEditFileSeam }),
    }),
    noteEditExampleFor(cli),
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
  const familyCheck = familyCheckOptionsFor(resolved);
  const base = baseCommandsFor(cli, resolved, familyCheck);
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
        ...chapterCommandsFor({
          cli,
          options: resolved,
          ingestion: options.ingestion,
          relationship: options.relationship,
          calendar: resolved.calendars.relationship,
          familyCheck,
        }),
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
export type {
  LinkGuard,
  LinkGuardAnswer,
  LinkGuardPurpose,
  LinkGuardRequest,
} from "../relationship/link-guard/rules.ts";
export { unavailablePlaceholder } from "../relationship/link-guard/rules.ts";
export type { RelationshipSettings } from "../relationship/settings/rules.ts";
export { isOwnerLogRow } from "../relationship/weekly-log/kind-rules/rules.ts";
export { isOwnerLogKind } from "../relationship/weekly-log/rules.ts";

export const wikiCoreCauses = {
  ...notesCauses,
  ...ingestionCauses,
  ...relationshipCauses,
  ...unattendedCauses,
} as const;
export { programPath, usePathParser } from "../shared/program-path.ts";
export {
  stateReportIdentity,
  wikiStateFolders,
} from "../shared/state-folders.ts";
export { wikiHelpFor } from "./help.ts";
export type {
  WikiHelpOptions,
  WikiHelpStartCandidate,
  WikiHelpStartPolicy,
} from "./help.ts";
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
