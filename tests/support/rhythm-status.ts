import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { expect } from "bun:test";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { createChapterApplyWiki } from "./chapter-apply.ts";
import { exampleDeclarationsOracle } from "./ingestion.ts";
import { defaultCombinedRelationshipSettings } from "./relationship.ts";

const kernelDiagnosticsFolder = join(
  "my-agent-dojo",
  "fixture-wiki",
  "diagnostics",
);

function isKernelDiagnostics(folder: string, path: string): boolean {
  return relative(folder, path) === kernelDiagnosticsFolder;
}

function entriesUnder(
  folder: string,
  path: string,
): readonly (readonly [string, string])[] {
  const entries = readdirSync(path, { withFileTypes: true }).toSorted(
    (left, right) => (left.name < right.name ? -1 : 1),
  );
  return entries.flatMap((entry) => {
    const child = join(path, entry.name);
    const key = `${folder}:${relative(folder, child)}`;
    if (isKernelDiagnostics(folder, child)) return [];
    if (!entry.isDirectory()) {
      return [
        [
          key,
          createHash("sha256").update(readFileSync(child)).digest("hex"),
        ] as const,
      ];
    }
    const inside = entriesUnder(folder, child);
    const onlyDiagnostics =
      inside.length === 0 && readdirSync(child).length > 0;
    return onlyDiagnostics ? [] : [[`${key}/`, "folder"] as const, ...inside];
  });
}

function folderBytes(folder: string): readonly (readonly [string, string])[] {
  return existsSync(folder) ? entriesUnder(folder, folder) : [];
}

export function bytesOfFolders(
  folders: readonly string[],
): readonly (readonly [string, string])[] {
  return folders.flatMap((folder) => folderBytes(folder));
}

const rhythmClock = "2026-05-15T12:00:00Z";

type RhythmPerson = {
  readonly recordId: string;
  readonly name: string;
  readonly title?: string;
  readonly level?: "normal" | "high";
  readonly chapterLength?: "quarterly";
};

function slugOf(name: string): string {
  return name.toLowerCase().replaceAll(" ", "-");
}

export function rhythmPersonPath(wiki: string, name: string): string {
  return join(wiki, `wiki/people/${slugOf(name)}.md`);
}

function archetypeLinesOf(person: RhythmPerson): readonly string[] {
  const names = [
    ...(person.level === "high" ? ["close"] : []),
    ...(person.chapterLength === "quarterly" ? ["seasonal"] : []),
  ];
  return names.length === 0
    ? []
    : ["archetypes:", ...names.map((name) => `  - ${name}`)];
}

function writeRhythmPerson(wiki: string, person: RhythmPerson): string {
  const [first] = person.name.split(" ");
  const lines = [
    "---",
    "family: person",
    `title: "${person.title ?? person.name}"`,
    `summary: "${first ?? person.name} is a friend from the allotment garden."`,
    "created: 2026-01-10",
    "tags:",
    "  - wiki",
    "  - people",
    `record_id: ${person.recordId}`,
    "contact_sources:",
    `  - "apple:${slugOf(person.name)}"`,
    "status: active",
    "relationship_types:",
    "  - friend",
    ...archetypeLinesOf(person),
    "---",
    "",
    `# ${person.name}`,
    "",
    "## My notes",
    "",
    "Shared tool shed key on the porch hook.",
    "",
  ];
  const path = rhythmPersonPath(wiki, person.name);
  writeFileSync(path, lines.join("\n"), "utf8");
  return path;
}

const closeArchetypes = {
  formatVersion: 1,
  archetypes: {
    close: {
      version: 1,
      about: "A close friend.",
      privacyLevel: "high",
      sections: [],
      kinds: [],
      questions: [],
      prompts: [],
    },
    seasonal: {
      version: 1,
      about: "A friend seen each season.",
      privacyLevel: "normal",
      chapterLength: "quarterly",
      sections: [],
      kinds: [],
      questions: [],
      prompts: [],
    },
  },
};

