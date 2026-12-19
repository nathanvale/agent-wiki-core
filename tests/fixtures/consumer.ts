import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type {
  CauseTable,
  CommandDeclaration,
  ValidatedCommands,
} from "agent-cli-kernel";
import {
  commonCauses,
  contractFor,
  runInProcess,
  runProcess,
} from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  sectionAccessFor,
  stateReportIdentity,
  usePathParser,
  wikiCoreCauses,
  wikiCoreFor,
  wikiHelpFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import type {
  RelationshipSettings,
  WikiCoreOptions,
} from "agent-wiki-core/commands";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import type { NoteSurfaceFactory, SectionHeading } from "agent-wiki-core/notes";
import { chapterApplyWithReopenSeam } from "../../src/commands/chapter-commands.ts";
import { familyDriftFor } from "../../src/family/drift.ts";
import type { ChapterReopenStoreSeam } from "../../src/relationship/chapter-apply/prepare.ts";
import { exampleDeclarationsOracle } from "../support/ingestion.ts";
import { fixtureReaderCommands } from "./consumer-read-commands.ts";
import { fixtureCrossRecordRules, fixtureNoteRules } from "./consumer-rules.ts";
import { fixtureBlockPutFor } from "./fixture-block-put.ts";

const cliName = "fixture-wiki";
const repoRoot = resolve(import.meta.dirname, "../..");

const causes = {
  ...commonCauses,
  ...wikiCoreCauses,
} as const satisfies CauseTable;

type FixtureEnvironment = Readonly<Record<string, string | undefined>>;
type StateAddon = ReturnType<typeof stateAddon>;
export type FixtureStateHandle = Pick<
  StateAddon,
  "descriptor" | "transaction" | "report" | "history"
>;

type FixtureSettings = {
  readonly environment: FixtureEnvironment;
  readonly suite?: string;
  readonly calendar?: WikiCoreOptions["calendar"];
  readonly familyClock?: () => Date;
  readonly stateOnly?: boolean;
  readonly ingestion?: boolean;
  readonly ingestionFamilies?: readonly string[];
  readonly ingestionSources?: IngestionDeclarations["sources"];
  readonly ingestionKinds?: IngestionDeclarations["kinds"];
  readonly ingestionClock?: () => Date;
  readonly relationship?: RelationshipSettings;
  readonly stateHandle?: (state: StateAddon) => FixtureStateHandle;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly noteEditFileSeam?: WikiCoreOptions["noteEditFileSeam"];
  readonly weeklyLogApplyFileSeam?: WikiCoreOptions["weeklyLogApplyFileSeam"];
  readonly chapterReopenStoreSeam?: ChapterReopenStoreSeam;
  readonly commandOwnedSections?: readonly SectionHeading[];
};

const defaultFixtureSection: SectionHeading = "Fixture blocks";

type FixtureContract<Identity extends string> = Parameters<
  typeof runProcess
>[0] & {
  readonly boundary: {
    readonly path: Parameters<typeof usePathParser>[0];
  };
  readonly execute: (
    identity: Identity,
    argv: unknown,
    runId: string,
    context?: unknown,
  ) => ReturnType<ReturnType<typeof contractFor>["execute"]>;
  readonly buildResult: ReturnType<typeof contractFor>["buildResult"];
};

