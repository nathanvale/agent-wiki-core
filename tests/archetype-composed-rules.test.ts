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

const testFile = "tests/archetype-composed-rules.test.ts";
const fixedClock = "2026-05-15T12:00:00Z";
const generatedCaseCount = 54;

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
      ],
      kinds: [{ name: `${label}-kind`, means: `Event recorded for ${label}.` }],
      questions: [`Question one for ${label}?`, `Question two for ${label}?`],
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

describe("spec L ticket 2: seeded property tests for composition laws", () => {
  test("privacy join and shortest chapterLength obey commutativity, associativity, idempotence, and inherit neutrality across 54 generated sets", async () => {
    const seed = resolveArchetypeSeed();
    const rng = createSeededRandom(seed);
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
      writeFileSync(
        join(wiki, "archetypes.json"),
        JSON.stringify({ formatVersion: 1, archetypes: pool }),
        "utf8",
      );

      writeArchetypesOnNote(wiki, baseNoteText, ["alpha", "beta"]);
      const ab = await runPlan(cli, wiki, `${label} case=${String(index)} AB`);

      writeArchetypesOnNote(wiki, baseNoteText, ["beta", "alpha"]);
      const ba = await runPlan(cli, wiki, `${label} case=${String(index)} BA`);

      writeArchetypesOnNote(wiki, baseNoteText, ["alpha", "alpha"]);
      const aa = await runPlan(cli, wiki, `${label} case=${String(index)} AA`);

      writeArchetypesOnNote(wiki, baseNoteText, ["alpha"]);
      const aOnly = await runPlan(
        cli,
        wiki,
        `${label} case=${String(index)} A`,
      );

      writeArchetypesOnNote(wiki, baseNoteText, ["alpha", "inherit-layer"]);
      const aInherit = await runPlan(
        cli,
        wiki,
        `${label} case=${String(index)} A+inherit`,
      );

      writeArchetypesOnNote(wiki, baseNoteText, ["alpha", "beta", "gamma"]);
      const abc = await runPlan(
        cli,
        wiki,
        `${label} case=${String(index)} ABC`,
      );

      writeArchetypesOnNote(wiki, baseNoteText, ["gamma", "beta", "alpha"]);
      const cba = await runPlan(
        cli,
        wiki,
        `${label} case=${String(index)} CBA`,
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
        cba.chapterLength !== expectedAbcLen
      ) {
        throw new Error(
          `Composition law violation at case=${String(index)} (${label})`,
        );
      }
      verifiedCount += 1;
    }

    expect(verifiedCount, label).toBe(generatedCaseCount);

    const positivePool: Record<string, RawArchetype> = {
      base: {
        version: 1,
        about: "Normal quarterly base.",
        privacyLevel: "normal",
        chapterLength: "quarterly",
        sections: [],
        kinds: [],
        questions: [],
        prompts: [],
        cues: [],
      },
      elevated: {
        version: 1,
        about: "High monthly layer.",
        privacyLevel: "high",
        chapterLength: "monthly",
        sections: [],
        kinds: [],
        questions: [],
        prompts: [],
        cues: [],
      },
    };
    writeFileSync(
      join(wiki, "archetypes.json"),
      JSON.stringify({ formatVersion: 1, archetypes: positivePool }),
      "utf8",
    );
    writeArchetypesOnNote(wiki, baseNoteText, ["base"]);
    const normalRun = await runPlan(cli, wiki, `${label} positive-normal`);
    writeArchetypesOnNote(wiki, baseNoteText, ["base", "elevated"]);
    const highRun = await runPlan(cli, wiki, `${label} positive-high`);

    expect(normalRun.noteLevel, label).toBe("normal");
    expect(normalRun.chapterLength, label).toBe("quarterly");
    expect(highRun.noteLevel, label).toBe("high");
    expect(highRun.chapterLength, label).toBe("monthly");
  });

  test("unions and cue turn-taking are idempotent and order-sensitive while preserving noteLevel and chapterLength across 54 generated sets", async () => {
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
      if (parsedTable.kind !== "valid") {
        throw new Error(`Generated table invalid (${label})`);
      }
      const composedAb = composedArchetypeFor({
        headerFields: { archetypes: ["alpha", "beta"] },
        table: parsedTable.table,
      });
      const composedBa = composedArchetypeFor({
        headerFields: { archetypes: ["beta", "alpha"] },
        table: parsedTable.table,
      });
      const composedAa = composedArchetypeFor({
        headerFields: { archetypes: ["alpha", "alpha"] },
        table: parsedTable.table,
      });
      const composedA = composedArchetypeFor({
        headerFields: { archetypes: ["alpha"] },
        table: parsedTable.table,
      });
      if (
        composedAb.kind !== "composed" ||
        composedBa.kind !== "composed" ||
        composedAa.kind !== "composed" ||
        composedA.kind !== "composed"
      ) {
        throw new Error(`Expected composed outcome (${label})`);
      }

      const expectedAbCues = oracleTurnTakenCues(["alpha", "beta"], pool);
      const expectedBaCues = oracleTurnTakenCues(["beta", "alpha"], pool);
      const abQuestionsJson = JSON.stringify(abPlan.chapterQuestions);
      const baQuestionsJson = JSON.stringify(baPlan.chapterQuestions);
      const abCuesJson = JSON.stringify(composedAb.composed.cues);
      const baCuesJson = JSON.stringify(composedBa.composed.cues);

      if (
        abQuestionsJson !== JSON.stringify(expectedAbQuestions) ||
        baQuestionsJson !== JSON.stringify(expectedBaQuestions) ||
        abQuestionsJson === baQuestionsJson ||
        JSON.stringify(aaPlan.chapterQuestions) !==
          JSON.stringify(aPlan.chapterQuestions) ||
        abCuesJson !== JSON.stringify(expectedAbCues) ||
        baCuesJson !== JSON.stringify(expectedBaCues) ||
        abCuesJson === baCuesJson ||
        JSON.stringify(composedAa.composed.cues) !==
          JSON.stringify(composedA.composed.cues) ||
        JSON.stringify(composedAb.composed.sections.map((s) => s.id)) !==
          JSON.stringify(["alpha-box", "beta-box"]) ||
        JSON.stringify(composedBa.composed.sections.map((s) => s.id)) !==
          JSON.stringify(["beta-box", "alpha-box"])
      ) {
        throw new Error(
          `Order/turn-taking law violation at case=${String(index)} (${label})`,
        );
      }
      verifiedCount += 1;
    }

    expect(verifiedCount, label).toBe(generatedCaseCount);
  });
});
