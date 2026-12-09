import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { composedArchetypeFor } from "../src/relationship/archetypes/composed/rules.ts";
import { parseArchetypeTable } from "../src/relationship/archetypes/table/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  createSeededRandom,
  resolveArchetypeSeed,
  seedFailureLabel,
  type SeededRandom,
} from "./support/archetype-seed.ts";
import { readObject, readString, readStringArray } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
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

type RawCue = { readonly label: string; readonly kinds: readonly string[] };
type RawSection = {
  readonly id: string;
  readonly title: string;
  readonly columns: readonly string[];
};
type RawArchetype = {
  readonly version: number;
  readonly about: string;
  readonly privacyLevel: "normal" | "high" | "inherit";
  readonly chapterLength?: "monthly" | "quarterly";
  readonly sections: readonly RawSection[];
  readonly kinds: readonly { readonly name: string; readonly means: string }[];
  readonly questions: readonly string[];
  readonly prompts: readonly string[];
  readonly cues: readonly RawCue[];
};

function oraclePrivacyLevel(
  names: readonly string[],
  entries: Readonly<Record<string, RawArchetype>>,
): "normal" | "high" {
  let high = false;
  for (const name of names) {
    if (entries[name]?.privacyLevel === "high") high = true;
  }
  return high ? "high" : "normal";
}

function oracleChapterLength(
  names: readonly string[],
  entries: Readonly<Record<string, RawArchetype>>,
  fallback: "monthly" | "quarterly",
): "monthly" | "quarterly" {
  let found: "monthly" | "quarterly" | undefined;
  for (const name of names) {
    const length = entries[name]?.chapterLength;
    if (length === "monthly") return "monthly";
    if (length === "quarterly") found = "quarterly";
  }
  return found ?? fallback;
}

