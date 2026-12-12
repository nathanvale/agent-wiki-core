import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { weeklyLogHeader } from "../src/relationship/weekly-log/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import { readFamilyCheckRun, runConsumerCli } from "./support/family-wiki.ts";
import { readObject } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { testFolder } from "./support/test-folder.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const realProcessTimeout = testTimeoutForCommands(5);

function createRunner(stateHome: string) {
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

function writeDraftFile(content: string, name: string): string {
  const dir = testFolder("wcore-356-draft-");
  const path = join(dir, name);
  writeFileSync(path, content, "utf8");
  return path;
}

function writeLogFile(wiki: string, rows: readonly string[]): void {
  const dir = join(wiki, "weekly-log");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "2026.tsv"),
    `${[weeklyLogHeader, ...rows].join("\n")}\n`,
    "utf8",
  );
}

function archetypeTableText(options?: {
  readonly retireNeighbour?: true;
  readonly omitNeighbour?: true;
}): string {
  const archetypes: Record<string, unknown> = {
    mentor: {
      version: 1,
      about: "Fictional mentor archetype for high-privacy guidance.",
      privacyLevel: "high",
      sections: [],
      kinds: [
        { name: "guidance", means: "Advice or coaching shared in a session." },
      ],
      questions: ["What guidance landed?"],
    },
  };
  if (options?.omitNeighbour !== true) {
    archetypes["neighbour"] = {
      version: 1,
      about: "Fictional neighbour archetype.",
      privacyLevel: "normal",
      sections: [],
      kinds: [{ name: "favour", means: "A small favour given or received." }],
      questions: ["What small favour passed between you?"],
      ...(options?.retireNeighbour === true ? { retired: true } : {}),
    };
  }
  return JSON.stringify({
    formatVersion: 1,
    archetypes,
    relationshipDefaults: {
      mentor: ["mentor"],
    },
  });
}

