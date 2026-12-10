import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { contractFor, runInProcess } from "agent-cli-kernel";
import { diagnosticsAddon } from "agent-cli-kernel/addons/diagnostics";
import { programsAddon } from "agent-cli-kernel/addons/programs";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  stateReportIdentity,
  wikiCoreCauses,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { weeklyLogPlanPlainLines } from "../src/relationship/weekly-log/plain/rules.ts";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import {
  ingestionWiki,
  newStateHome,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { root } from "./support/wiki.ts";

const fixedClock = "2026-05-15T12:00:00Z";

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function personNote(recordId: string, title: string, extraHeader = ""): string {
  return `${[
    "---",
    "family: person",
    `title: ${title}`,
    `summary: ${title} note.`,
    "created: 2026-01-01",
    `record_id: ${recordId}`,
    "tags: [wiki/record]",
    ...(extraHeader === "" ? [] : [extraHeader]),
    "---",
    "",
    "## Relationship",
    "",
  ].join("\n")}\n`;
}

function writeLogFile(wiki: string, rows: readonly string[]): string {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, "2026.tsv");
  writeFileSync(filePath, `${[weeklyLogHeader, ...rows].join("\n")}\n`, "utf8");
  return filePath;
}

function mountedCli(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
}

function chatItem(id: string, record: string, occurred: string) {
  return {
    id,
    kind: "interaction",
    record,
    locator: `chat:${id}`,
    occurred,
    channel: "direct",
  };
}

function reflectionItem(
  id: string,
  record: string,
  occurred: string,
  text: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    kind: "own-words",
    record,
    locator: `reflection:${id}`,
    occurred,
    text,
    ...extra,
  };
}

