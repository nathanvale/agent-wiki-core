import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseWeeklyLogFiles } from "../../src/relationship/weekly-log/parse/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  parseWeeklyLogRelativePath,
  weeklyLogHeader,
} from "../../src/relationship/weekly-log/rules.ts";
import { parseWeeklyLogFileKey } from "../../src/shared/local-day/rules.ts";
import { fixtureWiki } from "../fixtures/consumer.ts";
import { pushBatchInProcess, recordedChapter } from "./chapter-plan.ts";
import { readObject } from "./json.ts";
import { writeRecordedBlocks } from "./relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonNote,
} from "./relationship.ts";
import { testFolder } from "./test-folder.ts";
import { root, testTimeoutForCommands } from "./wiki.ts";

export const fixedClock = "2026-05-15T12:00:00Z";
export const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
export const cliTimeout = testTimeoutForCommands(6);

const archetypesWithPetOwner = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    "pet-owner": {
      version: 1,
      about: "Fictional pet-owner archetype.",
      privacyLevel: "normal",
      sections: [],
      kinds: [
        { name: "pet-clash", means: "A disagreement about a shared pet." },
      ],
      questions: [],
    },
    neighbour: {
      version: 1,
      about: "Fictional neighbour archetype.",
      privacyLevel: "normal",
      sections: [],
      kinds: [{ name: "favour", means: "A neighbourly favour." }],
      questions: [],
    },
  },
});

const defaultRow: Readonly<Record<string, string>> = {
  id: "L1",
  date: "2026-05-10",
  week: "2026-W19",
  record: "person_ada",
  kind: "interaction",
  what: "Met at the garden gate.",
  event: "-",
  evidence: "chat:held-1",
  refs: "-",
  archetype: "-",
  level: "normal",
  seal: "-",
};

export function makeRow(
  overrides: Readonly<Record<string, string>> = {},
): string {
  const fields: Readonly<Record<string, string>> = {
    ...defaultRow,
    ...overrides,
  };
  return Object.keys(defaultRow)
    .map((key) => fields[key])
    .join("\t");
}

export function writeDraftFile(rows: readonly string[]): string {
  const filePath = join(testFolder("capture-draft-"), "draft.tsv");
  writeFileSync(filePath, `${rows.join("\n")}\n`, "utf8");
  return filePath;
}

function mountedCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      labelWords: ["toxic"],
      clock: () => new Date(fixedClock),
    },
  });
}

export async function seedWiki(options?: {
  readonly adaArchetypes?: readonly string[];
}) {
  const seeded = await writeRecordedBlocks([
    recordedChapter({
      key: "2026-04 April",
      heading: "2026-04 April · Spring notes",
      summaryLine:
        "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
      window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
      approved: "2026-05-01 by Ada",
      appearance: "approved",
    }),
  ]);
  writeFileSync(join(seeded.wiki, "archetypes.json"), archetypesWithPetOwner);
  if (options?.adaArchetypes !== undefined) {
    const adaPath = join(seeded.wiki, "wiki/people/ada-mercer.md");
    const archetypeList = options.adaArchetypes
      .map((name) => `  - ${name}`)
      .join("\n");
    writeFileSync(
      adaPath,
      readFileSync(adaPath, "utf8").replace(
        'record_id: "person_ada"\n---',
        `record_id: "person_ada"\narchetypes:\n${archetypeList}\n---`,
      ),
    );
  }
  writeFileSync(
    join(seeded.wiki, "wiki/people/grace-hopper.md"),
    relationshipPersonNote({ recordId: "person_grace" })
      .replaceAll("Ada Mercer", "Grace Hopper")
      .replace('summary: "Ada ', 'summary: "Grace '),
  );
  const cli = mountedCli(seeded.stateHome);
  await pushBatchInProcess(cli, seeded.wiki, {
    version: 1,
    source: "chat",
    window: { from: "2026-05-01T00:00:00Z", through: "2026-05-15T12:00:00Z" },
    records: ["person_ada"],
    items: [
      {
        id: "held-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:held-1",
        occurred: "2026-05-10T10:00:00Z",
        channel: "direct",
      },
    ],
  });
  return { ...seeded, cli };
}

async function runInProcessData(
  cli: ReturnType<typeof fixtureWiki>,
  argv: readonly string[],
  label: string,
): Promise<Readonly<Record<string, unknown>>> {
  const outcome = await cli.inProcess([...argv]);
  if (outcome.kind !== "envelope") {
    throw new Error(`Expected envelope from ${label}.`);
  }
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  return readObject(outcome.envelope.result.data, "data", (row) => row);
}

export async function runFamilyCheckKinds(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
): Promise<
  readonly {
    readonly kind: string;
    readonly detail: string;
    readonly line: number | undefined;
  }[]
> {
  const data = await runInProcessData(
    cli,
    ["family", "check", "--wiki", wiki],
    "family check",
  );
  const rawFindings = data["findings"];
  if (!Array.isArray(rawFindings)) {
    throw new Error("Expected findings array from family check.");
  }
  return rawFindings.map((entry) => {
    const record = readObject(entry, "finding", (row) => row);
    const rawLine = record["line"];
    return {
      kind: String(record["kind"]),
      detail: String(record["detail"]),
      line: typeof rawLine === "number" ? rawLine : undefined,
    };
  });
}

export async function runDraftAuditFindings(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  draftRows: readonly string[],
): Promise<{
  readonly status: string;
  readonly findings: readonly {
    readonly kind: string;
    readonly detail: string;
  }[];
}> {
  const data = await runInProcessData(
    cli,
    [
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      writeDraftFile(draftRows),
    ],
    "weekly-log plan --draft",
  );
  const draft = readObject(data["draft"], "draft", (row) => row);
  const rawFindings = draft["findings"];
  if (!Array.isArray(rawFindings)) throw new Error("Expected draft.findings.");
  const findings = rawFindings.map((entry) => {
    const record = readObject(entry, "finding", (row) => row);
    return { kind: String(record["kind"]), detail: String(record["detail"]) };
  });
  return { status: String(draft["status"]), findings };
}

export function parseRowsForTest(rows: readonly string[]): {
  readonly rows: readonly WeeklyLogRow[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
} {
  const path = parseWeeklyLogRelativePath("weekly-log/2026.tsv");
  const fileKey = parseWeeklyLogFileKey("2026");
  if (path === null || fileKey === null) throw new Error("Invalid path/key.");
  const parsed = parseWeeklyLogFiles([
    { path, fileKey, text: `${[weeklyLogHeader, ...rows].join("\n")}\n` },
  ]);
  expect(parsed.findings).toEqual([]);
  const rowsById = new Map<LogRowId, WeeklyLogRow>();
  for (const row of parsed.rows) rowsById.set(row.id, row);
  return { rows: parsed.rows, rowsById };
}
