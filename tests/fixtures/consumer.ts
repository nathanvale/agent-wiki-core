import { resolve } from "node:path";
import type { CauseTable } from "agent-cli-kernel";
import {
  command,
  commonCauses,
  contractFor,
  runInProcess,
  runProcess,
} from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  noInput,
  preconditionUnmet,
  report,
  sectionAccessFor,
  stateReportIdentity,
  stringOption,
  succeeded,
  usePathParser,
  wikiCoreCauses,
  wikiCoreFor,
  wikiInput,
  wikiOption,
  wikiReadCommand,
  wikiStateFolders,
  wikiStations,
  withWikiRoot,
} from "agent-wiki-core/commands";
import type {
  CrossRecordRules,
  NoteRules,
  RelationshipSettings,
  WikiCoreOptions,
  WikiRuleFinding,
} from "agent-wiki-core/commands";
import type { IngestionDeclarations } from "agent-wiki-core/ingestion";
import type { NoteSurfaceFactory, SectionHeading } from "agent-wiki-core/notes";
import {
  readBytesInWiki,
  readFolderNotes,
  readRenameInputs,
  readTextIfExists,
  readWikiMarkdownTexts,
} from "agent-wiki-core/notes";
import { familyDriftFor } from "../../src/family/drift.ts";
import { exampleDeclarationsOracle } from "../support/ingestion.ts";
import { fixtureBlockPutFor } from "./fixture-block-put.ts";

const noteRuleMarker = "WIKI_RULE_MARKER";

const noteRules: NoteRules = (note, family, table) => {
  if (!note.text.includes(noteRuleMarker)) return [];
  const familyLabel = family?.family ?? "none";
  const baseTagLabel = table.baseTag ?? "none";
  return [
    {
      path: note.path,
      kind: "fixture-note-rule",
      detail: `Marker found in family=${familyLabel} baseTag=${baseTagLabel}.`,
    },
  ];
};

const crossRecordRules: CrossRecordRules = (records, table) => {
  const byRecordId = new Map<string, string[]>();
  for (const record of records) {
    if (record.recordId === null || record.recordId === "") continue;
    const paths = byRecordId.get(record.recordId) ?? [];
    paths.push(record.path);
    byRecordId.set(record.recordId, paths);
  }
  const uniquePaths = new Set(records.map((record) => record.path)).size;
  const findings: WikiRuleFinding[] = [];
  for (const [recordId, paths] of byRecordId) {
    if (paths.length < 2) continue;
    const sortedPaths = paths.toSorted();
    findings.push({
      path: sortedPaths[0] ?? "",
      kind: "duplicate-record-id",
      detail: `Duplicate record_id "${recordId}" across ${sortedPaths.join(", ")} (records=${String(records.length)}, unique=${String(uniquePaths)}, families=${String(table.families.length)}).`,
    });
  }
  return findings;
};

const pathOption = stringOption(
  "--path",
  "Relative path inside the wiki root.",
  true,
);
const optionalPathOption = stringOption(
  "--path",
  "Relative path inside the wiki root.",
  false,
);
const folderOption = stringOption(
  "--folder",
  "Folder inside the wiki root to read.",
  true,
);
const optionalFolderOption = stringOption(
  "--folder",
  "Folder inside the wiki root to read.",
  false,
);
const excludeOption = stringOption(
  "--exclude",
  "Folder name to exclude from the walk.",
  false,
);

const readerChoiceOption = {
  name: "--reader",
  aliases: [],
  summary: "Which wiki core reader to run.",
  required: true,
  repeatable: false,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 64,
    choices: [
      "rename-inputs",
      "text-if-exists",
      "bytes-in-wiki",
      "wiki-markdown-texts",
      "folder-notes",
    ],
    pattern: null,
  },
} as const;

const asyncFlagOption = {
  name: "--async",
  aliases: [],
  summary: "Run the reader asynchronously inside withWikiRoot.",
  required: false,
  repeatable: false,
  value: null,
} as const;

const cliName = "fixture-wiki";

