import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { selectRecordArchetypes } from "../src/relationship/archetypes/selection/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { notePrivacyLevelForWiki } from "../src/relationship/privacy/check.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  parseJsonRecord,
  readObject,
  readString,
  readStringArray,
} from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  root,
  spawnCliJson,
  spawnCoreCliJson,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const cliTimeout = testTimeoutForCommands(8);
const highPartnerTableText = JSON.stringify({
  formatVersion: 1,
  archetypes: {
    partner: {
      version: 1,
      about: "Shared home life.",
      privacyLevel: "high",
      chapterLength: "monthly",
      sections: [],
      kinds: [],
      questions: [],
    },
  },
  relationshipDefaults: {
    partner: ["partner"],
  },
});

function personFamily() {
  const outcome = familyTableFrom(relationshipPersonTable);
  if (!outcome.ok || outcome.table.families[0] === undefined) {
    throw new Error("Expected valid person family");
  }
  return outcome.table.families[0];
}

function highPartnerTable() {
  const parsed = parseArchetypeTable({ rawText: highPartnerTableText });
  if (parsed.kind !== "valid") {
    throw new Error("Expected valid archetype table");
  }
  return parsed.table;
}

function envelopeFrom(run: {
  readonly exitCode: number;
  readonly stdout: string;
}) {
  const envelope = parseJsonRecord(run.stdout, "cli envelope");
  const result = readObject(envelope["result"], "envelope.result", (f) => f);
  return {
    exitCode: run.exitCode,
    message: readString(envelope["message"], "envelope.message"),
    data: result["data"],
  };
}

