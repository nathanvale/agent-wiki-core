import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { composedArchetypeFor } from "../src/relationship/archetypes/composed/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { resolveArchetypeSeed } from "./support/archetype-seed.ts";
import { ingestionWiki, newStateHome } from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const fixedClock = "2026-05-15T12:00:00Z";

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

function baseTableJson(): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      neighbour: {
        version: 1,
        about: "A neighbour on the street.",
        privacyLevel: "normal",
        sections: [],
        kinds: [],
        questions: ["Did anything change on the street?"],
      },
      "care-layer": {
        version: 2,
        about: "Care coordination layer.",
        privacyLevel: "high",
        sections: [],
        kinds: [],
        questions: ["What support is needed next?"],
      },
      "inherit-only": {
        version: 1,
        about: "Inherits level from another archetype.",
        privacyLevel: "inherit",
        sections: [],
        kinds: [],
        questions: ["What rhythm held?"],
      },
      "old-role": {
        version: 1,
        about: "Retired archetype kept for log history.",
        privacyLevel: "normal",
        sections: [],
        kinds: [],
        questions: [],
        retired: true,
      },
    },
    relationshipDefaults: {
      friend: ["neighbour"],
    },
  });
}

function replaceNoteHeader(
  wiki: string,
  replacer: (noteText: string) => string,
): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  writeFileSync(notePath, replacer(noteText), "utf8");
}

function setArchetypesHeader(wiki: string, names: readonly string[]): void {
  const block = names.map((name) => `  - ${name}`).join("\n");
  replaceNoteHeader(wiki, (text) =>
    text.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\narchetypes:\n${block}\n`,
    ),
  );
}

function setRelationshipTypesHeader(
  wiki: string,
  types: readonly string[],
): void {
  const block = types.map((item) => `  - ${item}`).join("\n");
  replaceNoteHeader(wiki, (text) =>
    text.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\nrelationship_types:\n${block}\n`,
    ),
  );
}