function runnersFor<Identity extends string>(
  contract: FixtureContract<Identity>,
  environment: FixtureEnvironment,
  coreOptions: WikiCoreOptions,
  identities: readonly Identity[],
  emergencyRecord?: StateAddon["emergencyRecord"],
) {
  usePathParser(contract.boundary.path);
  const setup = (argv: readonly string[]) => ({
    addons: {
      programs: programsAddon(),
      diagnostics: diagnosticsAddon({ cli: cliName, environment, argv }),
    },
    ...(emergencyRecord === undefined ? {} : { emergencyRecord }),
  });
  return {
    process: (argv: readonly string[]) =>
      runProcess(contract, setup(argv))(argv),
    inProcess: (argv: readonly string[]) =>
      runInProcess(contract, setup(argv))(argv),
    executeWithSignal: async (input: {
      readonly identity: string;
      readonly argv: readonly string[];
      readonly signal: AbortSignal;
    }): ReturnType<ReturnType<typeof contractFor>["buildResult"]> => {
      const matched = identities.find((entry) => entry === input.identity);
      if (matched === undefined) {
        return {
          ok: false,
          path: "commandIdentity",
          reason: `unknown command identity ${input.identity}`,
        };
      }
      const executed = await contract.execute(
        matched,
        input.argv,
        randomUUID(),
        {
          signal: input.signal,
          diagnostics: { record: () => undefined },
        },
      );
      if (!executed.ok) return executed;
      return contract.buildResult(executed.value);
    },
    sectionAccessFor: (wikiRoot: string) =>
      sectionAccessFor(coreOptions, wikiRoot),
  };
}

export function calendarCoreOptions(
  settings: Pick<FixtureSettings, "calendar" | "familyClock" | "relationship">,
) {
  return {
    ...(settings.calendar === undefined ? {} : { calendar: settings.calendar }),
    ...(settings.familyClock === undefined
      ? {}
      : { family: { clock: settings.familyClock } }),
    ...(settings.relationship === undefined
      ? {}
      : { relationship: settings.relationship }),
  };
}

function baseCoreOptions(settings: FixtureSettings) {
  return {
    repoRoot,
    environment: settings.environment,
    ...(settings.suite === undefined ? {} : { suite: settings.suite }),
    noteRules: fixtureNoteRules,
    crossRecordRules: fixtureCrossRecordRules,
    ...(settings.noteSurface === undefined
      ? {}
      : { noteSurface: settings.noteSurface }),
    ...(settings.noteEditFileSeam === undefined
      ? {}
      : { noteEditFileSeam: settings.noteEditFileSeam }),
    ...(settings.weeklyLogApplyFileSeam === undefined
      ? {}
      : { weeklyLogApplyFileSeam: settings.weeklyLogApplyFileSeam }),
    ...calendarCoreOptions(settings),
  };
}

function plainFixture(settings: FixtureSettings) {
  const environment = settings.environment;
  const coreOptions = {
    ...baseCoreOptions(settings),
    ...(settings.commandOwnedSections === undefined
      ? {}
      : { commandOwnedSections: settings.commandOwnedSections }),
  };
  const coreCommands = wikiCoreFor(cliName, coreOptions);
  const fixtureExamplesPath = environment["FIXTURE_WIKI_EXAMPLES_PATH"];
  const mountedCoreCommands =
    fixtureExamplesPath === undefined || fixtureExamplesPath === ""
      ? coreCommands
      : coreCommands.map((entry) =>
          entry.commandIdentity === `${cliName}.family.drift`
            ? familyDriftFor(cliName, {
                examplesPath: fixtureExamplesPath,
                ...(settings.noteSurface === undefined
                  ? {}
                  : { noteSurface: settings.noteSurface }),
              })
            : entry,
        );
  const commands = [...mountedCoreCommands, ...fixtureReaderCommands];
  const contract = contractFor({
    cli: cliName,
    help: wikiHelpFor(cliName, { commands }),
    commands,
    causes,
    installedAddons: ["programs", "diagnostics"],
  });
  return runnersFor(
    contract,
    environment,
    coreOptions,
    commands.map((entry) => entry.commandIdentity),
  );
}

function createFixtureState(settings: FixtureSettings) {
  const folders =
    settings.suite === undefined
      ? wikiStateFolders(cliName, settings.environment)
      : wikiStateFolders(cliName, settings.environment, {
          suite: settings.suite,
        });
  const state = stateAddon({
    root: folders.state,
    report: stateReportIdentity(cliName),
  });
  return { state, stateHandle: settings.stateHandle?.(state) ?? state };
}

function statefulRunnersFor<
  const D extends readonly CommandDeclaration[],
