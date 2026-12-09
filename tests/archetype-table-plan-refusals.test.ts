import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { archetypeFieldsFor } from "../src/relationship/archetypes/composed/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  readFamilyCheckRun,
  runConsumerCli,
  runCoreCli,
} from "./support/family-wiki.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const realProcessTimeout = testTimeoutForCommands(5);

function createPlanRunner(stateHome: string) {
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

function strictestTableJson(): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      "private-layer": {
        version: 1,
        about: "Sensitive layer kept in locked storage.",
        privacyLevel: "strictest",
        sections: [],
        kinds: [],
        questions: [],
      },
    },
  });
}

function addArchetypeHeader(wiki: string, name: string): void {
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

describe("spec L ticket 1: plan refusals and family check for invalid and strictest tables", () => {
  test(
    "chapter plan and weekly-log plan refuse with exit 3 naming archetypes.json when table is invalid (in-process and CLI)",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      writeFileSync(join(wiki, "archetypes.json"), "{ invalid json", "utf8");
      const cli = createPlanRunner(stateHome);

      const chapterRun = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ]);
      expect(chapterRun.kind).toBe("envelope");
      if (chapterRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(chapterRun.exitCode).toBe(3);
      expect(chapterRun.envelope.message).toContain("archetypes.json");

      const logRun = await cli.inProcess([
        "weekly-log",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ]);
      expect(logRun.kind).toBe("envelope");
      if (logRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(logRun.exitCode).toBe(3);
      expect(logRun.envelope.message).toContain("archetypes.json");

      const cliEnv = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: fixedClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      };
      const chapterReal = runConsumerCli(
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        realProcessTimeout,
        cliEnv,
      );
      expect(chapterReal.exitCode).toBe(3);
      expect(chapterReal.envelope.message).toContain("archetypes.json");

      const logReal = runConsumerCli(
        ["weekly-log", "plan", "--wiki", wiki, "--record", "person_ada"],
        realProcessTimeout,
        cliEnv,
      );
      expect(logReal.exitCode).toBe(3);
      expect(logReal.envelope.message).toContain("archetypes.json");
    },
    realProcessTimeout,
  );

  test(
    "chapter plan and weekly-log plan refuse with exit 3 when note privacy join is strictest (in-process and CLI)",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      addArchetypeHeader(wiki, "private-layer");
      writeFileSync(
        join(wiki, "archetypes.json"),
        strictestTableJson(),
        "utf8",
      );
      const cli = createPlanRunner(stateHome);

      const chapterRun = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ]);
      expect(chapterRun.kind).toBe("envelope");
      if (chapterRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(chapterRun.exitCode).toBe(3);
      expect(chapterRun.envelope.message).toContain("strictest");

      const logRun = await cli.inProcess([
        "weekly-log",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ]);
      expect(logRun.kind).toBe("envelope");
      if (logRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(logRun.exitCode).toBe(3);
      expect(logRun.envelope.message).toContain("strictest");

      const cliEnv = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: fixedClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      };
      const chapterReal = runConsumerCli(
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        realProcessTimeout,
        cliEnv,
      );
      expect(chapterReal.exitCode).toBe(3);
      expect(chapterReal.envelope.message).toContain("strictest");

      const logReal = runConsumerCli(
        ["weekly-log", "plan", "--wiki", wiki, "--record", "person_ada"],
        realProcessTimeout,
        cliEnv,
      );
      expect(logReal.exitCode).toBe(3);
      expect(logReal.envelope.message).toContain("strictest");
    },
    realProcessTimeout,
  );

  test(
    "family check exits 0 with table findings plus per-note finding when archetypes.json is invalid (in-process and CLI)",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      addArchetypeHeader(wiki, "private-layer");
      writeFileSync(join(wiki, "archetypes.json"), "{ invalid json", "utf8");
      const cli = createPlanRunner(stateHome);

      const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
      expect(checkRun.kind).toBe("envelope");
      if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(checkRun.exitCode).toBe(0);
      const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
      const archetypeFindings = findings.filter(
        (finding) => finding.check === "archetype",
      );
      expect(
        archetypeFindings.some(
          (finding) =>
            finding.path === "archetypes.json" && finding.kind === "shape",
        ),
      ).toBe(true);
      expect(
        archetypeFindings.some(
          (finding) =>
            finding.path === "wiki/people/ada-mercer.md" &&
            finding.kind === "archetype-table-invalid",
        ),
      ).toBe(true);

      const cliCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", wiki], realProcessTimeout),
      );
      expect(cliCheck.exitCode).toBe(0);
      expect(
        cliCheck.findings.some(
          (finding) =>
            finding.check === "archetype" &&
            finding.path === "archetypes.json" &&
            finding.kind === "shape",
        ),
      ).toBe(true);
      expect(
        cliCheck.findings.some(
          (finding) =>
            finding.check === "archetype" &&
            finding.path === "wiki/people/ada-mercer.md" &&
            finding.kind === "archetype-table-invalid",
        ),
      ).toBe(true);
    },
    realProcessTimeout,
  );

  test(
    "family check emits level-above-wiki when a note composes privacyLevel strictest (in-process and CLI)",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      addArchetypeHeader(wiki, "private-layer");
      writeFileSync(
        join(wiki, "archetypes.json"),
        strictestTableJson(),
        "utf8",
      );
      const cli = createPlanRunner(stateHome);

      const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
      expect(checkRun.kind).toBe("envelope");
      if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(checkRun.exitCode).toBe(0);
      const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
      expect(
        findings.some(
          (finding) =>
            finding.check === "archetype" &&
            finding.path === "wiki/people/ada-mercer.md" &&
            finding.kind === "level-above-wiki",
        ),
      ).toBe(true);

      const cliCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", wiki], realProcessTimeout),
      );
      expect(cliCheck.exitCode).toBe(0);
      expect(
        cliCheck.findings.some(
          (finding) =>
            finding.check === "archetype" &&
            finding.path === "wiki/people/ada-mercer.md" &&
            finding.kind === "level-above-wiki",
        ),
      ).toBe(true);
    },
    realProcessTimeout,
  );

  test("family check on a remote note surface reports archetype-table-invalid and level-above-wiki", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({});
    rmSync(join(wiki, "wiki"), { recursive: true, force: true });
    writeFileSync(
      join(wiki, "family-table.json"),
      JSON.stringify(relationshipPersonTable),
      "utf8",
    );
    const surface = memoryNoteSurface({
      wikiRoot: wiki,
      adapterKeys: true,
      profile: {
        surface: "remote-memory",
        notes: "remote",
        publication: "recoverable-steps",
        folding: "available",
        history: "store-only",
      },
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          location: { label: "Remote / Ada Example", href: null },
          title: "Ada Example",
          headerFields: {
            record_id: "person_ada_example",
            family: "person",
            title: "Ada Example",
            archetypes: ["private-layer"],
          },
          sections: { "Fixture blocks": [] },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    writeFileSync(join(wiki, "archetypes.json"), "{ invalid json", "utf8");
    const invalidRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(invalidRun.kind).toBe("envelope");
    if (invalidRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(invalidRun.exitCode).toBe(0);
    expect(invalidRun.envelope.message).toContain('surface "remote-memory"');
    const invalidFindings = readFamilyCheckFindings(
      invalidRun.envelope.result.data,
    );
    expect(
      invalidFindings.some(
        (finding) =>
          finding.check === "archetype" &&
          finding.path === "archetypes.json" &&
          finding.kind === "shape",
      ),
    ).toBe(true);
    expect(
      invalidFindings.some(
        (finding) =>
          finding.check === "archetype" &&
          finding.path === "Remote / Ada Example" &&
          finding.kind === "archetype-table-invalid",
      ),
    ).toBe(true);

    writeFileSync(join(wiki, "archetypes.json"), strictestTableJson(), "utf8");
    const strictestRun = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(strictestRun.kind).toBe("envelope");
    if (strictestRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(strictestRun.exitCode).toBe(0);
    const strictestFindings = readFamilyCheckFindings(
      strictestRun.envelope.result.data,
    );
    expect(
      strictestFindings.some(
        (finding) =>
          finding.check === "archetype" &&
          finding.path === "Remote / Ada Example" &&
          finding.kind === "level-above-wiki",
      ),
    ).toBe(true);
  });

  test("conflicting archetype field definitions are refused instead of resolved by first-wins", async () => {
    const alphaField = {
      name: "shared_field",
      means: "Alpha meaning.",
      valueType: "text",
      required: false,
      writer: "owner",
    } as const;
    const betaField = {
      name: "shared_field",
      means: "Beta meaning.",
      valueType: "list",
      required: false,
      writer: "owner",
    } as const;
    const composed = archetypeFieldsFor(
      { archetypes: ["alpha", "beta"] },
      {
        relationshipDefaults: new Map(),
        archetypes: new Map([
          ["alpha", { fields: [alphaField] }],
          ["beta", { fields: [betaField] }],
        ]),
      },
    );
    expect(composed).toEqual({ ok: false, conflictingNames: ["shared_field"] });

    const conflictingTable = JSON.stringify({
      formatVersion: 1,
      archetypes: {
        alpha: {
          version: 1,
          about: "Alpha archetype.",
          privacyLevel: "normal",
          sections: [],
          kinds: [],
          questions: [],
          fields: [alphaField],
        },
        beta: {
          version: 1,
          about: "Beta archetype.",
          privacyLevel: "normal",
          sections: [],
          kinds: [],
          questions: [],
          fields: [betaField],
        },
      },
    });
    const parsed = parseArchetypeTable({ rawText: conflictingTable });
    expect(parsed.kind).toBe("invalid");
    if (parsed.kind !== "invalid") throw new Error("Expected invalid table");
    expect(
      parsed.findings.some((finding) => finding.kind === "field-conflict"),
    ).toBe(true);

    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), conflictingTable, "utf8");
    const checkRun = await createPlanRunner(stateHome).inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(checkRun.exitCode).toBe(0);
    const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
    expect(
      findings.some(
        (finding) =>
          finding.check === "archetype" &&
          finding.path === "archetypes.json" &&
          finding.kind === "field-conflict",
      ),
    ).toBe(true);
  });
});