export function rhythmWiki(people: readonly RhythmPerson[]): string {
  const wiki = createChapterApplyWiki();
  rmSync(join(wiki, "wiki/people/ada-mercer.md"));
  const tablePath = join(wiki, "family-table.json");
  const table: unknown = JSON.parse(readFileSync(tablePath, "utf8"));
  const families: unknown =
    typeof table === "object" && table !== null
      ? Reflect.get(table, "families")
      : undefined;
  const person: unknown = Array.isArray(families) ? families[0] : undefined;
  if (typeof person !== "object" || person === null) {
    throw new Error("Expected the person family.");
  }
  Reflect.set(person, "recordIdRequired", false);
  writeFileSync(tablePath, `${JSON.stringify(table, null, 2)}\n`, "utf8");
  writeFileSync(
    join(wiki, "archetypes.json"),
    `${JSON.stringify(closeArchetypes, null, 2)}\n`,
    "utf8",
  );
  for (const entry of people) writeRhythmPerson(wiki, entry);
  return wiki;
}

export const sourcesWithCalendar = {
  ...exampleDeclarationsOracle.sources,
  calendar: { channels: ["meeting"], scheduled: true as const },
};

export function rhythmCli(
  stateHome: string,
  options: {
    readonly clock?: string;
    readonly ingestionClock?: string;
    readonly noteSurface?: NonNullable<
      Parameters<typeof fixtureWiki>[0]
    >["noteSurface"];
    readonly birthdays?: (typeof defaultCombinedRelationshipSettings)["birthdays"];
  } = {},
) {
  const clock = options.clock ?? rhythmClock;
  const ingestionClock = options.ingestionClock ?? clock;
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    ingestionSources: sourcesWithCalendar,
    ingestionClock: () => new Date(ingestionClock),
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(clock),
      ...(options.birthdays === undefined
        ? {}
        : { birthdays: options.birthdays }),
    },
    ...(options.noteSurface === undefined
      ? {}
      : { noteSurface: options.noteSurface }),
  });
}

export function rhythmProcessEnvironment(
  stateHome: string,
  clock = rhythmClock,
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
    FIXTURE_WIKI_SCHEDULED_CALENDAR: "1",
    FIXTURE_WIKI_CLOCK: clock,
    FIXTURE_WIKI_INGESTION_CLOCK: clock,
    FIXTURE_WIKI_FAMILY_CLOCK: clock,
    FIXTURE_WIKI_TIME_ZONE: "Europe/Lisbon",
  };
}

export async function rhythmStatusEnvelope(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
) {
  const outcome = await cli.inProcess(["rhythm", "status", "--wiki", wiki]);
  if (outcome.kind !== "envelope") {
    throw new Error("Expected an envelope from rhythm status.");
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return outcome.envelope;
}

export async function putRhythmBlock(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  input: {
    readonly record: string;
    readonly key: string;
    readonly plain: string;
    readonly appearance: "approved" | "command";
    readonly fields: string;
  },
): Promise<void> {
  const put = await cli.inProcess([
    "fixture-block",
    "put",
    "--wiki",
    wiki,
    "--record",
    input.record,
    "--section",
    "Relationship",
    "--key",
    input.key,
    "--plain",
    input.plain,
    "--appearance",
    input.appearance,
    "--written-on",
    "2026-05-01T08:00:00Z",
    "--fields",
    input.fields,
  ]);
  if (put.kind !== "envelope") throw new Error("Expected an envelope.");
  expect(put.exitCode, put.envelope.message).toBe(0);
}

export async function rhythmDataOf(
  cli: ReturnType<typeof fixtureWiki>,
  argv: readonly string[],
): Promise<Readonly<Record<string, unknown>>> {
  const outcome = await cli.inProcess(argv);
  if (outcome.kind !== "envelope") throw new Error("Expected an envelope.");
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  const data: unknown = outcome.envelope.result.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`Expected data from ${argv.join(" ")}.`);
  }
  return Object.fromEntries(Object.entries(data));
}
