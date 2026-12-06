import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commonCauses, contractFor, runInProcess } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  sectionAccessFor,
  stateReportIdentity,
  usePathParser,
  wikiCoreCauses,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { publishSection, readSection } from "agent-wiki-core/notes";
import { chatBatch, chatItem, exampleDeclarationsOracle } from "./ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  personNote,
  storePathIn,
} from "./ingestion-wiki.ts";
import { createWikiTable } from "./note-create.ts";
import { familyWikiFixture } from "./family-wiki.ts";
import {
  defaultCombinedRelationshipSettings,
  defaultRelationshipSettings,
} from "./relationship.ts";
import { fixedTestDay } from "./seal-check.ts";
import { testFolder } from "./test-folder.ts";
import { root } from "./wiki.ts";

const calendarCliName = "fixture-wiki";
export const calendarSectionHeading = "Fixture blocks";
export const calendarRecordId = "person_ada_example";
const calendarNotePath = "wiki/people/ada-example.md";

const causes = {
  ...commonCauses,
  ...wikiCoreCauses,
} as const;

type CalendarCliSettings = {
  readonly stateHome: string;
  readonly calendar?: {
    readonly timeZone?: string;
    readonly clock?: () => Date;
  };
  readonly familyClock?: () => Date;
  readonly ingestion?: boolean;
  readonly ingestionClock?: () => Date;
  readonly relationship?: RelationshipSettings;
  readonly commandOwnedSections?: readonly string[];
};

export function calendarCli(settings: CalendarCliSettings) {
  const environment = { XDG_STATE_HOME: settings.stateHome };
  const folders = wikiStateFolders(calendarCliName, environment);
  const state = stateAddon({
    root: folders.state,
    report: stateReportIdentity(calendarCliName),
  });
  const sharedOptions = {
    repoRoot: root,
    environment,
    ...(settings.calendar === undefined ? {} : { calendar: settings.calendar }),
    ...(settings.familyClock === undefined
      ? {}
      : { family: { clock: settings.familyClock } }),
    ...(settings.relationship === undefined
      ? {}
      : { relationship: settings.relationship }),
    ...(settings.commandOwnedSections === undefined
      ? {}
      : { commandOwnedSections: settings.commandOwnedSections }),
  };
  const runnersFrom = (
    contract: Parameters<typeof runInProcess>[0] & {
      readonly boundary: {
        readonly path: Parameters<typeof usePathParser>[0];
      };
    },
    options: Parameters<typeof sectionAccessFor>[0],
  ) => {
    usePathParser(contract.boundary.path);
    return {
      inProcess: (argv: readonly string[]) =>
        runInProcess(contract, {
          addons: {
            programs: programsAddon(),
            diagnostics: diagnosticsAddon({
              cli: calendarCliName,
              environment,
              argv,
            }),
          },
          emergencyRecord: state.emergencyRecord,
        })(argv),
      sectionAccessFor: (wikiRoot: string) =>
        sectionAccessFor(options, wikiRoot),
    };
  };

  if (settings.ingestion === true) {
    const ingestionOptions = {
      ...sharedOptions,
      ingestion: {
        ...exampleDeclarationsOracle,
        ...(settings.ingestionClock === undefined
          ? {}
          : { clock: settings.ingestionClock }),
        state,
      },
    };
    const contract = contractFor({
      cli: calendarCliName,
      commands: wikiCoreFor(calendarCliName, ingestionOptions),
      causes,
      state: state.descriptor,
      installedAddons: ["programs", "diagnostics", "state"],
    });
    return runnersFrom(contract, ingestionOptions);
  }
  const stateOptions = {
    ...sharedOptions,
    state,
  };
  const contract = contractFor({
    cli: calendarCliName,
    commands: wikiCoreFor(calendarCliName, stateOptions),
    causes,
    state: state.descriptor,
    installedAddons: ["programs", "diagnostics", "state"],
  });
  return runnersFrom(contract, stateOptions);
}

