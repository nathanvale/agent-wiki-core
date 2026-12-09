import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  createSeededRandom,
  resolveArchetypeSeed,
  seedFailureLabel,
} from "./support/archetype-seed.ts";
import { buildDraftWithFrontMatter } from "./support/chapter-apply.ts";
import {
  expectedThreeQuestions,
  pushBatchInProcess,
} from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  defaultDraftThroughLine,
  readPlanStems,
  runChapterPlanDraftDetailsInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import {
  readNumber,
  readObject,
  readString,
  readStringArray,
} from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const testFile = "tests/archetype-chapter-plan-questions.test.ts";
const fixedClock = "2026-05-15T12:00:00Z";
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const realProcessTimeout = testTimeoutForCommands(5);

const expectedFiveSharedQuestions = [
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
      chapterLength: "monthly",
      clock: () => new Date(fixedClock),
    },
  });
}

function setArchetypesOnNote(wiki: string, names: readonly string[]): void {
  const notePath = join(wiki, "wiki/people/ada-mercer.md");
  const noteText = readFileSync(notePath, "utf8");
  const block = names.map((name) => `  - ${name}`).join("\n");
  writeFileSync(
    notePath,
    noteText.replace(
      'record_id: "person_ada"\n',
      `record_id: "person_ada"\narchetypes:\n${block}\n`,
    ),
    "utf8",
  );
}

function makeQuestions(prefix: string, count: number): string[] {
  return Array.from(
    { length: count },
    (_, index) => `${prefix} question ${String(index + 1)}?`,
  );
}

function alphaTableJson(input: {
  readonly version: number;
  readonly privacyLevel: "normal" | "high";
  readonly questions: readonly string[];
  readonly prompts: readonly string[];
}): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      alpha: {
        version: input.version,
        about: "Alpha layer.",
        privacyLevel: input.privacyLevel,
        sections: [],
        kinds: [],
        questions: input.questions,
        prompts: input.prompts,
      },
    },
  });
}

async function pushNovChatBatch(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
): Promise<void> {
  await pushBatchInProcess(cli, wiki, {
    version: 1,
    source: "chat",
    window: { from: "2025-11-01T00:00:00Z", through: "2025-11-30T23:59:59Z" },
    records: ["person_ada"],
    items: [
      {
        id: "nov-1",
        kind: "interaction",
        record: "person_ada",
        locator: "chat:nov-1",
        occurred: "2025-11-10T10:00:00Z",
        channel: "direct",
      },
    ],
  });
}

