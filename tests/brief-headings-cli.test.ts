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
      expect(inProcess.exitCode).toBe(0);
      expect(inProcess.parsed.data?.["notes"]).toBe(3);
      expect(inProcess.parsed.data?.["findings"]).toEqual([]);

      const cli = runBriefHeadingsCliJsonAndPlain({
        args: ["family", "check", "--wiki", wiki],
        stateHome,
        timeoutMilliseconds: cliTimeout,
      });
      expect(cli.jsonRun.exitCode).toBe(0);
      expect(cli.plainRun.exitCode).toBe(0);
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
      expect(monthlyInProcess.exitCode).toBe(0);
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
      expect(monthlyCli.jsonRun.exitCode).toBe(0);
      expect(monthlyCli.plainRun.exitCode).toBe(0);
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
      expect(quarterlyCli.jsonRun.exitCode).toBe(0);
      expect(quarterlyCli.plainRun.exitCode).toBe(0);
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
      expect(inProcessWrong.exitCode).toBe(0);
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
      expect(cliWrong.jsonRun.exitCode).toBe(0);
      expect(cliWrong.plainRun.exitCode).toBe(0);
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
      expect(cliOk.jsonRun.exitCode).toBe(0);
      expect(cliOk.plainRun.exitCode).toBe(0);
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
      expect(inProcessCheck.exitCode).toBe(0);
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
      expect(cliCheck.jsonRun.exitCode).toBe(0);
      expect(cliCheck.plainRun.exitCode).toBe(0);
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
      expect(cliPlan.jsonRun.exitCode).not.toBe(0);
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
      expect(cli.jsonRun.exitCode).toBe(0);
      expect(cli.plainRun.exitCode).toBe(0);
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
});