describe("spec T ticket 3: read-only isolation and Spec M privacy in --check-in", () => {
  test("preserves store and log bytes across two wikis and withholds higher-level log row sentinel", async () => {
    const stateHome = newStateHome();
    const wikiA = ingestionWiki({
      notes: { "wiki/people/Ada.md": personNote("person_ada", "Ada") },
    });
    const wikiB = ingestionWiki({
      notes: { "wiki/people/Ben.md": personNote("person_ben", "Ben") },
    });
    const cli = mountedCli(stateHome);
    const withheldSentinel = "WITHHELD_HIGH_ROW_SENTINEL_9482";

    await pushBatchInProcess(cli, wikiA, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-11T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ada"],
      items: [chatItem("ada-1", "person_ada", "2026-05-14T10:00:00Z")],
    });
    const logPath = writeLogFile(wikiA, [
      `L1\t2026-05-14\t2026-W20\tperson_ada\tcare\t${withheldSentinel}\t-\tchat:ada-1\t-\t-\thigh\t-`,
    ]);
    expect(readFileSync(logPath, "utf8")).toContain(withheldSentinel);

    const logHashBefore = sha256File(logPath);
    const outcomeA = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wikiA,
      "--check-in",
    ]);
    expect(outcomeA.kind).toBe("envelope");
    if (outcomeA.kind !== "envelope") return;
    expect(outcomeA.exitCode, outcomeA.envelope.message).toBe(0);
    expect(JSON.stringify(outcomeA.envelope)).not.toContain(withheldSentinel);
    expect(sha256File(logPath)).toBe(logHashBefore);

    const plainA = runFixtureProcess(
      stateHome,
      ["weekly-log", "plan", "--wiki", wikiA, "--check-in"],
      {
        extraEnv: {
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_CLOCK: fixedClock,
        },
      },
    );
    expect(plainA.exitCode, plainA.stderr).toBe(0);
    expect(plainA.stdout).not.toContain(withheldSentinel);

    const outcomeB = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wikiB,
      "--check-in",
    ]);
    expect(outcomeB.kind).toBe("envelope");
    if (outcomeB.kind !== "envelope") return;
    expect(
      readObject(outcomeB.envelope.result.data, "wikiB", (r) => r)["seen"],
    ).toEqual([]);
  });

  test("refuses whole --check-in run on strictest record above wiki highest level and omits holds strictest reflection text on normal record", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/Ada.md": personNote("person_ada", "Ada"),
        "wiki/people/Secret.md": personNote(
          "person_secret",
          "Secret",
          "archetypes: [private-role]",
        ),
      },
    });
    writeFileSync(
      join(wiki, "family-table.json"),
      JSON.stringify(relationshipPersonTable),
      "utf8",
    );
    writeFileSync(
      join(wiki, "archetypes.json"),
      JSON.stringify({
        formatVersion: 1,
        archetypes: {
          "private-role": {
            version: 1,
            about: "Strictly private relationship layer.",
            privacyLevel: "strictest",
            sections: [],
            kinds: [],
            questions: ["What stays private?"],
          },
        },
      }),
      "utf8",
    );
    const cli = mountedCli(stateHome);
    const secretSentinel = "STRICTEST_RECORD_CAPTURED_SENTINEL_7711";

    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-11T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_secret"],
      items: [chatItem("s-1", "person_secret", "2026-05-14T10:00:00Z")],
    });
    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-05-11T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_secret"],
      items: [
        reflectionItem(
          "s-ref",
          "person_secret",
          "2026-05-14T11:00:00Z",
          secretSentinel,
        ),
      ],
    });
    const refusedOutcome = await cli.inProcess([
      "weekly-log",
      "plan",
      "--wiki",
      wiki,
      "--check-in",
    ]);
    expect(refusedOutcome.kind).toBe("envelope");
    if (refusedOutcome.kind !== "envelope") return;
    expect(refusedOutcome.exitCode).toBe(3);
    expect(refusedOutcome.envelope.message).toContain("privacy-refused");
    expect(JSON.stringify(refusedOutcome.envelope)).not.toContain(
      secretSentinel,
    );

    const strictEnv = { XDG_STATE_HOME: newStateHome() };
    const strictWiki = ingestionWiki({});
    rmSync(join(strictWiki, "wiki"), { recursive: true, force: true });
    const strictState = stateAddon({
      root: wikiStateFolders("strict-cli", strictEnv).state,
      report: stateReportIdentity("strict-cli"),
    });
    const strictSentinel = "HOLDS_STRICTEST_REFLECTION_SENTINEL_5599";
    const surface = memoryNoteSurface({
      wikiRoot: strictWiki,
      profile: {
        surface: "strict-memory",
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
          location: { label: "Remote / Ada", href: null },
          title: "Ada",
          headerFields: {
            record_id: "person_ada",
            family: "person",
            title: "Ada",
          },
          sections: { Relationship: [] },
        },
      ],
    });
    const strictContract = contractFor({
      cli: "strict-cli",
      commands: wikiCoreFor("strict-cli", {
        repoRoot: root,
        environment: strictEnv,
        noteSurface: () => surface,
        ingestion: {
          sources: exampleDeclarationsOracle.sources,
          families: exampleDeclarationsOracle.families,
          ownWordsSource: "reflection",
          kinds: {
            ...exampleDeclarationsOracle.kinds,
            "strict-reflection": {
              text: { maxCharacters: 2000 },
              holds: "strictest" as const,
            },
          },
          state: strictState,
        },
        relationship: {
          ...defaultCombinedRelationshipSettings,
          highestLevel: "strictest" as const,
          clock: () => new Date(fixedClock),
        },
      }),
      causes: wikiCoreCauses,
      state: strictState.descriptor,
      installedAddons: ["programs", "diagnostics", "state"],
    });
    const runStrict = runInProcess(strictContract, {
      emergencyRecord: strictState.emergencyRecord,
      addons: {
        programs: programsAddon(),
        diagnostics: diagnosticsAddon({
          cli: "strict-cli",
          environment: strictEnv,
          argv: [],
        }),
      },
    });

    const pushJson = async (name: string, payload: unknown) => {
      const path = join(strictWiki, name);
      writeFileSync(path, JSON.stringify(payload), "utf8");
      await runStrict([
        "ingestion-batch",
        "push",
        "--wiki",
        strictWiki,
        "--batch",
        path,
      ]);
    };
    await pushJson("c.json", {
      version: 1,
      source: "chat",
      window: {
        from: "2026-05-11T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ada"],
      items: [chatItem("c1", "person_ada", "2026-05-14T10:00:00Z")],
    });
    await pushJson("r.json", {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-05-11T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        reflectionItem(
          "sr1",
          "person_ada",
          "2026-05-14T11:00:00Z",
          strictSentinel,
          { kind: "strict-reflection" },
        ),
      ],
    });

    const strictCheckIn = await runStrict([
      "weekly-log",
      "plan",
      "--wiki",
      strictWiki,
      "--check-in",
    ]);
    expect(strictCheckIn.kind).toBe("envelope");
    if (strictCheckIn.kind !== "envelope") return;
    expect(strictCheckIn.exitCode, strictCheckIn.envelope.message).toBe(0);
    expect(JSON.stringify(strictCheckIn.envelope)).not.toContain(
      strictSentinel,
    );
    expect(
      weeklyLogPlanPlainLines(strictCheckIn.envelope).join("\n"),
    ).not.toContain(strictSentinel);
    expect(strictCheckIn.envelope.result.data).toEqual({
      week: "2026-W20",
      weekStart: "2026-05-11",
      weekEnd: "2026-05-17",
      seen: [
        {
          record: "person_ada",
          title: "Ada",
          contactCount: 1,
          rows: [],
          pendingSuggestions: [],
          dueNotes: [],
          asked: false,
          questions: [],
          captured: [
            {
              localDay: "2026-05-14",
              source: "reflection",
              kind: "strict-reflection",
              locator: "reflection:sr1",
              withheld: true,
            },
          ],
        },
      ],
      checkInDone: true,
    });
  });
});
