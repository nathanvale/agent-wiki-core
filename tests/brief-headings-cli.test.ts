import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addCollidingArchetypeSection,
  briefHeadingsFixtureWiki,
  createBriefHeadingsFixture,
  runBriefHeadingsCliJsonAndPlain,
  runBriefHeadingsInProcess,
  seedBriefHeadingsEvidenceItem,
} from "./support/brief-headings-fixture.ts";
import { readObject, readString, readStringArray } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const cliTimeout = testTimeoutForCommands(8);

describe("spec L2 ticket 5: trip fixture and briefHeadings end-to-end (in-process + real CLI)", () => {
  test(
    "family check exits 0 with zero findings on the trip fixture including both trip and person notes",
    async () => {
      const { wiki, stateHome } = createBriefHeadingsFixture(
        "trip-fixture-check-",
      );

      const inProcess = await runBriefHeadingsInProcess(
        briefHeadingsFixtureWiki(stateHome),
        ["family", "check", "--wiki", wiki, "--json"],
        "in-process family check",
      );
      expect(inProcess.exitCode, inProcess.parsed.message).toBe(0);
      expect(inProcess.parsed.data?.["notes"]).toBe(3);
      expect(inProcess.parsed.data?.["findings"]).toEqual([]);

      const cli = runBriefHeadingsCliJsonAndPlain({
        args: ["family", "check", "--wiki", wiki],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        cli.jsonRun.exitCode,
        `${cli.jsonRun.stderr}${cli.jsonRun.stdout}`,
      ).toBe(0);
      expect(cli.plainRun.exitCode, cli.plainRun.stderr).toBe(0);
      expect(cli.plainRun.stderr).toBe("");
      expect(cli.parsed.data?.["notes"]).toBe(3);
      expect(cli.parsed.data?.["findings"]).toEqual([]);
    },
    cliTimeout,
  );

  test(
    "chapter plan plans monthly and quarterly trip windows and emits archetypes and archetypesFrom cleanly",
    async () => {
      const { wiki, stateHome } =
        createBriefHeadingsFixture("trip-fixture-plan-");
      const app = briefHeadingsFixtureWiki(stateHome);

      const monthlyInProcess = await runBriefHeadingsInProcess(
        app,
        [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "trip_tasman_loop",
          "--json",
        ],
        "monthly in-process plan",
      );
      expect(monthlyInProcess.exitCode, monthlyInProcess.parsed.message).toBe(
        0,
      );
      const monthlyData = monthlyInProcess.parsed.data;
      expect(
        readStringArray(monthlyData?.["archetypes"], "archetypes"),
      ).toEqual(["coastal-drive", "pet-traveller"]);
      expect(
        readString(monthlyData?.["archetypesFrom"], "archetypesFrom"),
      ).toBe("note");
      expect(readString(monthlyData?.["chapterLength"], "chapterLength")).toBe(
        "monthly",
      );
      expect(readString(monthlyData?.["noteLevel"], "noteLevel")).toBe("high");

      const monthlyCli = runBriefHeadingsCliJsonAndPlain({
        args: [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "trip_tasman_loop",
        ],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        monthlyCli.jsonRun.exitCode,
        `${monthlyCli.jsonRun.stderr}${monthlyCli.jsonRun.stdout}`,
      ).toBe(0);
      expect(monthlyCli.plainRun.exitCode, monthlyCli.plainRun.stderr).toBe(0);
      expect(monthlyCli.plainRun.stderr).toBe("");
      expect(
        readStringArray(
          monthlyCli.parsed.data?.["archetypes"],
          "cli archetypes",
        ),
      ).toEqual(["coastal-drive", "pet-traveller"]);
      expect(monthlyCli.plainRun.stdout).toContain(
        "Archetypes: coastal-drive, pet-traveller",
      );
      expect(monthlyCli.plainRun.stdout).toContain("Archetypes from: note");

      const quarterlyCli = runBriefHeadingsCliJsonAndPlain({
        args: [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "trip_ridge_trail",
        ],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        quarterlyCli.jsonRun.exitCode,
        `${quarterlyCli.jsonRun.stderr}${quarterlyCli.jsonRun.stdout}`,
      ).toBe(0);
      expect(quarterlyCli.plainRun.exitCode, quarterlyCli.plainRun.stderr).toBe(
        0,
      );
      expect(
        readString(
          quarterlyCli.parsed.data?.["chapterLength"],
          "quarterly length",
        ),
      ).toBe("quarterly");
      expect(
        readStringArray(
          quarterlyCli.parsed.data?.["archetypes"],
          "quarterly archetypes",
        ),
      ).toEqual(["coastal-drive", "rain-plan"]);
      expect(
        readString(
          quarterlyCli.parsed.data?.["noteLevel"],
          "quarterly noteLevel",
        ),
      ).toBe("normal");
    },
    cliTimeout,
  );

  test(
    "weekly-log plan --draft enforces row-level-wrong on trip_tasman_loop and accepts high-level pet-clash row",
    async () => {
      const { wiki, stateHome } = createBriefHeadingsFixture(
        "trip-fixture-weekly-log-",
      );
      await seedBriefHeadingsEvidenceItem(wiki, stateHome);
      const draftDir = testFolder("trip-fixture-log-draft-");
      const wrongLevelDraft = join(draftDir, "wrong-level.tsv");
      writeFileSync(
        wrongLevelDraft,
        "L1\t2026-05-12\t2026-W20\ttrip_tasman_loop\tpet-clash\tKennel deck closed during crossing.\t-\tchat:ferry-1\t-\tpet-traveller\tnormal\t-\n",
        "utf8",
      );

      const inProcessWrong = await runBriefHeadingsInProcess(
        briefHeadingsFixtureWiki(stateHome),
        [
          "weekly-log",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "trip_tasman_loop",
          "--draft",
          wrongLevelDraft,
          "--json",
        ],
        "wrong level in-process",
      );
      expect(inProcessWrong.exitCode, inProcessWrong.parsed.message).toBe(0);
      const wrongDraft = readObject(
        inProcessWrong.parsed.data?.["draft"],
        "draft",
        (f) => f,
      );
      expect(readString(wrongDraft["status"], "draft.status")).toBe("findings");
      expect(wrongDraft["findings"]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "row-level-wrong" }),
        ]),
      );

      const cliWrong = runBriefHeadingsCliJsonAndPlain({
        args: [
          "weekly-log",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "trip_tasman_loop",
          "--draft",
          wrongLevelDraft,
        ],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        cliWrong.jsonRun.exitCode,
        `${cliWrong.jsonRun.stderr}${cliWrong.jsonRun.stdout}`,
      ).toBe(0);
      expect(cliWrong.plainRun.exitCode, cliWrong.plainRun.stderr).toBe(0);
      expect(cliWrong.plainRun.stdout).toContain("row-level-wrong");

      const okLevelDraft = join(draftDir, "ok-level.tsv");
      writeFileSync(
        okLevelDraft,
        "L1\t2026-05-12\t2026-W20\ttrip_tasman_loop\tpet-clash\tKennel deck closed during crossing.\t-\tchat:ferry-1\t-\tpet-traveller\thigh\t-\n",
        "utf8",
      );
      const cliOk = runBriefHeadingsCliJsonAndPlain({
        args: [
          "weekly-log",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "trip_tasman_loop",
          "--draft",
          okLevelDraft,
        ],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        cliOk.jsonRun.exitCode,
        `${cliOk.jsonRun.stderr}${cliOk.jsonRun.stdout}`,
      ).toBe(0);
      expect(cliOk.plainRun.exitCode, cliOk.plainRun.stderr).toBe(0);
      const okDraft = readObject(
        cliOk.parsed.data?.["draft"],
        "ok draft",
        (f) => f,
      );
      expect(readString(okDraft["status"], "ok draft.status")).toBe(
        "awaiting-approval",
      );
    },
    cliTimeout,
  );

  test(
    "archetype section titled Before you go is refused as section-title-conflict in family check and chapter plan",
    async () => {
      const { wiki, stateHome } = createBriefHeadingsFixture(
        "trip-fixture-title-conflict-",
      );
      addCollidingArchetypeSection(wiki, "Before you go");

      const inProcessCheck = await runBriefHeadingsInProcess(
        briefHeadingsFixtureWiki(stateHome),
        ["family", "check", "--wiki", wiki, "--json"],
        "in-process section-title-conflict",
      );
      expect(inProcessCheck.exitCode, inProcessCheck.parsed.message).toBe(0);
      expect(inProcessCheck.parsed.data?.["findings"]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: "archetypes.json",
            check: "archetype",
            kind: "section-title-conflict",
          }),
        ]),
      );

      const cliCheck = runBriefHeadingsCliJsonAndPlain({
        args: ["family", "check", "--wiki", wiki],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        cliCheck.jsonRun.exitCode,
        `${cliCheck.jsonRun.stderr}${cliCheck.jsonRun.stdout}`,
      ).toBe(0);
      expect(cliCheck.plainRun.exitCode, cliCheck.plainRun.stderr).toBe(0);
      expect(cliCheck.plainRun.stdout).toContain("section-title-conflict");
      expect(cliCheck.plainRun.stdout).toContain("Before you go");

      const cliPlan = runBriefHeadingsCliJsonAndPlain({
        args: [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "trip_tasman_loop",
        ],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        cliPlan.jsonRun.exitCode,
        `${cliPlan.jsonRun.stderr}${cliPlan.jsonRun.stdout}`,
      ).not.toBe(0);
      expect(cliPlan.parsed.outcome).toBe("refused");
      expect(cliPlan.parsed.message).toContain("Before you go");
    },
    cliTimeout,
  );

  test(
    "existing person note with The story so far remains unaffected alongside trip briefHeadings",
    () => {
      const { wiki, stateHome } = createBriefHeadingsFixture(
        "trip-fixture-person-ok-",
      );
      const cli = runBriefHeadingsCliJsonAndPlain({
        args: [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "person_ada_mercer",
        ],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        cli.jsonRun.exitCode,
        `${cli.jsonRun.stderr}${cli.jsonRun.stdout}`,
      ).toBe(0);
      expect(cli.plainRun.exitCode, cli.plainRun.stderr).toBe(0);
      expect(cli.plainRun.stderr).toBe("");
      expect(
        readStringArray(cli.parsed.data?.["archetypes"], "person archetypes"),
      ).toEqual([]);
      expect(
        readString(
          cli.parsed.data?.["archetypesFrom"],
          "person archetypesFrom",
        ),
      ).toBe("none");
      expect(cli.plainRun.stdout).toContain("Archetypes: none");
    },
    cliTimeout,
  );

  test(
    "chapter plan on trip_tasman_loop emits composed cues, worded lenses, and archetypeFields in JSON and --plain",
    () => {
      const { wiki, stateHome } = createBriefHeadingsFixture(
        "trip-fixture-cues-lenses-",
      );
      const cli = runBriefHeadingsCliJsonAndPlain({
        args: [
          "chapter",
          "plan",
          "--wiki",
          wiki,
          "--record",
          "trip_tasman_loop",
        ],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(
        cli.jsonRun.exitCode,
        `${cli.jsonRun.stderr}${cli.jsonRun.stdout}`,
      ).toBe(0);
      expect(cli.plainRun.exitCode, cli.plainRun.stderr).toBe(0);
      expect(cli.plainRun.stderr).toBe("");
      expect(cli.parsed.data?.["cues"]).toEqual([
        { label: "Next", kinds: [] },
        { label: "Route check", kinds: ["route-detour"] },
        { label: "Pet prep", kinds: ["pet-clash"] },
        { label: "Open loop", kinds: [] },
      ]);
      expect(cli.parsed.data?.["lenses"]).toEqual([
        {
          book: "Salt Roads and Ferry Schedules",
          author: "Elowen Carrick",
          wording:
            "Use the lens of Salt Roads and Ferry Schedules by Elowen Carrick. First state the book's three core ideas in one line each, then apply them.",
          grounding: null,
        },
        {
          book: "Ferries and Four Paws",
          author: "Gideon Halstead",
          wording:
            "Use the lens of Ferries and Four Paws by Gideon Halstead. First state the book's three core ideas in one line each, then apply them.",
          grounding: "verify kennel rules before departure",
        },
      ]);
      expect(cli.parsed.data?.["archetypeFields"]).toEqual([
        {
          name: "pet_policy",
          means: "Summary of pet access rules for the trip",
          valueType: "text",
          required: false,
          writer: "owner",
          maxLength: 120,
        },
      ]);
      expect(cli.plainRun.stdout).toContain(
        [
          "Cues:",
          "- Next",
          "- Route check (route-detour)",
          "- Pet prep (pet-clash)",
          "- Open loop",
        ].join("\n"),
      );
      expect(cli.plainRun.stdout).toContain(
        [
          "Lenses:",
          "- Salt Roads and Ferry Schedules by Elowen Carrick: Use the lens of Salt Roads and Ferry Schedules by Elowen Carrick. First state the book's three core ideas in one line each, then apply them.",
          "- Ferries and Four Paws by Gideon Halstead (verify kennel rules before departure): Use the lens of Ferries and Four Paws by Gideon Halstead. First state the book's three core ideas in one line each, then apply them.",
        ].join("\n"),
      );
      expect(cli.plainRun.stdout).toContain(
        [
          "Archetype fields:",
          "- pet_policy (text, owner): Summary of pet access rules for the trip",
        ].join("\n"),
      );
    },
    cliTimeout,
  );
});