describe("spec L ticket 2: note-level archetype findings and relationshipDefaults precedence", () => {
  test("family check reports archetype-unknown alone and chapter plan refuses with exit 3", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), baseTableJson(), "utf8");
    setArchetypesHeader(wiki, ["missing-role"]);
    const cli = createPlanRunner(stateHome);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
    const archetypeFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    ).filter((finding) => finding.check === "archetype");
    expect(archetypeFindings.map((finding) => finding.kind)).toEqual([
      "archetype-unknown",
    ]);
    expect(archetypeFindings[0]?.detail).toContain("missing-role");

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
    expect(planRun.exitCode, planRun.envelope.message).toBe(3);
    expect(planRun.envelope.message).toContain("missing-role");
  });

  test("family check reports archetype-retired alone and chapter plan refuses with exit 3", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), baseTableJson(), "utf8");
    setArchetypesHeader(wiki, ["old-role"]);
    const cli = createPlanRunner(stateHome);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
    const archetypeFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    ).filter((finding) => finding.check === "archetype");
    expect(archetypeFindings.map((finding) => finding.kind)).toEqual([
      "archetype-retired",
    ]);
    expect(archetypeFindings[0]?.detail).toContain("old-role");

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
    expect(planRun.exitCode, planRun.envelope.message).toBe(3);
    expect(planRun.envelope.message).toContain("old-role");
  });

  test("family check reports no-own-level alone for inherit-only sets and chapter plan refuses with exit 3", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), baseTableJson(), "utf8");
    setArchetypesHeader(wiki, ["inherit-only"]);
    const cli = createPlanRunner(stateHome);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
    const archetypeFindings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    ).filter((finding) => finding.check === "archetype");
    expect(archetypeFindings.map((finding) => finding.kind)).toEqual([
      "no-own-level",
    ]);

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
    expect(planRun.exitCode, planRun.envelope.message).toBe(3);
    expect(planRun.envelope.message).toContain("inherit");
  });

  test("explicit archetypes header overrides relationshipDefaults while omitting archetypes falls back to defaults", async () => {
    const fallbackWiki = await writeRecordedBlocks([]);
    writeFileSync(
      join(fallbackWiki.wiki, "archetypes.json"),
      baseTableJson(),
      "utf8",
    );
    setRelationshipTypesHeader(fallbackWiki.wiki, ["friend"]);
    const fallbackCli = createPlanRunner(fallbackWiki.stateHome);
    const fallbackPlan = await fallbackCli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      fallbackWiki.wiki,
      "--record",
      "person_ada",
    ]);
    expect(fallbackPlan.kind).toBe("envelope");
    if (fallbackPlan.kind !== "envelope") throw new Error("Expected envelope");
    expect(fallbackPlan.exitCode, fallbackPlan.envelope.message).toBe(0);
    const fallbackData = readObject(
      fallbackPlan.envelope.result.data,
      "fallbackData",
      (fields) => fields,
    );
    expect(readString(fallbackData["noteLevel"], "noteLevel")).toBe("normal");
    expect(
      readString(fallbackData["provenanceStem"], "provenanceStem"),
    ).toContain("archetype versions neighbour@1");

    const overrideWiki = await writeRecordedBlocks([]);
    writeFileSync(
      join(overrideWiki.wiki, "archetypes.json"),
      baseTableJson(),
      "utf8",
    );
    setRelationshipTypesHeader(overrideWiki.wiki, ["friend"]);
    setArchetypesHeader(overrideWiki.wiki, ["care-layer"]);
    const overrideCli = createPlanRunner(overrideWiki.stateHome);
    const overridePlan = await overrideCli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      overrideWiki.wiki,
      "--record",
      "person_ada",
    ]);
    expect(overridePlan.kind).toBe("envelope");
    if (overridePlan.kind !== "envelope") throw new Error("Expected envelope");
    expect(overridePlan.exitCode, overridePlan.envelope.message).toBe(0);
    const overrideData = readObject(
      overridePlan.envelope.result.data,
      "overrideData",
      (fields) => fields,
    );
    expect(readString(overrideData["noteLevel"], "noteLevel")).toBe("high");
    const overrideStem = readString(
      overrideData["provenanceStem"],
      "provenanceStem",
    );
    expect(overrideStem).toContain("archetype versions care-layer@2");
    expect(overrideStem).not.toContain("neighbour@1");
  });

  test("remote note surface reports archetype-unknown, archetype-retired, and no-own-level", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({});
    rmSync(join(wiki, "wiki"), { recursive: true, force: true });
    writeFileSync(
      join(wiki, "family-table.json"),
      JSON.stringify(relationshipPersonTable),
      "utf8",
    );
    writeFileSync(join(wiki, "archetypes.json"), baseTableJson(), "utf8");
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
          recordId: "person_unknown",
          family: "person",
          location: { label: "Remote / Unknown", href: null },
          title: "Unknown",
          headerFields: {
            record_id: "person_unknown",
            family: "person",
            title: "Unknown",
            archetypes: ["missing-role"],
          },
          sections: { "Fixture blocks": [] },
        },
        {
          recordId: "person_retired",
          family: "person",
          location: { label: "Remote / Retired", href: null },
          title: "Retired",
          headerFields: {
            record_id: "person_retired",
            family: "person",
            title: "Retired",
            archetypes: ["old-role"],
          },
          sections: { "Fixture blocks": [] },
        },
        {
          recordId: "person_inherit",
          family: "person",
          location: { label: "Remote / Inherit", href: null },
          title: "Inherit",
          headerFields: {
            record_id: "person_inherit",
            family: "person",
            title: "Inherit",
            archetypes: ["inherit-only"],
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

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
    const findings = readFamilyCheckFindings(
      checkRun.envelope.result.data,
    ).filter((finding) => finding.check === "archetype");
    expect(
      findings.map((finding) => `${finding.path}:${finding.kind}`),
    ).toEqual([
      "Remote / Unknown:archetype-unknown",
      "Remote / Retired:archetype-retired",
      "Remote / Inherit:no-own-level",
    ]);
  });

  test("weekly-log plan refuses with exit 3 for archetype-unknown, archetype-retired, and no-own-level", async () => {
    const cases = [
      { name: "missing-role", expectedText: "missing-role" },
      { name: "old-role", expectedText: "old-role" },
      { name: "inherit-only", expectedText: "inherit" },
    ] as const;

    for (const item of cases) {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      writeFileSync(join(wiki, "archetypes.json"), baseTableJson(), "utf8");
      setArchetypesHeader(wiki, [item.name]);
      const cli = createPlanRunner(stateHome);
      const run = await cli.inProcess([
        "weekly-log",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ]);
      expect(run.kind, item.name).toBe("envelope");
      if (run.kind !== "envelope") throw new Error("Expected envelope");
      expect(run.exitCode, `${item.name}: ${run.envelope.message}`).toBe(3);
      expect(run.envelope.message, item.name).toContain(item.expectedText);
    }
  });

  test("malformed archetypes list members are rejected by composedArchetypeFor, family check, and chapter plan", async () => {
    const parsed = parseArchetypeTable({ rawText: baseTableJson() });
    if (parsed.kind !== "valid") throw new Error("Expected valid table");
    const tableOutcome = familyTableFrom(relationshipPersonTable);
    if (!tableOutcome.ok || tableOutcome.table.families[0] === undefined) {
      throw new Error("Expected valid person family");
    }
    const personFamily = tableOutcome.table.families[0];

    const numericOutcome = composedArchetypeFor({
      headerFields: { archetypes: ["care-layer", 42] },
      family: personFamily,
      table: parsed.table,
      path: "wiki/people/ada-mercer.md",
    });
    expect(numericOutcome.kind).toBe("refused");
    if (numericOutcome.kind !== "refused") throw new Error("Expected refused");
    expect(numericOutcome.findings[0].kind).toBe("header-field-invalid");
    expect(numericOutcome.findings[0].detail).toContain("42");
    expect(numericOutcome.findings[0].detail).toContain("Repair:");

    const blankOutcome = composedArchetypeFor({
      headerFields: { archetypes: ["care-layer", "   "] },
      family: personFamily,
      table: parsed.table,
      path: "wiki/people/ada-mercer.md",
    });
    expect(blankOutcome.kind).toBe("refused");
    if (blankOutcome.kind !== "refused") throw new Error("Expected refused");
    expect(blankOutcome.findings[0].kind).toBe("header-field-invalid");
    expect(blankOutcome.findings[0].detail).toContain("Repair:");

    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(join(wiki, "archetypes.json"), baseTableJson(), "utf8");
    replaceNoteHeader(wiki, (text) =>
      text.replace(
        'record_id: "person_ada"\n',
        'record_id: "person_ada"\narchetypes:\n  - care-layer\n  - 42\n',
      ),
    );
    const cli = createPlanRunner(stateHome);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
    const allFindings = readFamilyCheckFindings(checkRun.envelope.result.data);
    expect(
      allFindings.filter((finding) => finding.check === "archetype"),
    ).toEqual([]);
    const headerFindings = allFindings.filter(
      (finding) => finding.kind === "header-field-invalid",
    );
    expect(headerFindings.map((finding) => finding.check)).toEqual([
      "base-fields",
    ]);
    expect(headerFindings[0]?.detail).toContain('"archetypes"');
    expect(headerFindings[0]?.detail).toContain("valueType");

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
    expect(planRun.exitCode, planRun.envelope.message).toBe(3);
    expect(planRun.envelope.message).toContain("42");
    expect(planRun.envelope.message).toContain("Repair:");
  });

  test("resolveArchetypeSeed uses default when absent, accepts valid override, and fails closed on invalid values", () => {
    const previous = process.env["ARCHETYPE_PROPERTY_SEED"];
    try {
      delete process.env["ARCHETYPE_PROPERTY_SEED"];
      expect(resolveArchetypeSeed()).toBe(20261209);

      process.env["ARCHETYPE_PROPERTY_SEED"] = "12345";
      expect(resolveArchetypeSeed()).toBe(12345);

      for (const bad of ["", "   ", "invalid", "-1", "3.14", "4294967296"]) {
        process.env["ARCHETYPE_PROPERTY_SEED"] = bad;
        expect(() => resolveArchetypeSeed(), bad).toThrow(/Repair:/);
      }
    } finally {
      if (previous === undefined) {
        delete process.env["ARCHETYPE_PROPERTY_SEED"];
      } else {
        process.env["ARCHETYPE_PROPERTY_SEED"] = previous;
      }
    }
  });
});