async function seedAdaWithRelationshipTypes(headerBlock: string) {
  const seeded = await writeRecordedBlocks([]);
  writeFileSync(
    join(seeded.wiki, "archetypes.json"),
    highPartnerTableText,
    "utf8",
  );
  const notePath = join(seeded.wiki, "wiki/people/ada-mercer.md");
  const original = readFileSync(notePath, "utf8");
  writeFileSync(
    notePath,
    original.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\n${headerBlock}`,
    ),
    "utf8",
  );
  return seeded;
}

function runConsumerRoute(
  route: readonly [string, string],
  wiki: string,
  stateHome: string,
) {
  return envelopeFrom(
    spawnCliJson(
      consumerCliPath,
      [...route, "--wiki", wiki, "--record", "person_ada"],
      {
        timeoutMilliseconds: cliTimeout,
        extraEnv: {
          XDG_STATE_HOME: stateHome,
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_CLOCK: "2026-05-15T12:00:00Z",
          FIXTURE_WIKI_CHAPTER_LENGTH: "quarterly",
        },
      },
    ),
  );
}

describe("malformed relationship_types selection guard", () => {
  test("selectRecordArchetypes refuses scalar, non-array, and empty relationship_types values", () => {
    const family = personFamily();
    const table = highPartnerTable();

    const scalar = selectRecordArchetypes({
      headerFields: { relationship_types: "partner" },
      family,
      table,
      path: "wiki/people/ada-mercer.md",
    });
    expect(scalar.kind).toBe("malformed");
    if (scalar.kind !== "malformed") throw new Error("Expected malformed");
    expect(scalar.findings[0]).toMatchObject({
      path: "wiki/people/ada-mercer.md",
      check: "base-fields",
      kind: "header-field-invalid",
    });
    expect(scalar.findings[0].detail).toContain('"relationship_types"');
    expect(scalar.findings[0].detail).toContain("valueType");
    expect(scalar.findings[0].detail).toContain("Repair:");

    for (const invalidValue of [null, 42, { partner: true }, []]) {
      const outcome = selectRecordArchetypes({
        headerFields: { relationship_types: invalidValue },
        family,
        table,
        path: "wiki/people/ada-mercer.md",
      });
      expect(outcome.kind).toBe("malformed");
    }
  });

  test("selectRecordArchetypes refuses non-string, blank, multiline, and duplicate relationship_types members while accepting unmapped lists", () => {
    const family = personFamily();
    const table = highPartnerTable();

    const withNumber = selectRecordArchetypes({
      headerFields: { relationship_types: ["partner", 42] },
      family,
      table,
      path: "wiki/people/ada-mercer.md",
    });
    expect(withNumber.kind).toBe("malformed");
    if (withNumber.kind !== "malformed") throw new Error("Expected malformed");
    expect(withNumber.findings[0].check).toBe("base-fields");
    expect(withNumber.findings[0].kind).toBe("header-field-invalid");
    expect(withNumber.findings[0].detail).toContain("42");
    expect(withNumber.findings[0].detail).toContain("Repair:");

    const withBlank = selectRecordArchetypes({
      headerFields: { relationship_types: ["partner", "   "] },
      family,
      table,
    });
    expect(withBlank.kind).toBe("malformed");

    const withMultiline = selectRecordArchetypes({
      headerFields: { relationship_types: ["partner", "line1\nline2"] },
      family,
      table,
    });
    expect(withMultiline.kind).toBe("malformed");

    const withDuplicate = selectRecordArchetypes({
      headerFields: { relationship_types: ["partner", "partner"] },
      family,
      table,
    });
    expect(withDuplicate.kind).toBe("malformed");
    if (withDuplicate.kind === "malformed") {
      expect(withDuplicate.findings[0].detail).toContain("duplicate member");
    }

    expect(
      selectRecordArchetypes({
        headerFields: { relationship_types: ["colleague"] },
        family,
        table,
      }),
    ).toEqual({ kind: "none", names: [], from: "none" });
  });

  test("notePrivacyLevelForWiki refuses malformed relationship_types instead of dropping to normal", async () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {},
      extraFiles: { "archetypes.json": highPartnerTableText },
    });
    const readWith = async (relationshipTypes: unknown) => {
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
            recordId: "person_ada",
            family: "person",
            location: { label: "Remote / Ada Mercer", href: null },
            title: "Ada Mercer",
            headerFields: {
              family: "person",
              relationship_types: relationshipTypes,
            },
            sections: { Relationship: [] },
          },
        ],
      });
      const read = await surface.read("person_ada", "Relationship");
      if (read.kind !== "read") throw new Error("Expected read");
      return read.note;
    };

    const scalarPrivacy = notePrivacyLevelForWiki({
      wikiRoot: wiki,
      recordId: "person_ada",
      note: await readWith("partner"),
      relationship: defaultCombinedRelationshipSettings,
    });
    expect(scalarPrivacy.ok).toBe(false);
    if (scalarPrivacy.ok) throw new Error("Expected scalar refusal");
    expect(scalarPrivacy.message).toContain("relationship_types");
    expect(scalarPrivacy.message).toContain("Repair:");

    const mixedPrivacy = notePrivacyLevelForWiki({
      wikiRoot: wiki,
      recordId: "person_ada",
      note: await readWith(["partner", 42]),
      relationship: defaultCombinedRelationshipSettings,
    });
    expect(mixedPrivacy.ok).toBe(false);
    if (mixedPrivacy.ok) throw new Error("Expected mixed-list refusal");
    expect(mixedPrivacy.message).toContain("42");
    expect(mixedPrivacy.message).toContain("Repair:");

    const unmappedPrivacy = notePrivacyLevelForWiki({
      wikiRoot: wiki,
      recordId: "person_ada",
      note: await readWith(["colleague"]),
      relationship: defaultCombinedRelationshipSettings,
    });
    expect(unmappedPrivacy.ok).toBe(true);
    if (!unmappedPrivacy.ok) throw new Error(unmappedPrivacy.message);
    expect(unmappedPrivacy.noteLevel).toBe("normal");
  });

  test(
    "scalar relationship_types refuses chapter plan and weekly-log plan with exit 3 and emits one finding in family check",
    async () => {
      const seeded = await seedAdaWithRelationshipTypes(
        "relationship_types: partner\n",
      );
      const check = envelopeFrom(
        spawnCoreCliJson(["family", "check", "--wiki", seeded.wiki], {
          timeoutMilliseconds: cliTimeout,
        }),
      );
      const findings = readFamilyCheckFindings(check.data);
      expect(check.exitCode, check.message).toBe(0);
      expect(findings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);
      expect(findings[0]?.detail).toContain("relationship_types");
      expect(findings[0]?.detail).toContain("valueType");

      const chapterPlan = runConsumerRoute(
        ["chapter", "plan"],
        seeded.wiki,
        seeded.stateHome,
      );
      const weeklyPlan = runConsumerRoute(
        ["weekly-log", "plan"],
        seeded.wiki,
        seeded.stateHome,
      );
      expect(chapterPlan.exitCode, chapterPlan.message).toBe(3);
      expect(chapterPlan.message).toContain("relationship_types");
      expect(chapterPlan.message).toContain("Repair:");
      expect(weeklyPlan.exitCode, weeklyPlan.message).toBe(3);
      expect(weeklyPlan.message).toContain("Repair:");
    },
    cliTimeout,
  );

  test(
    "non-string relationship_types member refuses plan routes with exit 3 while valid unmapped list stays normal",
    async () => {
      const badSeeded = await seedAdaWithRelationshipTypes(
        "relationship_types:\n  - partner\n  - 42\n",
      );
      const badCheck = envelopeFrom(
        spawnCoreCliJson(["family", "check", "--wiki", badSeeded.wiki], {
          timeoutMilliseconds: cliTimeout,
        }),
      );
      const badFindings = readFamilyCheckFindings(badCheck.data);
      expect(badCheck.exitCode, badCheck.message).toBe(0);
      expect(badFindings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);

      const badPlan = runConsumerRoute(
        ["chapter", "plan"],
        badSeeded.wiki,
        badSeeded.stateHome,
      );
      const badWeekly = runConsumerRoute(
        ["weekly-log", "plan"],
        badSeeded.wiki,
        badSeeded.stateHome,
      );
      expect(badPlan.exitCode, badPlan.message).toBe(3);
      expect(badPlan.message).toContain("42");
      expect(badPlan.message).toContain("Repair:");
      expect(badWeekly.exitCode, badWeekly.message).toBe(3);
      expect(badWeekly.message).toContain("Repair:");

      const unmappedSeeded = await seedAdaWithRelationshipTypes(
        "relationship_types:\n  - colleague\n",
      );
      const okPlan = runConsumerRoute(
        ["chapter", "plan"],
        unmappedSeeded.wiki,
        unmappedSeeded.stateHome,
      );
      expect(okPlan.exitCode, okPlan.message).toBe(0);
      const okData = readObject(okPlan.data, "plan data", (f) => f);
      expect(readStringArray(okData["archetypes"], "archetypes")).toEqual([]);
      expect(readString(okData["archetypesFrom"], "archetypesFrom")).toBe(
        "none",
      );
    },
    cliTimeout,
  );

  test(
    "absent archetypes.json still refuses malformed declared relationship_types in selection, privacy, and chapter plan",
    async () => {
      const family = personFamily();
      const scalar = selectRecordArchetypes({
        headerFields: { relationship_types: "partner" },
        family,
        table: null,
        path: "wiki/people/ada-mercer.md",
      });
      expect(scalar.kind).toBe("malformed");
      const mixed = selectRecordArchetypes({
        headerFields: { relationship_types: ["friend", 42] },
        family,
        table: null,
        path: "wiki/people/ada-mercer.md",
      });
      expect(mixed.kind).toBe("malformed");
      expect(
        selectRecordArchetypes({
          headerFields: { relationship_types: ["friend"] },
          family,
          table: null,
          path: "wiki/people/ada-mercer.md",
        }),
      ).toEqual({ kind: "none", names: [], from: "none" });

      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {},
      });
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
            recordId: "person_ada",
            family: "person",
            location: { label: "Remote / Ada Mercer", href: null },
            title: "Ada Mercer",
            headerFields: {
              family: "person",
              relationship_types: ["friend", 42],
            },
            sections: { Relationship: [] },
          },
        ],
      });
      const read = await surface.read("person_ada", "Relationship");
      if (read.kind !== "read") throw new Error("Expected read");
      const privacy = notePrivacyLevelForWiki({
        wikiRoot: wiki,
        recordId: "person_ada",
        note: read.note,
        relationship: defaultCombinedRelationshipSettings,
      });
      expect(privacy.ok).toBe(false);
      if (!privacy.ok) {
        expect(privacy.message).toContain("relationship_types");
        expect(privacy.message).toContain("Repair:");
      }

      const seeded = await writeRecordedBlocks([]);
      const notePath = join(seeded.wiki, "wiki/people/ada-mercer.md");
      writeFileSync(
        notePath,
        readFileSync(notePath, "utf8").replace(
          'record_id: "person_ada"\n',
          'record_id: "person_ada"\nrelationship_types: partner\n',
        ),
        "utf8",
      );
      const chapterPlan = runConsumerRoute(
        ["chapter", "plan"],
        seeded.wiki,
        seeded.stateHome,
      );
      expect(chapterPlan.exitCode, chapterPlan.message).toBe(3);
      expect(chapterPlan.message).toContain("relationship_types");
      expect(chapterPlan.message).toContain("Repair:");
    },
    cliTimeout,
  );
});
