import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wikiCoreFor } from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import {
  type PrivacyLevel,
  privacyLevelExceeds,
} from "../src/note-surface/rules.ts";
import { wikiHighestLevelOf } from "../src/relationship/privacy/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  addArchetypeToAda,
  assertNoSentinels,
  fixedClock,
  seedStrictestRecordWithSentinels,
  writeArchetypeTable,
  writeLogRow,
} from "./support/highest-level.ts";
import { readNumber, readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckOutcome } from "./support/seal-check.ts";
import {
  cleanDraftRow,
  writeWeeklyLogDraft,
} from "./support/weekly-log-apply.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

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

  test("wikiCoreFor throws when default highestLevel high exceeds a custom normal surface ceiling", () => {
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
        },
      }),
    ).toThrow(/high.*normal.*Repair:/);
  });
});

async function familyCheckOutcomeFor(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
) {
  const run = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(run.kind).toBe("envelope");
  if (run.kind !== "envelope") throw new Error("Expected envelope");
  return readFamilyCheckOutcome(run.envelope.result.data);
}

describe("spec M ticket 1: family check level-above-wiki boundary matrix", () => {
  test("default highestLevel high reports level-above-wiki for strictest note and log row while high passes", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeArchetypeTable(wiki);
    addArchetypeToAda(wiki, "strictest-layer");
    writeLogRow(wiki, "strictest", "Strictest log row.");
    const { findings } = await familyCheckOutcomeFor(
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
    const { findings: highFindings } = await familyCheckOutcomeFor(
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
    const { findings } = await familyCheckOutcomeFor(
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
    const outcome = await familyCheckOutcomeFor(cli, wiki);
    expect(outcome.notes).toBe(1);
    expect(
      outcome.findings.filter((finding) => finding.kind === "level-above-wiki"),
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
    expect(planRun.exitCode, planRun.envelope.message).toBe(0);
    const data = readObject(planRun.envelope.result.data, "data", (r) => r);
    expect(data["noteLevel"]).toBe("strictest");
  });
});

describe("spec M ticket 1: in-process zero-leak privacy-refused across reading and apply commands", () => {
  test(
    "chapter plan, weekly-log plan, chapter show, chapter apply, and weekly-log apply refuse strictest records with exit 3 and zero envelope sentinel leaks",
    async () => {
      const { wiki, stateHome, batchPath } =
        await seedStrictestRecordWithSentinels();
      const cli = createRunner(stateHome);

      const pushRun = await cli.inProcess([
        "ingestion-batch",
        "push",
        "--wiki",
        wiki,
        "--batch",
        batchPath,
      ]);
      expect(pushRun.kind).toBe("envelope");
      if (pushRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(pushRun.exitCode, pushRun.envelope.message).toBe(0);
      const pushData = readObject(
        pushRun.envelope.result.data,
        "pushData",
        (record) => record,
      );
      expect(readNumber(pushData["added"], "pushData.added")).toBe(1);

      const summaryRun = await cli.inProcess([
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(summaryRun.kind).toBe("envelope");
      if (summaryRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(summaryRun.exitCode, summaryRun.envelope.message).toBe(0);
      const summaryData = readObject(
        summaryRun.envelope.result.data,
        "summaryData",
        (record) => record,
      );
      const summaryCounts = readObject(
        summaryData["counts"],
        "summaryData.counts",
        (record) => record,
      );
      expect(readNumber(summaryCounts["items"], "summaryCounts.items")).toBe(1);

      const logDraftPath = writeWeeklyLogDraft([
        cleanDraftRow({ id: "L2", what: "New row." }),
      ]);
      const draftPath = join(wiki, "draft.md");
      writeFileSync(draftPath, "## Relationship\n", "utf8");

      const commands: readonly (readonly string[])[] = [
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
      ];

      for (const argv of commands) {
        const run = await cli.inProcess([...argv]);
        expect(run.kind).toBe("envelope");
        if (run.kind !== "envelope") throw new Error("Expected envelope");
        expect(run.exitCode, run.envelope.message).toBe(3);
        expect(run.envelope.message).toContain("privacy-refused");
        assertNoSentinels(JSON.stringify(run.envelope));
      }
    },
    realProcessTimeout,
  );
});