function oracleDedupedOrder(
  names: readonly string[],
  pick: (entry: RawArchetype) => readonly string[],
  entries: Readonly<Record<string, RawArchetype>>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const entry = entries[name];
    if (entry === undefined) continue;
    for (const item of pick(entry)) {
      if (!seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
  }
  return out;
}

function mergeOracleCue(
  order: string[],
  kindsMap: Map<string, string[]>,
  cue: RawCue,
): void {
  const existing = kindsMap.get(cue.label);
  if (existing === undefined) {
    order.push(cue.label);
    kindsMap.set(cue.label, [...new Set(cue.kinds)]);
    return;
  }
  for (const kind of cue.kinds) {
    if (!existing.includes(kind)) existing.push(kind);
  }
}

function oracleTurnTakenCues(
  names: readonly string[],
  entries: Readonly<Record<string, RawArchetype>>,
): RawCue[] {
  const uniqueNames = [...new Set(names)];
  const maxTurns = uniqueNames.reduce(
    (limit, name) => Math.max(limit, entries[name]?.cues.length ?? 0),
    0,
  );
  const order: string[] = [];
  const kindsMap = new Map<string, string[]>();
  for (let turn = 0; turn < maxTurns; turn += 1) {
    for (const name of uniqueNames) {
      const cue = entries[name]?.cues[turn];
      if (cue !== undefined) mergeOracleCue(order, kindsMap, cue);
    }
  }
  return order.map((label) => ({
    label,
    kinds: kindsMap.get(label) ?? [],
  }));
}

function generateArchetypePool(
  rng: SeededRandom,
): Readonly<Record<string, RawArchetype>> {
  const levels: readonly ("normal" | "high")[] = ["normal", "high"];
  const lengths: readonly ("monthly" | "quarterly" | "none")[] = [
    "monthly",
    "quarterly",
    "none",
  ];
  const entries: Record<string, RawArchetype> = {
    "inherit-layer": {
      version: 1,
      about: "Layer that inherits privacy level.",
      privacyLevel: "inherit",
      sections: [],
      kinds: [],
      questions: ["What quiet signal showed up?"],
      prompts: ["Any small detail to note?"],
      cues: [{ label: "Check rhythm", kinds: ["rhythm-note"] }],
    },
  };
  for (const label of ["alpha", "beta", "gamma"] as const) {
    const rawLength = rng.pick(lengths);
    const chapterLength = rawLength === "none" ? undefined : rawLength;
    entries[label] = {
      version: 1 + rng.nextInt(4),
      about: `Generated ${label} archetype.`,
      privacyLevel: rng.pick(levels),
      ...(chapterLength === undefined ? {} : { chapterLength }),
      sections: [
        {
          id: `${label}-box`,
          title: `${label.toUpperCase()} Box`,
          columns: ["Item", "Note"],
        },
        { id: "shared-box", title: "Shared Box", columns: ["Item", "Note"] },
      ],
      kinds: [
        { name: `${label}-kind`, means: `Event recorded for ${label}.` },
        { name: "shared-kind", means: "Shared event across archetypes." },
      ],
      questions: [
        `Question one for ${label}?`,
        "Shared generated question?",
        `Question two for ${label}?`,
      ],
      prompts: [`Prompt for ${label}?`],
      cues: [
        { label: `Cue ${label} first`, kinds: [`${label}-kind`] },
        { label: "Shared cue", kinds: [`${label}-kind`] },
      ],
    };
  }
  return entries;
}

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

function writeArchetypesOnNote(
  wiki: string,
  baseNoteText: string,
  names: readonly string[],
): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const block = names.map((name) => `  - ${name}`).join("\n");
  writeFileSync(
    notePath,
    baseNoteText.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\narchetypes:\n${block}\n`,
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

function composeValid(
  names: readonly string[],
  table: ReturnType<typeof parseArchetypeTable>,
  label: string,
) {
  if (table.kind !== "valid") {
    throw new Error(`Generated table invalid (${label})`);
  }
  const outcome = composedArchetypeFor({
    headerFields: { archetypes: names },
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
      const planFor = (names: readonly string[], tag: string) => {
        writeArchetypesOnNote(wiki, baseNoteText, names);
        return runPlan(cli, wiki, `${label} ${tag}`);
      };
      const writeTable = (entries: Readonly<Record<string, RawArchetype>>) =>
        writeFileSync(
          join(wiki, "archetypes.json"),
          JSON.stringify({ formatVersion: 1, archetypes: entries }),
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
        writeTable(pool);

        const prefix = `case=${String(index)}`;
        const ab = await planFor(["alpha", "beta"], `${prefix} AB`);
        const ba = await planFor(["beta", "alpha"], `${prefix} BA`);
        const bc = await planFor(["beta", "gamma"], `${prefix} BC`);
        const aa = await planFor(["alpha", "alpha"], `${prefix} AA`);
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
      writeArchetypesOnNote(wiki, baseNoteText, ["base"]);
      const normalRun = await runPlan(cli, wiki, `${label} positive-normal`);
      writeArchetypesOnNote(wiki, baseNoteText, ["base", "elevated"]);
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
        const rawJson = JSON.stringify({ formatVersion: 1, archetypes: pool });
        writeFileSync(join(wiki, "archetypes.json"), rawJson, "utf8");

        writeArchetypesOnNote(wiki, baseNoteText, ["alpha", "beta"]);
        const abPlan = await runPlan(cli, wiki, `${label} order-AB`);
        writeArchetypesOnNote(wiki, baseNoteText, ["beta", "alpha"]);
        const baPlan = await runPlan(cli, wiki, `${label} order-BA`);
        writeArchetypesOnNote(wiki, baseNoteText, ["alpha", "alpha"]);
        const aaPlan = await runPlan(cli, wiki, `${label} idemp-AA`);
        writeArchetypesOnNote(wiki, baseNoteText, ["alpha"]);
        const aPlan = await runPlan(cli, wiki, `${label} idemp-A`);

        const expectedAbQuestions = [
          ...oracleSharedQuestions,
          ...oracleDedupedOrder(["alpha", "beta"], (e) => e.questions, pool),
        ].slice(0, 12);
        const expectedBaQuestions = [
          ...oracleSharedQuestions,
          ...oracleDedupedOrder(["beta", "alpha"], (e) => e.questions, pool),
        ].slice(0, 12);

        const parsedTable = parseArchetypeTable({ rawText: rawJson });
        const composedAb = composeValid(["alpha", "beta"], parsedTable, label);
        const composedBa = composeValid(["beta", "alpha"], parsedTable, label);
        const composedAa = composeValid(["alpha", "alpha"], parsedTable, label);
        const composedA = composeValid(["alpha"], parsedTable, label);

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
