import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArchetypeVersions } from "../src/relationship/section/provenance/fields/rules.ts";
import { parseChapterProvenance } from "../src/relationship/section/provenance/rules.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { buildDraftWithFrontMatter } from "./support/chapter-apply.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  defaultDraftThroughLine,
  readPlanStems,
  runChapterPlanDraftDetailsInProcess,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import {
  root,
  spawnCliJson,
  spawnCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const fixedClock = "2026-05-15T12:00:00Z";
const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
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

function twoArchetypesTableJson(
  alphaVersion: number,
  betaVersion: number,
): string {
  return JSON.stringify({
    formatVersion: 1,
    archetypes: {
      alpha: {
        version: alphaVersion,
        about: "Alpha archetype.",
        privacyLevel: "normal",
        sections: [],
        kinds: [],
        questions: ["Alpha question?"],
      },
      beta: {
        version: betaVersion,
        about: "Beta archetype.",
        privacyLevel: "normal",
        sections: [],
        kinds: [],
        questions: ["Beta question?"],
      },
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

describe("spec L ticket 2: archetype versions provenance field and provenance-differs", () => {
  test("parseArchetypeVersions accepts valid name@version lists and rejects malformed entries", () => {
    expect(parseArchetypeVersions("alpha@1")).toEqual([
      { name: "alpha", version: 1 },
    ]);
    expect(parseArchetypeVersions("alpha@1, beta-role@12")).toEqual([
      { name: "alpha", version: 1 },
      { name: "beta-role", version: 12 },
    ]);

    const invalidValues = [
      "",
      "alpha@0",
      "alpha@-1",
      "alpha@01",
      "alpha@1.5",
      "Alpha@1",
      "alpha@1, alpha@2",
      "alpha@1,beta@2",
      "alpha",
      "alpha@1@2",
    ];
    for (const invalid of invalidValues) {
      expect(parseArchetypeVersions(invalid), `invalid: ${invalid}`).toBeNull();
    }

    const malformedProvenance = parseChapterProvenance(
      [
        "window 2026-04-01 to 2026-04-30 Europe/Lisbon",
        "counted none",
        "written episodes 0",
        "other episodes 0",
        "reflections 0",
        "archetype versions alpha@0",
        "coverage gaps none",
        "read-through 0",
        `evidence basis v2:sha256:${"a".repeat(64)}`,
        "claim evidence none",
        "approved 2026-05-01 by Ada",
      ].join("; "),
      false,
    );
    expect(malformedProvenance.faults.map((f) => f.kind)).toEqual([
      "shape-provenance-malformed",
    ]);
  });

  test("provenanceStem places archetype versions after log rows, after remembered later, and after reflections, always before coverage gaps, and omits it when no archetype is named", async () => {
    const afterReflections = await writeRecordedBlocks([]);
    writeFileSync(
      join(afterReflections.wiki, "archetypes.json"),
      twoArchetypesTableJson(1, 2),
      "utf8",
    );
    setArchetypesOnNote(afterReflections.wiki, ["alpha", "beta"]);
    const reflectionsStems = await readPlanStems(
      createPlanRunner(afterReflections.stateHome),
      afterReflections.wiki,
    );
    expect(reflectionsStems.provenanceStem).toContain(
      "reflections 0; archetype versions alpha@1, beta@2; coverage gaps ",
    );

    const afterRemembered = await writeRecordedBlocks([
      recordedChapter({
        key: "2025-09 September",
        heading: "2025-09 September · Autumn",
        summaryLine:
          "1 Sep to 30 Sep 2025 · 1 text · no gaps · approved by Ada",
        window: "2025-09-01 to 2025-09-30 Europe/Lisbon",
        approved: "2025-10-02 by Ada",
        appearance: "approved",
      }),
    ]);
    writeFileSync(
      join(afterRemembered.wiki, "archetypes.json"),
      twoArchetypesTableJson(1, 2),
      "utf8",
    );
    setArchetypesOnNote(afterRemembered.wiki, ["alpha", "beta"]);
    const rememberedCli = createPlanRunner(afterRemembered.stateHome);
    await pushBatchInProcess(rememberedCli, afterRemembered.wiki, {
      version: 1,
      source: "reflection",
      window: {
        from: "2026-05-01T00:00:00Z",
        through: "2026-05-16T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "nov-note",
          kind: "own-words",
          record: "person_ada",
          locator: "reflection:nov-note",
          occurred: "2026-05-15T11:00:00Z",
          text: "Remembered a note from November.",
          refersTo: { from: "2025-11-10", through: "2025-11-12" },
        },
      ],
    });
    const rememberedStems = await readPlanStems(
      rememberedCli,
      afterRemembered.wiki,
    );
    expect(rememberedStems.provenanceStem).toContain(
      "remembered later 1; archetype versions alpha@1, beta@2; coverage gaps ",
    );

    const afterLogRows = await writeRecordedBlocks([]);
    writeFileSync(
      join(afterLogRows.wiki, "archetypes.json"),
      twoArchetypesTableJson(1, 2),
      "utf8",
    );
    setArchetypesOnNote(afterLogRows.wiki, ["alpha", "beta"]);
    mkdirSync(join(afterLogRows.wiki, "weekly-log"), { recursive: true });
    writeFileSync(
      join(afterLogRows.wiki, "weekly-log/2025.tsv"),
      [
        "id\tdate\tweek\trecord\tkind\twhat\tevent\tevidence\trefs\tarchetype\tlevel\tseal",
        "L1\t2025-11-05\t2025-W45\tperson_ada\tinteraction\tMet for tea.\t2025-11-05\tchat:tea-1\t-\t-\tnormal\t-",
      ].join("\n") + "\n",
      "utf8",
    );
    const logRowsStems = await readPlanStems(
      createPlanRunner(afterLogRows.stateHome),
      afterLogRows.wiki,
    );
    expect(logRowsStems.provenanceStem).toContain(
      "log rows 1 through L1; archetype versions alpha@1, beta@2; coverage gaps ",
    );

    const noArchetype = await writeRecordedBlocks([]);
    writeFileSync(
      join(noArchetype.wiki, "archetypes.json"),
      twoArchetypesTableJson(1, 2),
      "utf8",
    );
    const noArchetypeStems = await readPlanStems(
      createPlanRunner(noArchetype.stateHome),
      noArchetype.wiki,
    );
    expect(noArchetypeStems.provenanceStem).not.toContain("archetype versions");
  });

  test("version bump and composed order swap each trigger provenance-differs on archetype versions", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks([]);
    const baseNote = readFileSync(
      join(wiki, "wiki/people/ada-mercer.md"),
      "utf8",
    );
    writeFileSync(
      join(wiki, "archetypes.json"),
      twoArchetypesTableJson(1, 1),
      "utf8",
    );
    setArchetypesOnNote(wiki, ["alpha", "beta"]);
    const cli = createPlanRunner(stateHome);
    await pushBatchInProcess(cli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2025-11-01T00:00:00Z",
        through: "2025-11-30T23:59:59Z",
      },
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
    const initialStems = await readPlanStems(cli, wiki);
    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2025-11 November · Quiet month",
          summaryLine: `${initialStems.summaryStem} · approved by Ada`,
          claims: ["- Observed: Kept in touch over tea."],
          provenanceLine: `${initialStems.provenanceStem}; claim evidence 1: chat:nov-1; approved 2026-05-15 by Ada`,
        }),
      ]),
    );

    const cleanAudit = await runChapterPlanDraftDetailsInProcess(
      cli,
      wiki,
      draftPath,
    );
    expect(cleanAudit.findings).toEqual([]);

    writeFileSync(
      join(wiki, "archetypes.json"),
      twoArchetypesTableJson(2, 1),
      "utf8",
    );
    const bumpedAudit = await runChapterPlanDraftDetailsInProcess(
      cli,
      wiki,
      draftPath,
    );
    expect(bumpedAudit.findings.map((f) => f.kind)).toContain(
      "provenance-differs",
    );
    expect(bumpedAudit.findings[0]?.detail).toContain("archetype versions");

    writeFileSync(
      join(wiki, "archetypes.json"),
      twoArchetypesTableJson(1, 1),
      "utf8",
    );
    writeFileSync(
      join(wiki, "wiki/people/ada-mercer.md"),
      baseNote.replace(
        'record_id: "person_ada"\n',
        'record_id: "person_ada"\narchetypes:\n  - beta\n  - alpha\n',
      ),
      "utf8",
    );
    const swappedAudit = await runChapterPlanDraftDetailsInProcess(
      cli,
      wiki,
      draftPath,
    );
    expect(swappedAudit.findings.map((f) => f.kind)).toContain(
      "provenance-differs",
    );
    expect(swappedAudit.findings[0]?.detail).toContain("archetype versions");
  });

  test(
    "earlier approved chapter without archetype versions passes Spec C shape check with archetypes.json present and real CLI chapter plan emits archetype versions",
    async () => {
      const migrationWiki = await writeRecordedBlocks([
        recordedChapter({
          key: "2025-09 September",
          heading: "2025-09 September · Earlier chapter",
          summaryLine:
            "1 Sep to 30 Sep 2025 · 12 texts · no gaps · approved by Ada",
          window: "2025-09-01 to 2025-09-30 Europe/Lisbon",
          approved: "2025-10-02 by Ada",
          appearance: "approved",
        }),
      ]);
      writeFileSync(
        join(migrationWiki.wiki, "archetypes.json"),
        twoArchetypesTableJson(3, 1),
        "utf8",
      );
      setArchetypesOnNote(migrationWiki.wiki, ["alpha", "beta"]);
      const checkRun = await migrationWiki.writer.inProcess([
        "family",
        "check",
        "--wiki",
        migrationWiki.wiki,
      ]);
      expect(checkRun.kind).toBe("envelope");
      if (checkRun.kind !== "envelope") throw new Error("Expected envelope");
      expect(checkRun.exitCode).toBe(0);
      const relevantFindings = readFamilyCheckFindings(
        checkRun.envelope.result.data,
      ).filter(
        (finding) =>
          finding.check === "relationship" || finding.check === "archetype",
      );
      expect(relevantFindings).toEqual([]);

      const { wiki, stateHome } = await writeRecordedBlocks([]);
      writeFileSync(
        join(wiki, "archetypes.json"),
        twoArchetypesTableJson(3, 1),
        "utf8",
      );
      setArchetypesOnNote(wiki, ["alpha", "beta"]);
      const realRun = runConsumerCli(
        ["chapter", "plan", "--wiki", wiki, "--record", "person_ada"],
        realProcessTimeout,
        {
          XDG_STATE_HOME: stateHome,
          FIXTURE_WIKI_INGESTION: "on",
          FIXTURE_WIKI_RELATIONSHIP: "on",
          FIXTURE_WIKI_CLOCK: fixedClock,
          FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
        },
      );
      expect(realRun.exitCode).toBe(0);
      const data = readObject(
        realRun.envelope.result.data,
        "cliData",
        (f) => f,
      );
      expect(readString(data["provenanceStem"], "provenanceStem")).toContain(
        "archetype versions alpha@3, beta@1",
      );
    },
    realProcessTimeout,
  );

  test(
    "note naming no archetypes produces byte-identical JSON and plain chapter plan output whether archetypes.json exists or is absent",
    async () => {
      const { wiki, stateHome } = await writeRecordedBlocks([]);
      const tablePath = join(wiki, "archetypes.json");
      writeFileSync(tablePath, twoArchetypesTableJson(1, 2), "utf8");
      const cliEnv = {
        XDG_STATE_HOME: stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: fixedClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      };
      const argv = [
        "chapter",
        "plan",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
      ];

      const withTableJson = spawnCliJson(consumerCliPath, argv, {
        timeoutMilliseconds: realProcessTimeout,
        extraEnv: cliEnv,
      });
      const withTablePlain = spawnCliPlain(consumerCliPath, argv, {
        timeoutMilliseconds: realProcessTimeout,
        extraEnv: cliEnv,
      });
      const withTableEnvelope = runConsumerCli(
        argv,
        realProcessTimeout,
        cliEnv,
      );
      expect(withTableJson.exitCode).toBe(0);
      expect(withTablePlain.exitCode, withTablePlain.stderr).toBe(0);
      expect(withTablePlain.stderr).toBe("");
      const data = readObject(
        withTableEnvelope.envelope.result.data,
        "noArchetypePlanData",
        (f) => f,
      );
      expect(Object.hasOwn(data, "noteLevel")).toBe(false);
      expect(Object.hasOwn(data, "chapterQuestions")).toBe(false);
      expect(Object.hasOwn(data, "chapterQuestionsOmitted")).toBe(false);
      expect(Object.hasOwn(data, "interviewPrompts")).toBe(false);
      expect(
        readString(data["provenanceStem"], "provenanceStem"),
      ).not.toContain("archetype versions");

      rmSync(tablePath);
      const withoutTableJson = spawnCliJson(consumerCliPath, argv, {
        timeoutMilliseconds: realProcessTimeout,
        extraEnv: cliEnv,
      });
      const withoutTablePlain = spawnCliPlain(consumerCliPath, argv, {
        timeoutMilliseconds: realProcessTimeout,
        extraEnv: cliEnv,
      });
      expect(withoutTableJson.exitCode).toBe(0);
      expect(withoutTablePlain.exitCode, withoutTablePlain.stderr).toBe(0);
      expect(withoutTablePlain.stderr).toBe("");
      const normalizeRunId = (raw: string): string =>
        raw.replace(/"runId":"[^"]+"/, '"runId":"<runId>"');
      expect(normalizeRunId(withTableJson.stdout)).toBe(
        normalizeRunId(withoutTableJson.stdout),
      );
      expect(withTablePlain.stdout).toBe(withoutTablePlain.stdout);
    },
    realProcessTimeout,
  );
});
