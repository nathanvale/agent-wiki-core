import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wikiCoreFor } from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import {
  type PrivacyLevel,
  privacyLevelExceeds,
} from "../src/note-surface/rules.ts";
import { wikiHighestLevelOf } from "../src/relationship/privacy/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  cleanDraftRow,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const realProcessTimeout = testTimeoutForCommands(5);

const reflectionSentinel = "SENTINEL_REFLECTION_SECRET_991";
const claimSentinel = "SENTINEL_CLAIM_SECRET_992";
const logRowSentinel = "SENTINEL_LOGROW_SECRET_993";

function archetypeEntry(about: string, privacyLevel: PrivacyLevel) {
  return {
    version: 1,
    about,
    privacyLevel,
    sections: [],
    kinds: [],
    questions: [],
  };
}

function archetypeTableWithLevels(): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      "normal-layer": archetypeEntry("Normal layer.", "normal"),
      "high-layer": archetypeEntry("High layer.", "high"),
      "strictest-layer": archetypeEntry(
        "Strictest layer kept in locked storage.",
        "strictest",
      ),
    },
  });
}

function writeArchetypeTable(wiki: string): void {
  writeFileSync(
    join(wiki, "archetypes.json"),
    archetypeTableWithLevels(),
    "utf8",
  );
}
function addArchetypeToAda(wiki: string, name: string): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  writeFileSync(
    notePath,
    noteText.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\narchetypes:\n  - ${name}\n`,
    ),
    "utf8",
  );
}

function writeLogRow(wiki: string, level: PrivacyLevel, what: string): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const row = cleanDraftRow({ level, what });
  writeFileSync(join(dir, "2026.tsv"), `${weeklyLogHeader}\n${row}\n`, "utf8");
}

function createRunner(stateHome: string, highestLevel?: PrivacyLevel) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
      ...(highestLevel === undefined ? {} : { highestLevel }),
    },
  });
}

function assertNoSentinels(text: string): void {
  expect(text).not.toContain(reflectionSentinel);
  expect(text).not.toContain(claimSentinel);
  expect(text).not.toContain(logRowSentinel);
}

function createStrictestSurfaceFixture(wiki: string, stateHome: string) {
  rmSync(join(wiki, "wiki"), { recursive: true, force: true });
  const surface = memoryNoteSurface({
    wikiRoot: wiki,
    adapterKeys: true,
    profile: {
      surface: "strictest-memory",
      notes: "remote",
      publication: "recoverable-steps",
      folding: "available",
      highestLevel: "strictest",
      history: "store-only",
    },
    records: [
      {
        recordId: "person_ada",
        family: "person",
        location: { label: "Strictest / Ada Mercer", href: null },
        title: "Ada Mercer",
        headerFields: {
          record_id: "person_ada",
          family: "person",
          title: "Ada Mercer",
          summary: "Close collaborator.",
          created: "2026-01-01",
          tags: ["wiki"],
          archetypes: ["strictest-layer"],
        },
        sections: { Relationship: [] },
      },
    ],
  });
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    noteSurface: () => surface,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      highestLevel: "strictest",
      clock: () => new Date(fixedClock),
    },
  });
}

describe("spec M ticket 1: privacyLevelExceeds and startup validation", () => {
  test("privacyLevelExceeds uses strict inequality across all three privacy levels", () => {
    expect(wikiHighestLevelOf(undefined)).toBe("high");
    expect(wikiHighestLevelOf({})).toBe("high");
    expect(wikiHighestLevelOf({ highestLevel: "normal" })).toBe("normal");
    expect(privacyLevelExceeds("normal", "normal")).toBe(false);
    expect(privacyLevelExceeds("high", "high")).toBe(false);
    expect(privacyLevelExceeds("strictest", "strictest")).toBe(false);
    expect(privacyLevelExceeds("high", "normal")).toBe(true);
    expect(privacyLevelExceeds("strictest", "normal")).toBe(true);
    expect(privacyLevelExceeds("strictest", "high")).toBe(true);
    expect(privacyLevelExceeds("normal", "high")).toBe(false);
    expect(privacyLevelExceeds("normal", "strictest")).toBe(false);
    expect(privacyLevelExceeds("high", "strictest")).toBe(false);
  });

  test("wikiCoreFor throws on invalid highestLevel and when highestLevel exceeds surface profile ceiling", () => {
    expect(() => {
      Reflect.apply(wikiCoreFor, undefined, [
        "test-wiki",
        {
          relationship: {
            ...defaultCombinedRelationshipSettings,
            highestLevel: "top-secret",
          },
        },
      ]);
    }).toThrow(/highestLevel.*Repair:/);

    expect(() =>
      wikiCoreFor("test-wiki", {
        repoRoot: "",
        environment: {},
        relationship: {
          ...defaultCombinedRelationshipSettings,
          highestLevel: "strictest",
        },
      }),
    ).toThrow(/strictest.*high.*Repair:/);

    const normalSurface = memoryNoteSurface({
      wikiRoot: "",
      profile: { highestLevel: "normal" },
    });
    expect(() =>
      wikiCoreFor("test-wiki", {
        repoRoot: "",
        environment: {},
        noteSurface: () => normalSurface,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          highestLevel: "high",
        },
      }),
    ).toThrow(/high.*normal.*Repair:/);

    const strictestSurface = memoryNoteSurface({
      wikiRoot: "",
      profile: { highestLevel: "strictest" },
    });
    expect(() =>
      wikiCoreFor("test-wiki", {
        repoRoot: "",
        environment: {},
        noteSurface: () => strictestSurface,
        relationship: {
          ...defaultCombinedRelationshipSettings,
          highestLevel: "strictest",
        },
      }),
    ).not.toThrow();
  });
});

async function familyCheckFindingsFor(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
) {
  const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(run.kind).toBe("envelope");
  if (run.kind !== "envelope") throw new Error("Expected envelope");
  return readFamilyCheckFindings(run.envelope.result.data);
}

describe("spec M ticket 1: family check level-above-wiki boundary matrix", () => {
  test("default highestLevel high reports level-above-wiki for strictest note and log row while high passes", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeArchetypeTable(wiki);
    addArchetypeToAda(wiki, "strictest-layer");
    writeLogRow(wiki, "strictest", "Strictest log row.");
    const findings = await familyCheckFindingsFor(
      createRunner(stateHome),
      wiki,
    );
    const noteFinding = findings.find(
      (finding) =>
        finding.check === "archetype" &&
        finding.kind === "level-above-wiki" &&
        finding.path === "wiki/people/ada-mercer.md",
    );
    const logFinding = findings.find(
      (finding) =>
        finding.check === "archetype" &&
        finding.kind === "level-above-wiki" &&
        finding.path === "weekly-log/2026.tsv",
    );
    expect(noteFinding?.detail).toContain("locked storage");
    expect(logFinding?.detail).toContain("locked storage");

    const { wiki: highWiki, stateHome: highState } = await writeRecordedBlocks(
      [],
    );
    writeArchetypeTable(highWiki);
    addArchetypeToAda(highWiki, "high-layer");
    writeLogRow(highWiki, "high", "High log row.");
    const highFindings = await familyCheckFindingsFor(
      createRunner(highState),
      highWiki,
    );
    expect(
      highFindings.filter((finding) => finding.kind === "level-above-wiki"),
    ).toEqual([]);
  });

  test("highestLevel normal emits level-above-wiki for high note and high log row", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeArchetypeTable(wiki);
    addArchetypeToAda(wiki, "high-layer");
    writeLogRow(wiki, "high", "High row in normal wiki.");
    const findings = await familyCheckFindingsFor(
      createRunner(stateHome, "normal"),
      wiki,
    );
    expect(
      findings.some(
        (finding) =>
          finding.check === "archetype" &&
          finding.kind === "level-above-wiki" &&
          finding.path === "wiki/people/ada-mercer.md",
      ),
    ).toBe(true);
    expect(
      findings.some(
        (finding) =>
          finding.check === "archetype" &&
          finding.kind === "level-above-wiki" &&
          finding.path === "weekly-log/2026.tsv",
      ),
    ).toBe(true);
  });

  test("highestLevel strictest on a custom strictest surface reports zero level-above-wiki and chapter plan preserves noteLevel strictest", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeArchetypeTable(wiki);
    writeLogRow(wiki, "strictest", "Allowed in strictest wiki.");
    const cli = createStrictestSurfaceFixture(wiki, stateHome);
    const findings = await familyCheckFindingsFor(cli, wiki);
    expect(
      findings.filter((finding) => finding.kind === "level-above-wiki"),
    ).toEqual([]);

    const planRun = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(planRun.kind).toBe("envelope");
    if (planRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(planRun.exitCode).toBe(0);
    const data = readObject(planRun.envelope.result.data, "data", (r) => r);
    expect(data["noteLevel"]).toBe("strictest");
  });
});

async function seedStrictestRecordWithSentinels() {
  const { wiki, stateHome } = await writeRecordedBlocks([
    {
      key: "2026-03 March",
      appearance: "approved",
      plain: [
        "### 2026-03 March · Seedlings",
        "",
        "1 Mar to 31 Mar 2026 · 1 text · no gaps · approved by Ada",
        "",
        `- Observed: ${claimSentinel}`,
      ].join("\n"),
      fields: chapterFields({
        window: "2026-03-01..2026-03-31",
        counted: "1 text",
        claimEvidence: "1: chat:1",
        approved: "2026-04-01 by Ada",
      }),
    },
  ]);
  writeFileSync(
    join(wiki, "archetypes.json"),
    archetypeTableWithLevels(),
    "utf8",
  );
  addArchetypeToAda(wiki, "strictest-layer");
  writeLogRow(wiki, "strictest", logRowSentinel);
  return { wiki, stateHome };
}

describe("spec M ticket 1: zero-leak privacy-refused across reading and apply commands", () => {
  test(
    "chapter plan, weekly-log plan, chapter show, chapter apply, and weekly-log apply refuse strictest records with exit 3 and zero sentinel leaks",
    async () => {
      const { wiki, stateHome } = await seedStrictestRecordWithSentinels();
      const cli = createRunner(stateHome);

      const batchPath = join(wiki, "reflection-batch.json");
      writeFileSync(
        batchPath,
        JSON.stringify({
          contractVersion: 1,
          source: "reflection",
          batchId: "batch-strictest-sentinel",
          coveredWindow: {
            start: "2026-04-01T00:00:00Z",
            end: "2026-05-01T00:00:00Z",
          },
          items: [
            {
              itemId: "ref-sentinel-1",
              itemKind: "reflection",
              occurredAt: "2026-04-10T10:00:00Z",
              subjectRecordIds: ["person_ada"],
              locator: "reflection:sentinel-1",
              text: reflectionSentinel,
            },
          ],
        }),
        "utf8",
      );
      await cli.inProcess([
        "ingestion",
        "batch",
        "push",
        "--wiki",
        wiki,
        "--batch",
        batchPath,
      ]);

      const logDraftPath = writeWeeklyLogDraft([
        cleanDraftRow({ id: "L2", what: "New row." }),
      ]);
      const draftPath = join(wiki, "draft.md");
      writeFileSync(draftPath, "## Relationship\n", "utf8");

      const commands = [
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        ["weekly-log", "plan", "--wiki", wiki, "--record", "person_ada"],
        [
          "chapter",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--chapter-key",
          "2026-03",
        ],
        [
          "chapter",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          draftPath,
        ],
        [
          "chapter",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--repair",
        ],
        [
          "weekly-log",
          "apply",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--draft",
          logDraftPath,
        ],
      ] as const;

      for (const argv of commands) {
        const run = await cli.inProcess([...argv]);
        expect(run.kind).toBe("envelope");
        if (run.kind !== "envelope") throw new Error("Expected envelope");
        expect(run.exitCode).toBe(3);
        expect(run.envelope.message).toContain("privacy-refused");
        assertNoSentinels(JSON.stringify(run.envelope));
      }
    },
    realProcessTimeout,
  );

  test(
    "real CLI chapter plan, weekly-log plan, and chapter show refuse strictest record with exit 3 and zero sentinel leaks",
    async () => {
      const { wiki, stateHome } = await seedStrictestRecordWithSentinels();
      const cliEnv = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: fixedClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      };

      for (const argv of [
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        ["weekly-log", "plan", "--wiki", wiki, "--record", "person_ada"],
        [
          "chapter",
          "show",
          "--wiki",
          wiki,
          "--record",
          "person_ada",
          "--chapter-key",
          "2026-03",
        ],
      ]) {
        const result = runConsumerCli(argv, realProcessTimeout, cliEnv);
        expect(result.exitCode).toBe(3);
        expect(result.envelope.message).toContain("privacy-refused");
        assertNoSentinels(JSON.stringify(result.envelope));
      }
    },
    realProcessTimeout,
  );
});
