import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { familyTableFrom } from "../src/family-table/rules.ts";
import { composedArchetypeFor } from "../src/relationship/archetypes/composed/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  type RawArchetype,
  createSeededRandom,
  generateArchetypePool,
  oracleChapterLength,
  oracleDedupedOrder,
  oraclePrivacyLevel,
  oracleTurnTakenCues,
  resolveArchetypeSeed,
  seedFailureLabel,
} from "./support/archetype-seed.ts";
import { readObject, readString, readStringArray } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import {
  defaultCombinedRelationshipSettings,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const testFile = "tests/archetype-composed-rules.test.ts";
const fixedClock = "2026-05-15T12:00:00Z";
const generatedCaseCount = 54;
const propertyTestTimeout = testTimeoutForCommands(12);

const oracleSharedQuestions = [
  "What changed?",
  "What held steady?",
  "What is sustaining the current pattern?",
  "What helps?",
  "What is coming?",
] as const;

function createPlanRunner(stateHome: string) {
  return fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    relationship: {
      ...defaultCombinedRelationshipSettings,
      chapterLength: "quarterly",
      clock: () => new Date(fixedClock),
    },
  });
}

const dupDefaults = { dupA: ["alpha"], dupB: ["alpha"] } as const;

function writeHeaderListOnNote(
  wiki: string,
  baseNoteText: string,
  field: "archetypes" | "relationship_types",
  names: readonly string[],
): void {
  const block = names.map((name) => `  - ${name}`).join("\n");
  writeFileSync(
    join(wiki, "wiki/people/ada-mercer.md"),
    baseNoteText.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\n${field}:\n${block}\n`,
    ),
    "utf8",
  );
}

async function runPlan(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  contextLabel: string,
): Promise<{
  readonly noteLevel: string;
  readonly chapterLength: string;
  readonly chapterQuestions: readonly string[];
  readonly interviewPrompts: readonly string[];
}> {
  const run = await cli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    wiki,
    "--record",
    "person_ada",
  ]);
  if (run.kind !== "envelope" || run.exitCode !== 0) {
    throw new Error(
      `Expected exit 0 from chapter plan (${contextLabel}), got ${run.kind === "envelope" ? `${String(run.exitCode)}: ${run.envelope.message}` : run.kind}`,
    );
  }
  const data = readObject(run.envelope.result.data, "planData", (f) => f);
  return {
    noteLevel: readString(data["noteLevel"], "noteLevel"),
    chapterLength: readString(data["chapterLength"], "chapterLength"),
    chapterQuestions: readStringArray(
      data["chapterQuestions"],
      "chapterQuestions",
    ),
    interviewPrompts: readStringArray(
      data["interviewPrompts"],
      "interviewPrompts",
    ),
  };
}

function composePersonFamily() {
  const outcome = familyTableFrom(relationshipPersonTable);
  if (!outcome.ok || outcome.table.families[0] === undefined) {
    throw new Error("Expected valid person family");
  }
  return outcome.table.families[0];
}

const personFamily = composePersonFamily();

function composeValid(
  headerFields: Readonly<Record<string, unknown>>,
  table: ReturnType<typeof parseArchetypeTable>,
  label: string,
) {
  if (table.kind !== "valid") {
    throw new Error(`Generated table invalid (${label})`);
  }
  const outcome = composedArchetypeFor({
    headerFields,
    family: personFamily,
    table: table.table,
  });
  if (outcome.kind !== "composed") {
    throw new Error(`Expected composed outcome (${label})`);
  }
  return outcome.composed;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

describe("spec L ticket 2: seeded property tests for composition laws", () => {
  test(
    "privacy join and shortest chapterLength obey commutativity, associativity, idempotence, and inherit neutrality across 54 generated sets",
    async () => {
      const seed = resolveArchetypeSeed();
      const rng = createSeededRandom(seed);
      const label = seedFailureLabel(seed, testFile);
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      const baseNoteText = readFileSync(
        join(wiki, "wiki/people/ada-mercer.md"),
        "utf8",
      );
      const cli = createPlanRunner(stateHome);
      const planFor = (
        names: readonly string[],
        tag: string,
        field: "archetypes" | "relationship_types" = "archetypes",
      ) => {
        writeHeaderListOnNote(wiki, baseNoteText, field, names);
        return runPlan(cli, wiki, `${label} ${tag}`);
      };
      const writeTable = (
        entries: Readonly<Record<string, RawArchetype>>,
        relationshipDefaults?: Readonly<Record<string, readonly string[]>>,
      ) =>
        writeFileSync(
          join(wiki, "archetypes.json"),
          JSON.stringify({
            formatVersion: 1,
            archetypes: entries,
            ...(relationshipDefaults === undefined
              ? {}
              : { relationshipDefaults }),
          }),
          "utf8",
        );
      const groupEntry = (
        labelName: string,
        plan: { readonly noteLevel: string; readonly chapterLength: string },
      ): RawArchetype => ({
        version: 1,
        about: `Grouped ${labelName} archetype.`,
        privacyLevel: plan.noteLevel === "high" ? "high" : "normal",
        chapterLength:
          plan.chapterLength === "monthly" ? "monthly" : "quarterly",
        sections: [],
        kinds: [],
        questions: [],
        prompts: [],
        cues: [],
      });

      let verifiedCount = 0;
      for (let index = 0; index < generatedCaseCount; index += 1) {
        const pool = generateArchetypePool(rng);
        writeTable(pool, dupDefaults);

        const prefix = `case=${String(index)}`;
        const ab = await planFor(["alpha", "beta"], `${prefix} AB`);
        const ba = await planFor(["beta", "alpha"], `${prefix} BA`);
        const bc = await planFor(["beta", "gamma"], `${prefix} BC`);
        const aa = await planFor(
          ["dupA", "dupB"],
          `${prefix} AA`,
          "relationship_types",
        );
        const aOnly = await planFor(["alpha"], `${prefix} A`);
        const aInherit = await planFor(
          ["alpha", "inherit-layer"],
          `${prefix} A+inherit`,
        );
        const abc = await planFor(["alpha", "beta", "gamma"], `${prefix} ABC`);
        const cba = await planFor(["gamma", "beta", "alpha"], `${prefix} CBA`);
        writeTable({
          ...pool,
          "ab-group": groupEntry("ab", ab),
          "bc-group": groupEntry("bc", bc),
        });
        const abThenC = await planFor(
          ["ab-group", "gamma"],
          `${prefix} (A,B),C`,
        );
        const aThenBc = await planFor(
          ["alpha", "bc-group"],
          `${prefix} A,(B,C)`,
        );

        const expectedAbLevel = oraclePrivacyLevel(["alpha", "beta"], pool);
        const expectedAbLen = oracleChapterLength(
          ["alpha", "beta"],
          pool,
          "quarterly",
        );
        const expectedAbcLevel = oraclePrivacyLevel(
          ["alpha", "beta", "gamma"],
          pool,
        );
        const expectedAbcLen = oracleChapterLength(
          ["alpha", "beta", "gamma"],
          pool,
          "quarterly",
        );

        if (
          ab.noteLevel !== expectedAbLevel ||
          ba.noteLevel !== expectedAbLevel ||
          ab.chapterLength !== expectedAbLen ||
          ba.chapterLength !== expectedAbLen ||
          aa.noteLevel !== aOnly.noteLevel ||
          aa.chapterLength !== aOnly.chapterLength ||
          aInherit.noteLevel !== aOnly.noteLevel ||
          abc.noteLevel !== expectedAbcLevel ||
          cba.noteLevel !== expectedAbcLevel ||
          abc.chapterLength !== expectedAbcLen ||
          cba.chapterLength !== expectedAbcLen ||
          abThenC.noteLevel !== aThenBc.noteLevel ||
          abThenC.noteLevel !== abc.noteLevel ||
          abThenC.chapterLength !== aThenBc.chapterLength ||
          abThenC.chapterLength !== abc.chapterLength
        ) {
          throw new Error(
            `Composition law violation at case=${String(index)} (${label})`,
          );
        }
        verifiedCount += 1;
      }

      expect(verifiedCount, label).toBe(generatedCaseCount);

      writeTable({
        base: groupEntry("base", {
          noteLevel: "normal",
          chapterLength: "quarterly",
        }),
        elevated: groupEntry("elevated", {
          noteLevel: "high",
          chapterLength: "monthly",
        }),
      });
      writeHeaderListOnNote(wiki, baseNoteText, "archetypes", ["base"]);
      const normalRun = await runPlan(cli, wiki, `${label} positive-normal`);
      writeHeaderListOnNote(wiki, baseNoteText, "archetypes", [
        "base",
        "elevated",
      ]);
      const highRun = await runPlan(cli, wiki, `${label} positive-high`);

      expect(normalRun.noteLevel, label).toBe("normal");
      expect(normalRun.chapterLength, label).toBe("quarterly");
      expect(highRun.noteLevel, label).toBe("high");
      expect(highRun.chapterLength, label).toBe("monthly");
    },
    propertyTestTimeout,
  );

  test(
    "unions and cue turn-taking are idempotent and order-sensitive while preserving noteLevel and chapterLength across 54 generated sets",
    async () => {
      const seed = resolveArchetypeSeed();
      const rng = createSeededRandom(seed ^ 0x51a7);
      const label = seedFailureLabel(seed, testFile);
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      const baseNoteText = readFileSync(
        join(wiki, "wiki/people/ada-mercer.md"),
        "utf8",
      );
      const cli = createPlanRunner(stateHome);

      let verifiedCount = 0;
      for (let index = 0; index < generatedCaseCount; index += 1) {
        const pool = generateArchetypePool(rng);
        const rawJson = JSON.stringify({
          formatVersion: 1,
          archetypes: pool,
          relationshipDefaults: dupDefaults,
        });
        writeFileSync(join(wiki, "archetypes.json"), rawJson, "utf8");

        const runList = (
          field: "archetypes" | "relationship_types",
          names: readonly string[],
          tag: string,
        ) => {
          writeHeaderListOnNote(wiki, baseNoteText, field, names);
          return runPlan(cli, wiki, `${label} ${tag}`);
        };
        const abPlan = await runList(
          "archetypes",
          ["alpha", "beta"],
          "order-AB",
        );
        const baPlan = await runList(
          "archetypes",
          ["beta", "alpha"],
          "order-BA",
        );
        const aaPlan = await runList(
          "relationship_types",
          ["dupA", "dupB"],
          "idemp-AA",
        );
        const aPlan = await runList("archetypes", ["alpha"], "idemp-A");

        const expectedAbQuestions = [
          ...oracleSharedQuestions,
          ...oracleDedupedOrder(["alpha", "beta"], (e) => e.questions, pool),
        ].slice(0, 12);
        const expectedBaQuestions = [
          ...oracleSharedQuestions,
          ...oracleDedupedOrder(["beta", "alpha"], (e) => e.questions, pool),
        ].slice(0, 12);

        const parsedTable = parseArchetypeTable({ rawText: rawJson });
        const composedAb = composeValid(
          { archetypes: ["alpha", "beta"] },
          parsedTable,
          label,
        );
        const composedBa = composeValid(
          { archetypes: ["beta", "alpha"] },
          parsedTable,
          label,
        );
        const composedAa = composeValid(
          { relationship_types: ["dupA", "dupB"] },
          parsedTable,
          label,
        );
        const composedA = composeValid(
          { archetypes: ["alpha"] },
          parsedTable,
          label,
        );

        const expectedAbCues = oracleTurnTakenCues(["alpha", "beta"], pool);
        const expectedBaCues = oracleTurnTakenCues(["beta", "alpha"], pool);
        const sectionIds = (e: RawArchetype) => e.sections.map((s) => s.id);
        const kindNames = (e: RawArchetype) => e.kinds.map((k) => k.name);

        if (
          !sameJson(abPlan.chapterQuestions, expectedAbQuestions) ||
          !sameJson(baPlan.chapterQuestions, expectedBaQuestions) ||
          sameJson(abPlan.chapterQuestions, baPlan.chapterQuestions) ||
          !sameJson(aaPlan.chapterQuestions, aPlan.chapterQuestions) ||
          !sameJson(composedAb.cues, expectedAbCues) ||
          !sameJson(composedBa.cues, expectedBaCues) ||
          sameJson(composedAb.cues, composedBa.cues) ||
          !sameJson(composedAa.cues, composedA.cues) ||
          !sameJson(
            composedAb.sections.map((s) => s.id),
            oracleDedupedOrder(["alpha", "beta"], sectionIds, pool),
          ) ||
          !sameJson(
            composedBa.sections.map((s) => s.id),
            oracleDedupedOrder(["beta", "alpha"], sectionIds, pool),
          ) ||
          !sameJson(
            composedAb.kinds.map((k) => k.name),
            oracleDedupedOrder(["alpha", "beta"], kindNames, pool),
          ) ||
          !sameJson(
            composedBa.kinds.map((k) => k.name),
            oracleDedupedOrder(["beta", "alpha"], kindNames, pool),
          )
        ) {
          throw new Error(
            `Order/turn-taking law violation at case=${String(index)} (${label})`,
          );
        }
        verifiedCount += 1;
      }

      expect(verifiedCount, label).toBe(generatedCaseCount);
    },
    propertyTestTimeout,
  );
});