describe("spec L ticket 2: chapter plan questions cap, interview prompts, and fixed drafting flow", () => {
  test("11, 12, and 13 total questions obey the 12-question cap and dedupe before capping while keeping evidenceMix.questions untouched", async () => {
    const cases = [
      {
        label: "11-total",
        archetypeQuestions: makeQuestions("Alpha", 6),
        expectedLength: 11,
        expectedOmitted: 0,
      },
      {
        label: "12-total",
        archetypeQuestions: makeQuestions("Alpha", 7),
        expectedLength: 12,
        expectedOmitted: 0,
      },
      {
        label: "13-total",
        archetypeQuestions: makeQuestions("Alpha", 8),
        expectedLength: 12,
        expectedOmitted: 1,
      },
    ] as const;

    for (const item of cases) {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      writeFileSync(
        join(wiki, "archetypes.json"),
        alphaTableJson({
          version: 1,
          privacyLevel: "normal",
          questions: item.archetypeQuestions,
          prompts: ["Prompt one?", "Prompt two?"],
        }),
        "utf8",
      );
      setArchetypesOnNote(wiki, ["alpha"]);
      const cli = createPlanRunner(stateHome);
      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: {
          from: "2025-11-01T00:00:00Z",
          through: "2025-11-20T00:00:00Z",
        },
        records: ["person_ada"],
        items: [
          {
            id: "nov-10",
            kind: "interaction",
            record: "person_ada",
            locator: "chat:nov-10",
            occurred: "2025-11-10T10:00:00Z",
            channel: "direct",
          },
        ],
      });
      const run = await cli.inProcess([
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ]);
      expect(run.kind, item.label).toBe("envelope");
      if (run.kind !== "envelope") throw new Error("Expected envelope");
      expect(run.exitCode, item.label).toBe(0);
      const data = readObject(run.envelope.result.data, "planData", (f) => f);
      const chapterQuestions = readStringArray(
        data["chapterQuestions"],
        "chapterQuestions",
      );
      expect(chapterQuestions.slice(0, 5), item.label).toEqual([
        ...expectedFiveSharedQuestions,
      ]);
      expect(chapterQuestions.length, item.label).toBe(item.expectedLength);
      expect(
        readNumber(data["chapterQuestionsOmitted"], "chapterQuestionsOmitted"),
        item.label,
      ).toBe(item.expectedOmitted);
      expect(
        readStringArray(data["questions"], "questions"),
        item.label,
      ).toEqual([...expectedThreeQuestions]);
      if (item.label === "13-total") {
        expect(chapterQuestions).not.toContain("Alpha question 8?");
        expect(
          readStringArray(data["interviewPrompts"], "interviewPrompts"),
        ).toEqual(["Prompt one?", "Prompt two?"]);
      }
    }
  });

  test("duplicate archetype questions are deduplicated before applying the 12-question cap", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    writeFileSync(
      join(wiki, "archetypes.json"),
      JSON.stringify({
        formatVersion: 1,
        archetypes: {
          alpha: {
            version: 1,
            about: "Alpha layer.",
            privacyLevel: "normal",
            sections: [],
            kinds: [],
            questions: [
              "Shared across archetypes?",
              "Alpha two?",
              "Alpha three?",
              "Alpha four?",
            ],
            prompts: ["Ask alpha?"],
          },
          beta: {
            version: 1,
            about: "Beta layer.",
            privacyLevel: "normal",
            sections: [],
            kinds: [],
            questions: [
              "Shared across archetypes?",
              "Beta two?",
              "Beta three?",
              "Beta four?",
            ],
            prompts: ["Ask beta?"],
          },
        },
      }),
      "utf8",
    );
    setArchetypesOnNote(wiki, ["alpha", "beta"]);
    const cli = createPlanRunner(stateHome);
    const run = await cli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
    ]);
    expect(run.kind).toBe("envelope");
    if (run.kind !== "envelope") throw new Error("Expected envelope");
    expect(run.exitCode).toBe(0);
    const data = readObject(run.envelope.result.data, "planData", (f) => f);
    expect(
      readStringArray(data["chapterQuestions"], "chapterQuestions"),
    ).toEqual([
      ...expectedFiveSharedQuestions,
      "Shared across archetypes?",
      "Alpha two?",
      "Alpha three?",
      "Alpha four?",
      "Beta two?",
      "Beta three?",
      "Beta four?",
    ]);
    expect(
      readNumber(data["chapterQuestionsOmitted"], "chapterQuestionsOmitted"),
    ).toBe(0);
    expect(
      readStringArray(data["interviewPrompts"], "interviewPrompts"),
    ).toEqual(["Ask alpha?", "Ask beta?"]);
  });

  test(
    "real CLI chapter plan prints JSON and plain noteLevel, chapterQuestions, chapterQuestionsOmitted, and interviewPrompts with empty stderr",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      writeFileSync(
        join(wiki, "archetypes.json"),
        alphaTableJson({
          version: 2,
          privacyLevel: "high",
          questions: makeQuestions("Alpha", 8),
          prompts: ["Check in on pacing?", "Anything still unsaid?"],
        }),
        "utf8",
      );
      setArchetypesOnNote(wiki, ["alpha"]);
      const cliEnv = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: fixedClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      };

      const jsonRun = runConsumerCli(
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        realProcessTimeout,
        cliEnv,
      );
      expect(jsonRun.exitCode).toBe(0);
      const data = readObject(
        jsonRun.envelope.result.data,
        "jsonPlan",
        (f) => f,
      );
      expect(readString(data["noteLevel"], "noteLevel")).toBe("high");
      expect(
        readNumber(data["chapterQuestionsOmitted"], "chapterQuestionsOmitted"),
      ).toBe(1);

      const plainRun = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: cliEnv },
      );
      expect(plainRun.exitCode, plainRun.stderr).toBe(0);
      expect(plainRun.stderr).toBe("");
      expect(plainRun.stdout).toContain("Note level: high");
      expect(plainRun.stdout).toContain("Chapter questions:\n- What changed?");
      expect(plainRun.stdout).toContain("Chapter questions omitted: 1");
      expect(plainRun.stdout).toContain(
        "Interview prompts:\n- Check in on pacing?\n- Anything still unsaid?",
      );

      writeFileSync(
        join(wiki, "archetypes.json"),
        alphaTableJson({
          version: 2,
          privacyLevel: "high",
          questions: makeQuestions("Alpha", 2),
          prompts: [],
        }),
        "utf8",
      );
      const plainZeroRun = spawnCliPlain(
        consumerCliPath,
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        { timeoutMilliseconds: realProcessTimeout, extraEnv: cliEnv },
      );
      expect(plainZeroRun.exitCode, plainZeroRun.stderr).toBe(0);
      expect(plainZeroRun.stderr).toBe("");
      expect(plainZeroRun.stdout).toContain(
        "Chapter questions:\n- What changed?",
      );
      expect(plainZeroRun.stdout).not.toContain("Chapter questions omitted:");
    },
    realProcessTimeout,
  );

  test("fixed drafting flow: draft-audit emits identical non-empty finding kinds in identical order for generated archetypes as with no archetype named", async () => {
    const seed = resolveArchetypeSeed();
    const rng = createSeededRandom(seed ^ 0xbeef);
    const label = seedFailureLabel(seed, testFile);

    const baseline = await writeRecordedBlocks([
      {
        key: "Standing facts",
        plain: [
          "### Standing facts",
          "",
          "| Fact | Value | Since | As of |",
          "| --- | --- | --- | --- |",
          "| Dog | Moss | 2024-01 | 2026-04-01 |",
        ].join("\n"),
        appearance: "command",
        fields: "rows 1: identity | said | chat:dog-1",
      },
    ]);
    const baseCli = createPlanRunner(baseline.stateHome);
    await pushNovChatBatch(baseCli, baseline.wiki);
    const baseStems = await readPlanStems(baseCli, baseline.wiki);
    const faultyDraftBody = buildDraftWithFrontMatter(defaultDraftThroughLine, [
      [
        "### Standing facts",
        "",
        "| Fact | Value | Since | As of |",
        "| --- | --- | --- | --- |",
      ].join("\n"),
      buildChapterBlock({
        heading: "2025-11 November · Faulty draft",
        summaryLine: `${baseStems.summaryStem} · approved by Ada`,
        claims: ["- Observed: Met for tea without citing the chat."],
        provenanceLine: `${baseStems.provenanceStem}; claim evidence 1: chat:missing-locator; approved 2026-05-15 by Ada`,
      }),
    ]);
    const baseDraftPath = writeDraftFile(faultyDraftBody);
    const baseAudit = await runChapterPlanDraftDetailsInProcess(
      baseCli,
      baseline.wiki,
      baseDraftPath,
    );
    const baselineKinds = baseAudit.findings.map(
      (finding) => `${finding.check}/${finding.kind}`,
    );
    expect(baselineKinds.length, label).toBeGreaterThan(0);
    expect(baselineKinds, label).toContain("draft-audit/fact-dropped");
    expect(baselineKinds, label).toContain("draft-audit/locator-not-held");

    for (let index = 0; index < 8; index += 1) {
      const withArchetype = await writeRecordedBlocks([
        {
          key: "Standing facts",
          plain: [
            "### Standing facts",
            "",
            "| Fact | Value | Since | As of |",
            "| --- | --- | --- | --- |",
            "| Dog | Moss | 2024-01 | 2026-04-01 |",
          ].join("\n"),
          appearance: "command",
          fields: "rows 1: identity | said | chat:dog-1",
        },
      ]);
      const version = 1 + rng.nextInt(5);
      const privacyLevel = rng.pick(["normal", "high"] as const);
      writeFileSync(
        join(withArchetype.wiki, "archetypes.json"),
        JSON.stringify({
          formatVersion: 1,
          archetypes: {
            "generated-role": {
              version,
              about: `Generated role ${String(index)}.`,
              privacyLevel,
              sections: [],
              kinds: [],
              questions: makeQuestions(
                `Gen${String(index)}`,
                3 + rng.nextInt(8),
              ),
              prompts: [`Prompt ${String(index)}?`],
            },
          },
        }),
        "utf8",
      );
      setArchetypesOnNote(withArchetype.wiki, ["generated-role"]);
      const cli = createPlanRunner(withArchetype.stateHome);
      await pushNovChatBatch(cli, withArchetype.wiki);
      const stems = await readPlanStems(cli, withArchetype.wiki);
      const draftPath = writeDraftFile(
        buildDraftWithFrontMatter(defaultDraftThroughLine, [
          [
            "### Standing facts",
            "",
            "| Fact | Value | Since | As of |",
            "| --- | --- | --- | --- |",
          ].join("\n"),
          buildChapterBlock({
            heading: "2025-11 November · Faulty draft",
            summaryLine: `${stems.summaryStem} · approved by Ada`,
            claims: ["- Observed: Met for tea without citing the chat."],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:missing-locator; approved 2026-05-15 by Ada`,
          }),
        ]),
      );
      const audit = await runChapterPlanDraftDetailsInProcess(
        cli,
        withArchetype.wiki,
        draftPath,
      );
      const actualKinds = audit.findings.map(
        (finding) => `${finding.check}/${finding.kind}`,
      );
      if (JSON.stringify(actualKinds) !== JSON.stringify(baselineKinds)) {
        throw new Error(
          `Draft audit kinds diverged at case=${String(index)} (${label}): expected ${JSON.stringify(baselineKinds)}, got ${JSON.stringify(actualKinds)}`,
        );
      }
    }
  });
});