function setAdaHeader(
  wiki: string,
  options: {
    readonly archetypes?: readonly string[];
    readonly relationshipTypes?: readonly string[];
  },
): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const existing = readFileSync(notePath, "utf8");
  const cleaned = existing
    .replace(/^archetypes:\n(?: {2}- .+\n)*/m, "")
    .replace(/^relationship_types:\n(?: {2}- .+\n)*/m, "");
  const additions: string[] = [];
  if (options.archetypes !== undefined && options.archetypes.length > 0) {
    additions.push(
      `archetypes:\n${options.archetypes.map((name) => `  - ${name}`).join("\n")}\n`,
    );
  }
  if (
    options.relationshipTypes !== undefined &&
    options.relationshipTypes.length > 0
  ) {
    additions.push(
      `relationship_types:\n${options.relationshipTypes.map((name) => `  - ${name}`).join("\n")}\n`,
    );
  }
  writeFileSync(
    notePath,
    cleaned.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\n${additions.join("")}`,
    ),
    "utf8",
  );
}

async function seedArchetypeWiki(options?: {
  readonly archetypes?: readonly string[];
  readonly relationshipTypes?: readonly string[];
}) {
  const seeded = await writeRecordedBlocks([]);
  writeFileSync(
    join(seeded.wiki, "archetypes.json"),
    archetypeTableText(),
    "utf8",
  );
  if (options !== undefined) {
    setAdaHeader(seeded.wiki, options);
  }
  const cli = createRunner(seeded.stateHome);
  await pushBatchInProcess(cli, seeded.wiki, {
    version: 1,
    source: "chat",
    window: {
      from: "2026-05-01T00:00:00Z",
      through: "2026-05-15T12:00:00Z",
    },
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

async function familyCheckFindingsFor(
  cli: ReturnType<typeof createRunner>,
  wiki: string,
): Promise<readonly unknown[]> {
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") throw new Error("Expected envelope.");
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  const data = readObject(outcome.envelope.result.data, "data", (r) => r);
  const findings: readonly unknown[] = Array.isArray(data["findings"])
    ? data["findings"]
    : [];
  return findings;
}

async function draftAuditFindingsFor(
  cli: ReturnType<typeof createRunner>,
  wiki: string,
  rowText: string,
  name: string,
) {
  const outcome = await cli.inProcess([
    "weekly-log",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
    "--draft",
    writeDraftFile(`${rowText}\n`, name),
  ]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") throw new Error("Expected envelope.");
  expect(outcome.exitCode, outcome.envelope.message).toBe(0);
  const data = readObject(outcome.envelope.result.data, "data", (r) => r);
  const draft = readObject(data["draft"], "draft", (r) => r);
  return {
    status: draft["status"],
    findings: Array.isArray(draft["findings"]) ? draft["findings"] : [],
  };
}

describe("spec L ticket 3: weekly-log archetype kind registry, draft audit, and history preservation", () => {
  test("draft audit single-guard row-archetype-wrong for hyphen+archetype kind, archetype outside set, and undefined kind", async () => {
    const { wiki, cli } = await seedArchetypeWiki({
      archetypes: ["neighbour"],
    });
    const cases = [
      {
        name: "hyphen-archetype-kind.tsv",
        row: "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a ladder.\t-\tchat:held-1\t-\t-\tnormal\t-",
      },
      {
        name: "outside-set.tsv",
        row: "L1\t2026-05-10\t2026-W19\tperson_ada\tguidance\tShared career advice.\t-\tchat:held-1\t-\tmentor\tnormal\t-",
      },
      {
        name: "undefined-archetype-kind.tsv",
        row: "L1\t2026-05-10\t2026-W19\tperson_ada\tguidance\tShared career advice.\t-\tchat:held-1\t-\tneighbour\tnormal\t-",
      },
      {
        name: "core-kind-on-named-archetype.tsv",
        row: "L1\t2026-05-10\t2026-W19\tperson_ada\tplan\tAgreed to meet Saturday.\t-\tchat:held-1\t-\tneighbour\tnormal\t-",
      },
    ] as const;
    for (const testCase of cases) {
      const result = await draftAuditFindingsFor(
        cli,
        wiki,
        testCase.row,
        testCase.name,
      );
      expect(result.status, testCase.name).toBe("findings");
      expect(result.findings, testCase.name).toEqual([
        expect.objectContaining({
          check: "draft-audit",
          kind: "row-archetype-wrong",
          line: 1,
        }),
      ]);
    }
  });

  test("draft audit single-guard row-level-wrong fires in both directions (normal on high and high on normal)", async () => {
    const highSeeded = await seedArchetypeWiki({
      relationshipTypes: ["mentor"],
    });
    const normalOnHigh = await draftAuditFindingsFor(
      highSeeded.cli,
      highSeeded.wiki,
      "L1\t2026-05-10\t2026-W19\tperson_ada\tguidance\tShared career advice.\t-\tchat:held-1\t-\tmentor\tnormal\t-",
      "normal-on-high.tsv",
    );
    expect(normalOnHigh.status).toBe("findings");
    expect(normalOnHigh.findings).toEqual([
      expect.objectContaining({
        check: "draft-audit",
        kind: "row-level-wrong",
        line: 1,
      }),
    ]);

    const normalSeeded = await seedArchetypeWiki({
      archetypes: ["neighbour"],
    });
    const highOnNormal = await draftAuditFindingsFor(
      normalSeeded.cli,
      normalSeeded.wiki,
      "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a ladder.\t-\tchat:held-1\t-\tneighbour\thigh\t-",
      "high-on-normal.tsv",
    );
    expect(highOnNormal.status).toBe("findings");
    expect(highOnNormal.findings).toEqual([
      expect.objectContaining({
        check: "draft-audit",
        kind: "row-level-wrong",
        line: 1,
      }),
    ]);
  });

  test("draft audit positive controls and label-word check on archetype-kind rows", async () => {
    const { wiki, cli } = await seedArchetypeWiki({
      archetypes: ["neighbour", "mentor"],
    });
    const coreRow = await draftAuditFindingsFor(
      cli,
      wiki,
      "L1\t2026-05-10\t2026-W19\tperson_ada\tplan\tAgreed to walk next week.\t2026-05-20\tchat:held-1\t-\t-\thigh\t-",
      "valid-core.tsv",
    );
    expect(coreRow.status).toBe("awaiting-approval");
    expect(coreRow.findings).toEqual([]);

    const archetypeRow = await draftAuditFindingsFor(
      cli,
      wiki,
      "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a garden ladder.\t-\tchat:held-1\t-\tneighbour\thigh\t-",
      "valid-archetype.tsv",
    );
    expect(archetypeRow.status).toBe("awaiting-approval");
    expect(archetypeRow.findings).toEqual([]);

    const labelWordRow = await draftAuditFindingsFor(
      cli,
      wiki,
      "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tSeemed flaky when returning the ladder.\t-\tchat:held-1\t-\tneighbour\thigh\t-",
      "archetype-label-word.tsv",
    );
    expect(labelWordRow.status).toBe("findings");
    expect(labelWordRow.findings).toEqual([
      expect.objectContaining({
        check: "weekly-log",
        kind: "log-label-word",
        line: 1,
      }),
    ]);
  });

  test("family check preserves historical rows after dropping or retiring archetype, and flags deleted archetype", async () => {
    const { wiki, cli } = await seedArchetypeWiki({
      archetypes: ["neighbour"],
    });
    writeLogFile(wiki, [
      "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a garden ladder.\t-\tchat:held-1\t-\tneighbour\thigh\t-",
    ]);

    setAdaHeader(wiki, {});
    expect(await familyCheckFindingsFor(cli, wiki)).toEqual([]);

    writeFileSync(
      join(wiki, "archetypes.json"),
      archetypeTableText({ retireNeighbour: true }),
      "utf8",
    );
    expect(await familyCheckFindingsFor(cli, wiki)).toEqual([]);

    writeFileSync(
      join(wiki, "archetypes.json"),
      archetypeTableText({ omitNeighbour: true }),
      "utf8",
    );
    expect(await familyCheckFindingsFor(cli, wiki)).toEqual([
      expect.objectContaining({
        check: "weekly-log",
        kind: "log-row-archetype",
        path: "weekly-log/2026.tsv",
      }),
    ]);
  });

  test("family check with invalid archetypes.json reports archetype error without false weekly-log findings on sealed archetype history", async () => {
    const { wiki, cli } = await seedArchetypeWiki({
      archetypes: ["neighbour"],
    });
    const draftPath = writeDraftFile(
      "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a garden ladder.\t-\tchat:held-1\t-\tneighbour\tnormal\t-\n",
      "sealed-archetype.tsv",
    );
    const applied = await cli.inProcess([
      "weekly-log",
      "apply",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--draft",
      draftPath,
    ]);
    expect(applied).toMatchObject({ kind: "envelope", exitCode: 0 });

    writeFileSync(join(wiki, "archetypes.json"), "{ invalid json", "utf8");
    const findings = await familyCheckFindingsFor(cli, wiki);
    expect(findings).toEqual([
      expect.objectContaining({
        check: "archetype",
        path: "archetypes.json",
        kind: "shape",
      }),
      expect.objectContaining({
        check: "archetype",
        path: "wiki/people/ada-mercer.md",
        kind: "archetype-table-invalid",
      }),
    ]);
  });

  test(
    "real CLI child process verifies weekly-log plan --draft and family check with archetype kinds",
    async () => {
      const { wiki, stateHome } = await seedArchetypeWiki({
        archetypes: ["neighbour"],
      });
      const cliEnv = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: fixedClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      };
      const runCliDraft = (row: string, name: string) => {
        const draftPath = writeDraftFile(`${row}\n`, name);
        const run = runConsumerCli(
          [
            "weekly-log",
            "plan",
            "--wiki",
            wiki,
            "--record",
            "person_ada",
            "--draft",
            draftPath,
          ],
          realProcessTimeout,
          cliEnv,
        );
        expect(run.exitCode, run.envelope.message).toBe(0);
        const data = readObject(run.envelope.result.data, "data", (r) => r);
        return readObject(data["draft"], "draft", (r) => r);
      };
      const validDraftData = runCliDraft(
        "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a garden ladder.\t-\tchat:held-1\t-\tneighbour\tnormal\t-",
        "cli-valid.tsv",
      );
      expect(validDraftData["status"]).toBe("awaiting-approval");
      const badDraftData = runCliDraft(
        "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a ladder.\t-\tchat:held-1\t-\t-\tnormal\t-",
        "cli-bad.tsv",
      );
      expect(badDraftData["findings"]).toEqual([
        expect.objectContaining({
          check: "draft-audit",
          kind: "row-archetype-wrong",
        }),
      ]);

      writeLogFile(wiki, [
        "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a garden ladder.\t-\tchat:held-1\t-\tneighbour\tnormal\t-",
      ]);
      setAdaHeader(wiki, {});
      const checkClean = runConsumerCli(
        ["family", "check", "--wiki", wiki],
        realProcessTimeout,
        cliEnv,
      );
      expect(checkClean.exitCode, checkClean.envelope.message).toBe(0);
      expect(readFamilyCheckRun(checkClean).findings).toEqual([]);

      writeFileSync(
        join(wiki, "archetypes.json"),
        archetypeTableText({ omitNeighbour: true }),
        "utf8",
      );
      const checkDeleted = runConsumerCli(
        ["family", "check", "--wiki", wiki],
        realProcessTimeout,
        cliEnv,
      );
      expect(checkDeleted.exitCode, checkDeleted.envelope.message).toBe(0);
      expect(readFamilyCheckRun(checkDeleted).findings).toEqual([
        expect.objectContaining({
          check: "weekly-log",
          kind: "log-row-archetype",
        }),
      ]);
    },
    realProcessTimeout,
  );

  test("family check reports log-row-kind for hyphen with archetype-only kind and named archetype with undefined kind", async () => {
    const { wiki, cli } = await seedArchetypeWiki({
      archetypes: ["neighbour"],
    });
    writeLogFile(wiki, [
      "L1\t2026-05-10\t2026-W19\tperson_ada\tfavour\tLent a ladder.\t-\tchat:held-1\t-\t-\tnormal\t-",
      "L2\t2026-05-10\t2026-W19\tperson_ada\tguidance\tShared advice.\t-\tchat:held-1\t-\tneighbour\tnormal\t-",
    ]);
    const findings = await familyCheckFindingsFor(cli, wiki);
    expect(findings).toEqual([
      expect.objectContaining({
        check: "weekly-log",
        kind: "log-row-kind",
        path: "weekly-log/2026.tsv",
      }),
      expect.objectContaining({
        check: "weekly-log",
        kind: "log-row-kind",
        path: "weekly-log/2026.tsv",
      }),
    ]);
  });
});