export function createNoteCalendarWiki(): {
  readonly wikiRoot: string;
  readonly stateHome: string;
} {
  const wikiRoot = familyWikiFixture({
    table: createWikiTable,
    templates: {},
    notes: {
      "wiki/inbox/draft-note.md": "# Draft Note\n\nBody text.\n",
    },
  });
  return { wikiRoot, stateHome: newStateHome() };
}

export function createIngestionCalendarWiki(): {
  readonly wikiRoot: string;
  readonly stateHome: string;
  readonly storePath: string;
  readonly batchPath: string;
} {
  const sectionNote = [
    personNote(calendarRecordId).trimEnd(),
    "",
    `## ${calendarSectionHeading}`,
    "",
    "## My notes",
    "",
    "Owner notes stay put.",
    "",
  ].join("\n");
  const wikiRoot = ingestionWiki({
    notes: { [calendarNotePath]: sectionNote },
  });
  const stateHome = newStateHome();
  const batchFolder = testFolder("calendar-batch-");
  mkdirSync(batchFolder, { recursive: true });
  const batchPath = join(batchFolder, "batch.json");
  writeFileSync(
    batchPath,
    `${JSON.stringify(chatBatch([chatItem("msg-1")]), null, 2)}\n`,
  );
  return {
    wikiRoot,
    stateHome,
    storePath: storePathIn(stateHome),
    batchPath,
  };
}

export function relationshipWithoutZoneSettings(): RelationshipSettings {
  return {
    ...defaultRelationshipSettings,
    reflectionSource: "reflection",
  };
}

export function relationshipWithZoneSettings(
  timeZone: string,
  clock?: () => Date,
): RelationshipSettings {
  return {
    ...defaultCombinedRelationshipSettings,
    timeZone,
    ...(clock === undefined ? {} : { clock }),
  };
}

export function readCreatedField(notePath: string): string | null {
  const text = readFileSync(notePath, "utf8");
  const match = /^created:\s*"?(\d{4}-\d{2}-\d{2})"?$/m.exec(text);
  return match?.[1] ?? null;
}

export function readReceiptArrivedAt(storePath: string): readonly string[] {
  if (!existsSync(storePath)) return [];
  const database = new Database(storePath, { readonly: true });
  try {
    return database
      .query<{ readonly arrived_at: string }, []>(
        "SELECT arrived_at FROM receipts ORDER BY sequence",
      )
      .all()
      .map((row) => row.arrived_at);
  } finally {
    database.close();
  }
}

export function readBlockWrittenAt(
  storePath: string,
): readonly { readonly block_key: string; readonly written_at: string }[] {
  if (!existsSync(storePath)) return [];
  const database = new Database(storePath, { readonly: true });
  try {
    return database
      .query<{ readonly block_key: string; readonly written_at: string }, []>(
        "SELECT block_key, written_at FROM block_entries ORDER BY block_key",
      )
      .all();
  } finally {
    database.close();
  }
}

export async function publishSampleBlock(
  cli: ReturnType<typeof calendarCli>,
  wikiRoot: string,
  key: string,
  operationId: string,
) {
  const access = cli.sectionAccessFor(wikiRoot);
  const read = await readSection(
    access,
    calendarRecordId,
    calendarSectionHeading,
  );
  if (read.kind !== "read") {
    throw new Error(`Section read refused: ${read.fault.kind}`);
  }
  const prepared = publishSection(access, {
    base: read.section,
    edit: [
      {
        kind: "put",
        block: {
          key,
          plain: `### ${key}\n\nRecorded block body for ${operationId}.`,
          appearance: { kind: "command", writtenOn: fixedTestDay },
        },
      },
    ],
    headerFields: [],
    fields: {},
    privacy: "normal",
    commandIdentity: `${calendarCliName}.fixture-block.put`,
  });
  if (prepared.kind !== "ready") {
    throw new Error(`Section publish refused: ${prepared.fault.kind}`);
  }
  return prepared.publication.commit({ operationId });
}