function runBytesSummary(wikiRoot: string, relativePath: string) {
  const bytes = readBytesInWiki(wikiRoot, relativePath);
  return {
    byteLength: bytes.byteLength,
    bufferByteLength: bytes.buffer.byteLength,
  };
}

function runRenameSummary(wikiRoot: string) {
  const inputs = readRenameInputs(wikiRoot);
  return {
    markdownCount: inputs.markdownFiles.length,
    textCount: inputs.texts.size,
    pathCount: inputs.paths.size,
  };
}

function runTextSummary(wikiRoot: string, relativePath: string) {
  const text = readTextIfExists(wikiRoot, relativePath);
  return {
    present: text !== null,
    length: text?.length ?? 0,
  };
}

function runMarkdownTextsSummary(wikiRoot: string, excludeFolder: string) {
  const texts = readWikiMarkdownTexts(wikiRoot, excludeFolder);
  return { count: texts.size };
}

function runFolderNotesSummary(wikiRoot: string, folder: string) {
  const notes = readFolderNotes(wikiRoot, folder);
  return { count: notes.length };
}

const renameInputsCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.rename-inputs`,
    route: ["reader", "rename-inputs"],
    summary: "Run readRenameInputs on a wiki root.",
  },
  wikiInput,
  (wikiRoot) => ({
    message: "Rename inputs read.",
    data: runRenameSummary(wikiRoot),
  }),
);

const textIfExistsCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.text-if-exists`,
    route: ["reader", "text-if-exists"],
    summary: "Run readTextIfExists on a wiki root and path.",
  },
  { ...noInput, options: [wikiOption, pathOption] } as const,
  (wikiRoot, parsed) => ({
    message: "Text read.",
    data: runTextSummary(wikiRoot, parsed["--path"]),
  }),
);

const bytesInWikiCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.bytes-in-wiki`,
    route: ["reader", "bytes-in-wiki"],
    summary: "Run readBytesInWiki on a wiki root and path.",
  },
  { ...noInput, options: [wikiOption, pathOption] } as const,
  (wikiRoot, parsed) => ({
    message: "Bytes read.",
    data: runBytesSummary(wikiRoot, parsed["--path"]),
  }),
);

const wikiMarkdownTextsCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.wiki-markdown-texts`,
    route: ["reader", "wiki-markdown-texts"],
    summary: "Run readWikiMarkdownTexts on a wiki root.",
  },
  { ...noInput, options: [wikiOption, excludeOption] } as const,
  (wikiRoot, parsed) => ({
    message: "Wiki markdown texts read.",
    data: runMarkdownTextsSummary(wikiRoot, parsed["--exclude"] ?? ""),
  }),
);

const folderNotesCommand = wikiReadCommand(
  {
    identity: `${cliName}.reader.folder-notes`,
    route: ["reader", "folder-notes"],
    summary: "Run readFolderNotes on a wiki root and folder.",
  },
  { ...noInput, options: [wikiOption, folderOption] } as const,
  (wikiRoot, parsed) => ({
    message: "Folder notes read.",
    data: runFolderNotesSummary(wikiRoot, parsed["--folder"]),
  }),
);

function runSelectedReader(
  wikiRoot: string,
  reader: string,
  options: {
    readonly path: string | undefined;
    readonly folder: string | undefined;
    readonly exclude: string | undefined;
  },
) {
  switch (reader) {
    case "rename-inputs":
      return runRenameSummary(wikiRoot);
    case "text-if-exists":
      return runTextSummary(wikiRoot, options.path ?? "");
    case "bytes-in-wiki":
      return runBytesSummary(wikiRoot, options.path ?? "");
    case "wiki-markdown-texts":
      return runMarkdownTextsSummary(wikiRoot, options.exclude ?? "");
    case "folder-notes":
      return runFolderNotesSummary(wikiRoot, options.folder ?? "wiki");
    default:
      throw new Error(`Unknown reader: ${reader}`);
  }
}

