import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { RelationshipSettings } from "agent-wiki-core/commands";
import { fixtureWiki } from "../fixtures/consumer.ts";
import {
  briefHeadingsArchetypesJson,
  briefHeadingsFamilyTableJson,
  briefHeadingsFixtureNotes,
} from "./brief-headings-data.ts";
import { firstStoreId, writeBatchFile } from "./ingestion-wiki.ts";
import { chatBatch, chatItem } from "./ingestion.ts";
import { parseJson, parseJsonRecord, readObject, readString } from "./json.ts";
import { testFolder } from "./test-folder.ts";
import { root, spawnCliJson, spawnCliPlain } from "./wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixtureClock = "2026-05-15T12:00:00Z";
export const briefHeadingsSetting = { trip: "Before you go" } as const;

function readWordList(relativePath: string): readonly string[] {
  const fullPath = resolve(root, relativePath);
  const parsed = parseJson(readFileSync(fullPath, "utf8"), fullPath);
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected JSON array in ${fullPath}.`);
  }
  return parsed.map((entry, index) =>
    readString(entry, `${fullPath}[${String(index)}]`),
  );
}

export function createBriefHeadingsFixture(prefix: string): {
  readonly wiki: string;
  readonly stateHome: string;
} {
  const folder = testFolder(prefix);
  const wiki = join(folder, "wiki-root");
  const stateHome = join(folder, "state");
  mkdirSync(join(wiki, "wiki/trips"), { recursive: true });
  mkdirSync(join(wiki, "wiki/people"), { recursive: true });
  mkdirSync(stateHome, { recursive: true });
  writeFileSync(
    join(wiki, "family-table.json"),
    `${briefHeadingsFamilyTableJson}\n`,
    "utf8",
  );
  writeFileSync(
    join(wiki, "archetypes.json"),
    `${briefHeadingsArchetypesJson}\n`,
    "utf8",
  );
  writeFileSync(
    join(wiki, "item-store-id.json"),
    `${JSON.stringify({ version: 1, storeId: firstStoreId })}\n`,
    "utf8",
  );
  for (const [relativePath, content] of Object.entries(
    briefHeadingsFixtureNotes,
  )) {
    writeFileSync(join(wiki, relativePath), content, "utf8");
  }
  return { wiki, stateHome };
}

export function briefHeadingsRelationshipSettings(
  overrides: Partial<RelationshipSettings> = {},
): RelationshipSettings {
  return {
    sectionHeading: "Relationship",
    labelWords: readWordList("examples/relationship/label-words.json"),
    toneWords: readWordList("examples/relationship/tone-words.json"),
    writtenSources: ["chat", "mail"],
    emptyHeadings: ["Current relationship context"],
    briefHeadings: briefHeadingsSetting,
    timeZone: "Europe/Lisbon",
    reflectionSource: "reflection",
    reflectionKind: "own-words",
    clock: () => new Date(fixtureClock),
    ...overrides,
  };
}

export function briefHeadingsFixtureWiki(
  stateHome: string,
  overrides: {
    readonly relationship?: Partial<RelationshipSettings>;
    readonly families?: readonly string[];
    readonly ingestion?: boolean;
  } = {},
) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: overrides.ingestion ?? true,
    ingestionFamilies: overrides.families ?? ["person", "trip"],
    relationship: briefHeadingsRelationshipSettings(overrides.relationship),
  });
}

function fixtureCliEnv(
  stateHome: string,
  overrides: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: fixtureClock,
    FIXTURE_WIKI_FAMILIES: "person,trip",
    FIXTURE_WIKI_BRIEF_HEADINGS: JSON.stringify(briefHeadingsSetting),
    ...overrides,
  };
}

function readEnvelopeResult(envelopeValue: unknown, label: string) {
  const envelope = readObject(envelopeValue, label, (f) => f);
  const result = readObject(envelope["result"], `${label}.result`, (f) => f);
  const rawData = result["data"];
  const data =
    rawData === null || rawData === undefined
      ? null
      : readObject(rawData, `${label}.result.data`, (f) => f);
  return {
    outcome: readString(result["outcome"], `${label}.result.outcome`),
    causeCode: readString(result["causeCode"], `${label}.result.causeCode`),
    message: readString(envelope["message"], `${label}.message`),
    data,
  };
}

export function runBriefHeadingsCliJsonAndPlain(input: {
  readonly args: readonly string[];
  readonly stateHome: string;
  readonly timeoutMilliseconds: number;
  readonly envOverrides?: Readonly<Record<string, string>>;
}) {
  const env = fixtureCliEnv(input.stateHome, input.envOverrides);
  const jsonRun = spawnCliJson(consumerCliPath, input.args, {
    timeoutMilliseconds: input.timeoutMilliseconds,
    extraEnv: env,
  });
  const plainRun = spawnCliPlain(consumerCliPath, input.args, {
    timeoutMilliseconds: input.timeoutMilliseconds,
    extraEnv: env,
  });
  return {
    jsonRun,
    plainRun,
    parsed: readEnvelopeResult(
      parseJsonRecord(jsonRun.stdout, input.args.join(" ")),
      input.args.join(" "),
    ),
  };
}

export async function runBriefHeadingsInProcess(
  app: ReturnType<typeof briefHeadingsFixtureWiki>,
  argv: readonly string[],
  label: string,
): Promise<{
  readonly exitCode: number;
  readonly parsed: ReturnType<typeof readEnvelopeResult>;
}> {
  const outcome = await app.inProcess(argv);
  if (outcome.kind !== "envelope") {
    throw new Error(`Expected envelope from ${label}, got ${outcome.kind}.`);
  }
  return {
    exitCode: outcome.exitCode,
    parsed: readEnvelopeResult(outcome.envelope, label),
  };
}

export async function seedBriefHeadingsEvidenceItem(
  wiki: string,
  stateHome: string,
): Promise<void> {
  const batchPath = writeBatchFile(
    chatBatch(
      [
        chatItem("ferry-1", {
          record: "trip_tasman_loop",
          locator: "chat:ferry-1",
          occurred: "2026-05-10T09:00:00Z",
        }),
      ],
      {
        window: {
          from: "2026-05-01T00:00:00Z",
          through: "2026-05-15T00:00:00Z",
        },
        records: ["trip_tasman_loop"],
      },
    ),
    "brief-headings-batch.json",
  );
  const pushed = await runBriefHeadingsInProcess(
    briefHeadingsFixtureWiki(stateHome),
    ["ingestion-batch", "push", "--wiki", wiki, "--batch", batchPath, "--json"],
    "seed fixture batch",
  );
  if (pushed.exitCode !== 0) {
    throw new Error(
      `Failed to seed fixture batch (exit ${String(pushed.exitCode)}): ${pushed.parsed.message}`,
    );
  }
}

export function addCollidingArchetypeSection(
  wiki: string,
  sectionTitle: string,
): void {
  const path = join(wiki, "archetypes.json");
  const parsed = parseJsonRecord(readFileSync(path, "utf8"), path);
  const archetypes = readObject(
    parsed["archetypes"],
    "archetypes.json.archetypes",
    (f) => f,
  );
  const rainPlan = readObject(
    archetypes["rain-plan"],
    "archetypes.json.archetypes.rain-plan",
    (f) => f,
  );
  const updated = {
    ...parsed,
    archetypes: {
      ...archetypes,
      "rain-plan": {
        ...rainPlan,
        sections: [
          {
            id: "departure-notes",
            title: sectionTitle,
            columns: ["Item", "Note"],
          },
        ],
      },
    },
  };
  writeFileSync(path, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
}
