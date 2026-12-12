import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  archetypesFamilyField,
  chapterLengthFamilyField,
  reservedFieldNames,
} from "../src/family-table/fields/rules.ts";
import { baseFields } from "../src/shared/rules.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import { parseJsonRecord, readObject, readString } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { relationshipPersonTable } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  root,
  spawnCliJson,
  spawnCoreCliJson,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const fixedClock = "2026-05-15T12:00:00Z";
const cliTimeout = testTimeoutForCommands(8);

function planEnv(stateHome: string): Readonly<Record<string, string>> {
  return {
    XDG_STATE_HOME: stateHome,
    FIXTURE_WIKI_INGESTION: "on",
    FIXTURE_WIKI_RELATIONSHIP: "on",
    FIXTURE_WIKI_CLOCK: fixedClock,
    FIXTURE_WIKI_CHAPTER_LENGTH: "quarterly",
  };
}

function selectionTableJson(): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      neighbour: {
        version: 1,
        about: "A neighbour on the street.",
        privacyLevel: "normal",
        chapterLength: "quarterly",
        sections: [],
        kinds: [],
        questions: ["Did anything change on the street?"],
      },
      friend: {
        version: 1,
        about: "A friend with shared stories.",
        privacyLevel: "normal",
        chapterLength: "quarterly",
        sections: [],
        kinds: [],
        questions: [],
        fields: [
          {
            name: "ask_about",
            means: "Open topics to raise next time.",
            valueType: "list",
            required: false,
            writer: "owner",
          },
        ],
      },
      partner: {
        version: 1,
        about: "Shared home life.",
        privacyLevel: "normal",
        chapterLength: "monthly",
        sections: [],
        kinds: [],
        questions: [],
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

function parseCliEnvelope(run: {
  readonly exitCode: number;
  readonly stdout: string;
}): {
  readonly exitCode: number;
  readonly message: string;
  readonly data: unknown;
} {
  const envelope = parseJsonRecord(run.stdout, "cli envelope");
  const result = readObject(envelope["result"], "envelope.result", (f) => f);
  return {
    exitCode: run.exitCode,
    message: readString(envelope["message"], "envelope.message"),
    data: result["data"],
  };
}

function runCoreFamilyCheck(wiki: string) {
  return parseCliEnvelope(
    spawnCoreCliJson(["family", "check", "--wiki", wiki], {
      timeoutMilliseconds: cliTimeout,
    }),
  );
}

function runPlanCli(
  route: readonly [string, string],
  wiki: string,
  stateHome: string,
  recordId = "person_ada",
) {
  return parseCliEnvelope(
    spawnCliJson(
      consumerCliPath,
      [...route, "--wiki", wiki, "--record", recordId],
      {
        timeoutMilliseconds: cliTimeout,
        extraEnv: planEnv(stateHome),
      },
    ),
  );
}

async function seedAdaWiki(headerLines: string) {
  const seeded = await writeRecordedBlocks([]);
  writeFileSync(
    join(seeded.wiki, "archetypes.json"),
    selectionTableJson(),
    "utf8",
  );
  const notePath = join(seeded.wiki, "wiki/people/ada-mercer.md");
  const original = readFileSync(notePath, "utf8");
  writeFileSync(
    notePath,
    original.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\n${headerLines}`,
    ),
    "utf8",
  );
  return { ...seeded, notePath };
}

describe("spec L2 ticket 1: fixed descriptors and single-fault selection guards", () => {
  test(
    "Check 1 anchor: archetypes and chapter_length are opt-in fixed descriptors absent from baseFields and reservedFieldNames",
    () => {
      expect(Object.hasOwn(baseFields, "archetypes")).toBe(false);
      expect(Object.hasOwn(baseFields, "chapter_length")).toBe(false);
      expect(reservedFieldNames.has("archetypes")).toBe(false);
      expect(reservedFieldNames.has("chapter_length")).toBe(false);
      expect(archetypesFamilyField).toEqual({
        name: "archetypes",
        valueType: "list",
        required: false,
        writer: "owner",
      });
      expect(chapterLengthFamilyField).toEqual({
        name: "chapter_length",
        valueType: "enum",
        values: ["monthly", "quarterly"],
        required: false,
        writer: "owner",
      });

      const tableWithFields = (familyFields: readonly unknown[]) => ({
        ...relationshipPersonTable,
        families: [{ ...relationshipPersonTable.families[0], familyFields }],
      });
      const badLengthCheck = runCoreFamilyCheck(
        familyWikiFixture({
          table: tableWithFields([
            archetypesFamilyField,
            {
              name: "chapter_length",
              valueType: "list",
              required: false,
              writer: "owner",
            },
          ]),
          notes: {},
        }),
      );
      expect(badLengthCheck.exitCode, badLengthCheck.message).toBe(3);
      expect(badLengthCheck.message).toContain("chapter_length");
      expect(badLengthCheck.message).toContain("Repair:");

      const badArchetypesCheck = runCoreFamilyCheck(
        familyWikiFixture({
          table: tableWithFields([
            {
              name: "archetypes",
              valueType: "text",
              required: false,
              writer: "owner",
            },
          ]),
          notes: {},
        }),
      );
      expect(badArchetypesCheck.exitCode, badArchetypesCheck.message).toBe(3);
      expect(badArchetypesCheck.message).toContain("archetypes");
      expect(badArchetypesCheck.message).toContain("Repair:");

      const validCheck = runCoreFamilyCheck(
        familyWikiFixture({ table: relationshipPersonTable, notes: {} }),
      );
      expect(validCheck.exitCode, validCheck.message).toBe(0);
      expect(readFamilyCheckFindings(validCheck.data)).toEqual([]);
    },
    cliTimeout,
  );

  test(
    "malformed archetypes as a string or empty list reports header-field-invalid alone and refuses chapter plan and weekly-log plan with exit 3",
    async () => {
      const stringCase = await seedAdaWiki(
        "archetypes: neighbour\nrelationship_types:\n  - friend\n",
      );
      const stringCheck = runCoreFamilyCheck(stringCase.wiki);
      const stringFindings = readFamilyCheckFindings(stringCheck.data);
      expect(stringCheck.exitCode, stringCheck.message).toBe(0);
      expect(stringFindings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);
      expect(stringFindings[0]?.detail).toContain("valueType");

      const stringPlan = runPlanCli(
        ["chapter", "plan"],
        stringCase.wiki,
        stringCase.stateHome,
      );
      const stringLogPlan = runPlanCli(
        ["weekly-log", "plan"],
        stringCase.wiki,
        stringCase.stateHome,
      );
      expect(stringPlan.exitCode, stringPlan.message).toBe(3);
      expect(stringPlan.message).toContain("Repair:");
      expect(stringLogPlan.exitCode, stringLogPlan.message).toBe(3);
      expect(stringLogPlan.message).toContain("Repair:");

      const emptyCase = await seedAdaWiki(
        "archetypes: []\nrelationship_types:\n  - friend\n",
      );
      const emptyCheck = runCoreFamilyCheck(emptyCase.wiki);
      const emptyFindings = readFamilyCheckFindings(emptyCheck.data);
      expect(emptyCheck.exitCode, emptyCheck.message).toBe(0);
      expect(emptyFindings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);

      const emptyPlan = runPlanCli(
        ["chapter", "plan"],
        emptyCase.wiki,
        emptyCase.stateHome,
      );
      const emptyLogPlan = runPlanCli(
        ["weekly-log", "plan"],
        emptyCase.wiki,
        emptyCase.stateHome,
      );
      expect(emptyPlan.exitCode, emptyPlan.message).toBe(3);
      expect(emptyPlan.message).toContain("Repair:");
      expect(emptyLogPlan.exitCode, emptyLogPlan.message).toBe(3);
      expect(emptyLogPlan.message).toContain("Repair:");
    },
    cliTimeout,
  );

  test(
    "undeclared archetypes or chapter_length on a family with no typed descriptors fails family check and refuses plan routes",
    () => {
      const untypedTable = {
        baseTag: "example-wiki",
        discoveryTags: ["people"],
        tagLimit: 2,
        summaryMaxLength: 200,
        unfiledFolder: "wiki/inbox/",
        familyFreeFolders: ["wiki/inbox/"],
        noteNames: "any",
        families: [
          {
            family: "person",
            folder: "wiki/people/",
            familyFields: [],
            headings: [{ name: "Context", optional: false }],
          },
        ],
      };
      const baseNote = (fieldLine: string) =>
        [
          "---",
          "family: person",
          'title: "Ada Mercer"',
          'summary: "Ada runs the tool shed."',
          'created: "2026-10-01"',
          "tags: [example-wiki]",
          'record_id: "person_ada"',
          fieldLine,
          "---",
          "",
          "# Ada Mercer",
          "",
          "## Context",
          "",
          "Neighbour on the street.",
          "",
        ].join("\n");

      const archetypesWiki = familyWikiFixture({
        table: untypedTable,
        notes: {
          "wiki/people/ada-mercer.md": baseNote("archetypes: [neighbour]"),
        },
        extraFiles: {
          "archetypes.json": selectionTableJson(),
          "item-store-id.json": JSON.stringify({
            version: 1,
            storeId: firstStoreId,
          }),
        },
      });
      const archCheck = runCoreFamilyCheck(archetypesWiki);
      const archFindings = readFamilyCheckFindings(archCheck.data);
      expect(archCheck.exitCode, archCheck.message).toBe(0);
      expect(archFindings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);
      expect(archFindings[0]?.detail).toContain("undeclared");

      const archState = newStateHome();
      const archPlan = runPlanCli(
        ["chapter", "plan"],
        archetypesWiki,
        archState,
      );
      const archLog = runPlanCli(
        ["weekly-log", "plan"],
        archetypesWiki,
        archState,
      );
      expect(archPlan.exitCode, archPlan.message).toBe(3);
      expect(archPlan.message).toContain("undeclared");
      expect(archPlan.message).toContain("Repair:");
      expect(archLog.exitCode, archLog.message).toBe(3);

      const lengthWiki = familyWikiFixture({
        table: untypedTable,
        notes: {
          "wiki/people/ada-mercer.md": baseNote("chapter_length: monthly"),
        },
        extraFiles: {
          "item-store-id.json": JSON.stringify({
            version: 1,
            storeId: firstStoreId,
          }),
        },
      });
      const lengthCheck = runCoreFamilyCheck(lengthWiki);
      const lengthFindings = readFamilyCheckFindings(lengthCheck.data);
      expect(lengthCheck.exitCode, lengthCheck.message).toBe(0);
      expect(lengthFindings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);
      expect(lengthFindings[0]?.detail).toContain("chapter_length");
      const lengthState = newStateHome();
      const lengthPlan = runPlanCli(
        ["chapter", "plan"],
        lengthWiki,
        lengthState,
      );
      const lengthLog = runPlanCli(
        ["weekly-log", "plan"],
        lengthWiki,
        lengthState,
      );
      expect(lengthPlan.exitCode, lengthPlan.message).toBe(3);
      expect(lengthPlan.message).toContain("Repair:");
      expect(lengthLog.exitCode, lengthLog.message).toBe(3);
      expect(lengthLog.message).toContain("Repair:");
    },
    cliTimeout,
  );

  const runSingleGuard = async (header: string) => {
    const seeded = await seedAdaWiki(header);
    const check = runCoreFamilyCheck(seeded.wiki);
    return {
      checkExitCode: check.exitCode,
      findings: readFamilyCheckFindings(check.data),
      plan: runPlanCli(["chapter", "plan"], seeded.wiki, seeded.stateHome),
      logPlan: runPlanCli(
        ["weekly-log", "plan"],
        seeded.wiki,
        seeded.stateHome,
      ),
    };
  };

  test(
    "unknown archetype fails alone in family check and exits 3 on chapter plan and weekly-log plan",
    async () => {
      const observed = await runSingleGuard("archetypes:\n  - ghost-role\n");
      expect(observed.checkExitCode).toBe(0);
      expect(observed.findings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "archetype:archetype-unknown",
      ]);
      expect(observed.findings[0]?.detail).toContain("ghost-role");
      expect(observed.plan.exitCode, observed.plan.message).toBe(3);
      expect(observed.plan.message).toContain("Repair:");
      expect(observed.logPlan.exitCode, observed.logPlan.message).toBe(3);
      expect(observed.logPlan.message).toContain("Repair:");
    },
    cliTimeout,
  );

  test(
    "retired archetype fails alone in family check and exits 3 on chapter plan and weekly-log plan",
    async () => {
      const observed = await runSingleGuard("archetypes:\n  - old-role\n");
      expect(observed.checkExitCode).toBe(0);
      expect(observed.findings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "archetype:archetype-retired",
      ]);
      expect(observed.findings[0]?.detail).toContain("old-role");
      expect(observed.plan.exitCode, observed.plan.message).toBe(3);
      expect(observed.plan.message).toContain("Repair:");
      expect(observed.logPlan.exitCode, observed.logPlan.message).toBe(3);
      expect(observed.logPlan.message).toContain("Repair:");
    },
    cliTimeout,
  );

  test(
    "chapter_length weekly fails alone in family check and exits 3 on chapter plan and weekly-log plan",
    async () => {
      const observed = await runSingleGuard("chapter_length: weekly\n");
      expect(observed.checkExitCode).toBe(0);
      expect(observed.findings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);
      expect(observed.findings[0]?.detail).toContain("values");
      expect(observed.plan.exitCode, observed.plan.message).toBe(3);
      expect(observed.plan.message).toContain("Repair:");
      expect(observed.logPlan.exitCode, observed.logPlan.message).toBe(3);
      expect(observed.logPlan.message).toContain("Repair:");
    },
    cliTimeout,
  );

  test(
    "orphaned archetype field ask_about reports header-field-invalid naming the owning archetype and leaves the file untouched",
    async () => {
      const seeded = await seedAdaWiki(
        'archetypes:\n  - partner\nask_about:\n  - "Check the garden shed lock"\n',
      );
      const bytesBefore = readFileSync(seeded.notePath, "utf8");

      const check = runCoreFamilyCheck(seeded.wiki);
      const findings = readFamilyCheckFindings(check.data);
      const bytesAfter = readFileSync(seeded.notePath, "utf8");

      expect(check.exitCode, check.message).toBe(0);
      expect(bytesAfter).toBe(bytesBefore);
      expect(findings.map((f) => `${f.check}:${f.kind}`)).toEqual([
        "base-fields:header-field-invalid",
      ]);
      expect(findings[0]?.detail).toContain("ask_about");
      expect(findings[0]?.detail).toContain("undeclared");
      expect(findings[0]?.detail).toContain('"friend"');
      expect(findings[0]?.detail).toContain("Repair:");

      writeFileSync(
        seeded.notePath,
        bytesBefore.replace("  - partner\n", "  - friend\n"),
        "utf8",
      );
      const positiveCheck = runCoreFamilyCheck(seeded.wiki);
      expect(positiveCheck.exitCode, positiveCheck.message).toBe(0);
      expect(readFamilyCheckFindings(positiveCheck.data)).toEqual([]);
    },
    cliTimeout,
  );
});