const plainReadIdentity = `${cliName}.plain.read` as const;
const plainReadCommand = command({
  identity: plainReadIdentity,
  route: ["plain", "read"],
  summary: "Run a wiki core reader directly through withWikiRoot.",
  input: {
    ...noInput,
    options: [
      wikiOption,
      readerChoiceOption,
      optionalPathOption,
      optionalFolderOption,
      excludeOption,
      asyncFlagOption,
    ],
  },
  capabilities: {},
  stations: wikiStations(plainReadIdentity),
  run: async (parsed, context) => {
    const options = {
      path: parsed["--path"],
      folder: parsed["--folder"],
      exclude: parsed["--exclude"],
    };
    const outcome =
      parsed["--async"] === true
        ? await withWikiRoot(parsed["--wiki"], async (wikiRoot) => {
            await Promise.resolve();
            return runSelectedReader(wikiRoot, parsed["--reader"], options);
          })
        : withWikiRoot(parsed["--wiki"], (wikiRoot) =>
            runSelectedReader(wikiRoot, parsed["--reader"], options),
          );
    if (!outcome.ok) {
      return context.result(
        preconditionUnmet(plainReadIdentity),
        outcome.refusal,
      );
    }
    return context.result(
      succeeded(plainReadIdentity),
      report("Plain reader read.", outcome.value),
    );
  },
});

const repoRoot = resolve(import.meta.dirname, "../..");

const causes = {
  ...commonCauses,
  ...wikiCoreCauses,
} as const satisfies CauseTable;

const readerCommands = [
  renameInputsCommand,
  textIfExistsCommand,
  bytesInWikiCommand,
  wikiMarkdownTextsCommand,
  folderNotesCommand,
  plainReadCommand,
] as const;

type FixtureEnvironment = Readonly<Record<string, string | undefined>>;
type StateAddon = ReturnType<typeof stateAddon>;
export type FixtureStateHandle = Pick<
  StateAddon,
  "descriptor" | "transaction" | "report" | "history"
>;

type FixtureSettings = {
  readonly environment: FixtureEnvironment;
  readonly calendar?: WikiCoreOptions["calendar"];
  readonly familyClock?: () => Date;
  readonly ingestion?: boolean;
  readonly ingestionFamilies?: readonly string[];
  readonly ingestionSources?: IngestionDeclarations["sources"];
  readonly ingestionClock?: () => Date;
  readonly relationship?: RelationshipSettings;
  readonly stateHandle?: (state: StateAddon) => FixtureStateHandle;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly weeklyLogApplyFileSeam?: WikiCoreOptions["weeklyLogApplyFileSeam"];
  readonly commandOwnedSections?: readonly SectionHeading[];
};

const defaultFixtureSection: SectionHeading = "Fixture blocks";

type FixtureContract = Parameters<typeof runProcess>[0] & {
  readonly boundary: {
    readonly path: Parameters<typeof usePathParser>[0];
  };
};

function runnersFor(
  contract: FixtureContract,
  environment: FixtureEnvironment,
  coreOptions: WikiCoreOptions,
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
    noteRules,
    crossRecordRules,
    ...(settings.noteSurface === undefined
      ? {}
      : { noteSurface: settings.noteSurface }),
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
  const contract = contractFor({
    cli: cliName,
    commands: [...mountedCoreCommands, ...readerCommands],
    causes,
    installedAddons: ["programs", "diagnostics"],
  });
  return runnersFor(contract, environment, coreOptions);
}

function ingestionFixture(settings: FixtureSettings) {
  const environment = settings.environment;
  const folders = wikiStateFolders(cliName, environment);
  const state = stateAddon({
    root: folders.state,
    report: stateReportIdentity(cliName),
  });
  const stateHandle = settings.stateHandle?.(state) ?? state;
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
  const contract = contractFor({
    cli: cliName,
    commands: [...coreCommands, ...readerCommands, blockPutCommand],
    causes,
    state: state.descriptor,
    installedAddons: ["programs", "diagnostics", "state"],
  });
  return runnersFor(contract, environment, coreOptions, state.emergencyRecord);
}

export function fixtureWiki(settings: FixtureSettings) {
  return settings.ingestion === true
    ? ingestionFixture(settings)
    : plainFixture(settings);
}