>(input: {
  readonly commands: D & ValidatedCommands<D, typeof cliName>;
  readonly state: StateAddon;
  readonly environment: FixtureEnvironment;
  readonly coreOptions: WikiCoreOptions;
}) {
  const contract = contractFor<typeof cliName, D>({
    cli: cliName,
    help: wikiHelpFor(cliName, { commands: input.commands }),
    commands: input.commands,
    causes,
    state: input.state.descriptor,
    installedAddons: ["programs", "diagnostics", "state"],
  });
  return runnersFor(
    contract,
    input.environment,
    input.coreOptions,
    input.commands.map((entry) => entry.commandIdentity),
    input.state.emergencyRecord,
  );
}

function stateOnlyFixture(settings: FixtureSettings) {
  const environment = settings.environment;
  const { state, stateHandle } = createFixtureState(settings);
  const coreOptions = {
    ...baseCoreOptions(settings),
    state: stateHandle,
    ...(settings.commandOwnedSections === undefined
      ? {}
      : { commandOwnedSections: settings.commandOwnedSections }),
  };
  const coreCommands = wikiCoreFor(cliName, coreOptions);
  return statefulRunnersFor({
    commands: [...coreCommands, ...fixtureReaderCommands],
    state,
    environment,
    coreOptions,
  });
}

function ingestionFixture(settings: FixtureSettings) {
  const environment = settings.environment;
  const { state, stateHandle } = createFixtureState(settings);
  const commandOwnedSections = settings.commandOwnedSections ?? [
    defaultFixtureSection,
  ];
  const coreOptions = {
    ...baseCoreOptions(settings),
    ingestion: {
      ...exampleDeclarationsOracle,
      ...(settings.ingestionSources === undefined
        ? {}
        : { sources: settings.ingestionSources }),
      ...(settings.ingestionKinds === undefined
        ? {}
        : { kinds: settings.ingestionKinds }),
      ...(settings.ingestionFamilies === undefined
        ? {}
        : { families: settings.ingestionFamilies }),
      ...(settings.ingestionClock === undefined
        ? {}
        : { clock: settings.ingestionClock }),
      state: stateHandle,
    },
    commandOwnedSections,
  };
  const coreCommands = wikiCoreFor(cliName, coreOptions);
  const blockPutCommand = fixtureBlockPutFor(
    cliName,
    coreOptions,
    stateHandle,
    commandOwnedSections[0] ?? defaultFixtureSection,
  );
  const seamApply =
    settings.chapterReopenStoreSeam === undefined ||
    coreOptions.relationship === undefined
      ? null
      : chapterApplyWithReopenSeam({
          cli: cliName,
          environment: coreOptions.environment,
          ingestion: coreOptions.ingestion,
          relationship: coreOptions.relationship,
          calendarSettings: {
            calendarTimeZone: settings.calendar?.timeZone,
            relationshipTimeZone: coreOptions.relationship.timeZone,
            calendarClock: settings.calendar?.clock,
            familyClock: settings.familyClock,
            ingestionClock: settings.ingestionClock,
            relationshipClock: coreOptions.relationship.clock,
            zone: "required",
          },
          ...(coreOptions.noteSurface === undefined
            ? {}
            : { noteSurface: coreOptions.noteSurface }),
          commandOwnedSections,
          chapterReopenStoreSeam: settings.chapterReopenStoreSeam,
        });
  const allCommands = [
    ...coreCommands,
    ...fixtureReaderCommands,
    blockPutCommand,
  ];
  const commands =
    seamApply === null
      ? allCommands
      : allCommands.map((entry) =>
          entry.commandIdentity === `${cliName}.chapter.apply`
            ? seamApply
            : entry,
        );
  return statefulRunnersFor({
    commands,
    state,
    environment,
    coreOptions,
  });
}

export function fixtureWiki(settings: FixtureSettings) {
  if (settings.ingestion === true) return ingestionFixture(settings);
  if (settings.stateOnly === true) return stateOnlyFixture(settings);
  return plainFixture(settings);
}
