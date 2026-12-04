import { familyCheckFor } from "../family/check.ts";
import { familyDriftFor } from "../family/drift.ts";
import { familyExampleFor } from "../family/example.ts";
import { familyListFor } from "../family/list.ts";
import { familyRenderFor } from "../family/render.ts";
import type { FamilyCheckOptions } from "../family/rules.ts";
import { ingestionCauses } from "../ingestion/causes.ts";
import { assertIngestionOption } from "../ingestion/option.ts";
import type { IngestionOption } from "../ingestion/option.ts";
import { ingestionBatchPushFor } from "../ingestion/push.ts";
import { stateReportFor } from "../ingestion/state-report.ts";
import { notesCauses } from "../note/causes.ts";
import { noteCheckFor } from "../note/check.ts";
import type { NoteCheckOptions } from "../note/check.ts";
import type {
  NoteSurfaceFactory,
  SectionAccess,
  SectionHeading,
} from "../note-surface/rules.ts";
import { createSectionAccessFor } from "../note-section/access.ts";
import { obsidianNoteSurface } from "../note-surface/obsidian.ts";

export type WikiCoreOptions = NoteCheckOptions &
  FamilyCheckOptions & {
    readonly ingestion?: IngestionOption;
    readonly noteSurface?: NoteSurfaceFactory;
    readonly commandOwnedSections?: readonly SectionHeading[];
  };

type ResolvedWikiCoreOptions = WikiCoreOptions & {
  readonly noteSurface: NoteSurfaceFactory;
};

function withDefaultNoteSurface(
  options: WikiCoreOptions,
): ResolvedWikiCoreOptions {
  return {
    ...options,
    noteSurface: options.noteSurface ?? obsidianNoteSurface,
  };
}

export function sectionAccessFor(
  options: WikiCoreOptions,
  wikiRoot: string,
): SectionAccess {
  return createSectionAccessFor(withDefaultNoteSurface(options), wikiRoot);
}

function baseCommandsFor<const Cli extends string>(
  cli: Cli,
  options: ResolvedWikiCoreOptions,
) {
  return [
    noteCheckFor(cli, options),
    familyCheckFor(cli, options),
    familyDriftFor(cli, { noteSurface: options.noteSurface }),
    familyExampleFor(cli),
    familyListFor(cli, { noteSurface: options.noteSurface }),
    familyRenderFor(cli, { noteSurface: options.noteSurface }),
  ] as const;
}

function ingestionCommandsFor<const Cli extends string>(
  cli: Cli,
  options: ResolvedWikiCoreOptions,
  ingestion: IngestionOption,
) {
  assertIngestionOption(cli, ingestion);
  return [
    ingestionBatchPushFor(cli, {
      environment: options.environment,
      ingestion,
      noteSurface: options.noteSurface,
    }),
    stateReportFor(cli, ingestion, options.environment),
  ] as const;
}

type BaseCommands<Cli extends string> = ReturnType<typeof baseCommandsFor<Cli>>;
type IngestionCommands<Cli extends string> = ReturnType<
  typeof ingestionCommandsFor<Cli>
>;

export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions & { readonly ingestion: IngestionOption },
): readonly [...BaseCommands<Cli>, ...IngestionCommands<Cli>];
export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions & { readonly ingestion?: undefined },
): BaseCommands<Cli>;
export function wikiCoreFor<const Cli extends string>(
  cli: Cli,
  options: WikiCoreOptions,
) {
  const resolved = withDefaultNoteSurface(options);
  const base = baseCommandsFor(cli, resolved);
  if (options.ingestion === undefined) return base;
  return [
    ...base,
    ...ingestionCommandsFor(cli, resolved, options.ingestion),
  ] as const;
}

export type {
  CrossRecordRules,
  NoteRules,
  WikiRuleFinding,
} from "../family/rules.ts";
export type { IngestionOption } from "../ingestion/option.ts";

export const wikiCoreCauses = { ...notesCauses, ...ingestionCauses } as const;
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
