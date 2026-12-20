import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { exitCodeOf } from "./support/fixture-process.ts";
import { git } from "./support/git-fixture.ts";
import { expectedSavedViewsOracle } from "./support/obsidian-expected-paths.ts";
import {
  capturedSavedViewRows,
  obsidianCliFixture,
  obsidianLocalCheckFixture,
} from "./support/obsidian-cli-fixture.ts";
import {
  checkFixtureGitDrift,
  formatLocalIsoDate,
  obsidianFixtureFolderEnv,
  obsidianVaultIdEnv,
} from "./support/obsidian-local-check.ts";
import { buildObsidianWiki } from "./support/obsidian-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
import { root, runBunScript, testTimeoutForCommands } from "./support/wiki.ts";
import {
  numberedSteps,
  readSkill,
  sectionLinesUnderHeading,
} from "./support/wiki-skill.ts";

const localCheckScriptPath = join(root, "tests/obsidian-local-check.ts");
const maintainerSkillPath = join(
  root,
  ".agents/skills/maintain-agent-wiki-core/SKILL.md",
);
const expectedRefreshHeading = "Obsidian version refresh";
const scriptTestTimeout = testTimeoutForCommands(14);

function buildCommittedFixture(prefix: string): string {
  const fixtureFolder = testFolder(prefix);
  buildObsidianWiki(fixtureFolder);
  git(fixtureFolder, "init", "--quiet", "--initial-branch=main");
  git(fixtureFolder, "add", "--all");
  git(fixtureFolder, "commit", "--quiet", "-m", "Initialize fixture");
  return fixtureFolder;
}

describe("obsidian local check script", () => {
  test(
    "stops with setup instructions when environment variables are missing",
    () => {
      const run = runBunScript(localCheckScriptPath, [], {
        envOverrides: {
          [obsidianVaultIdEnv]: undefined,
          [obsidianFixtureFolderEnv]: undefined,
        },
        timeoutMilliseconds: testTimeoutForCommands(1),
      });

      expect(
        exitCodeOf(run, "local check missing env"),
        `${run.stderr}${run.stdout}`,
      ).toBe(1);
      expect(run.stderr).toContain(obsidianVaultIdEnv);
      expect(run.stderr).toContain(obsidianFixtureFolderEnv);
      expect(run.stderr).toContain("bun tests/support/obsidian-wiki.ts");
    },
    testTimeoutForCommands(1),
  );

  test(
    "prints the four [PASS] steps in order against a real fixture wiki and fails on git drift",
    () => {
      const fixtureFolder = buildCommittedFixture("obsidian-local-script-e2e-");
      const today = formatLocalIsoDate(new Date());
      const specs = expectedSavedViewsOracle(today);
      const rowsByView = Object.fromEntries(
        specs.map((spec) => [
          `${spec.savedViewPath}::${spec.viewName}`,
          capturedSavedViewRows(spec.expectedPaths),
        ]),
      );

      const fake = obsidianLocalCheckFixture({
        vaultPath: fixtureFolder,
        rowsByView,
      });

      const passRun = runBunScript(localCheckScriptPath, [], {
        envOverrides: {
          ...fake.env,
          [obsidianVaultIdEnv]: "fixture-vault",
          [obsidianFixtureFolderEnv]: fixtureFolder,
        },
        timeoutMilliseconds: scriptTestTimeout,
      });
      expect(
        exitCodeOf(passRun, "local check pass"),
        `${passRun.stderr}${passRun.stdout}`,
      ).toBe(0);
      const passLines = passRun.stdout.trim().split("\n");
      expect(passLines).toHaveLength(4);
      expect(passLines[0]).toMatch(/^\[PASS\] vault-guard:/);
      expect(passLines[1]).toMatch(/^\[PASS\] version:/);
      expect(passLines[2]).toMatch(/^\[PASS\] saved-views:/);
      expect(passLines[3]).toMatch(/^\[PASS\] git-status:/);

      writeFileSync(
        join(fixtureFolder, ".obsidian/core-plugins.json"),
        '{"changed":true}\n',
        "utf8",
      );

      const driftRun = runBunScript(localCheckScriptPath, [], {
        envOverrides: {
          ...fake.env,
          [obsidianVaultIdEnv]: "fixture-vault",
          [obsidianFixtureFolderEnv]: fixtureFolder,
        },
        timeoutMilliseconds: scriptTestTimeout,
      });
      expect(
        exitCodeOf(driftRun, "local check drift"),
        `${driftRun.stderr}${driftRun.stdout}`,
      ).toBe(1);
      expect(driftRun.stderr).toContain("[FAIL] git-status");
      expect(driftRun.stderr).toContain(".obsidian/core-plugins.json");
      expect(driftRun.stderr).toContain(`"${expectedRefreshHeading}"`);
    },
    scriptTestTimeout,
  );

  test(
    "exits 1 with [FAIL] version and makes no base:query call when Obsidian is 1.14.9",
    () => {
      const fixtureFolder = buildCommittedFixture("obsidian-local-old-ver-");
      const fake = obsidianLocalCheckFixture({
        vaultPath: fixtureFolder,
        version: "1.14.9",
        rowsByView: {},
      });

      const run = runBunScript(localCheckScriptPath, [], {
        envOverrides: {
          ...fake.env,
          [obsidianVaultIdEnv]: "fixture-vault",
          [obsidianFixtureFolderEnv]: fixtureFolder,
        },
        timeoutMilliseconds: testTimeoutForCommands(3),
      });

      expect(
        exitCodeOf(run, "local check old version"),
        `${run.stderr}${run.stdout}`,
      ).toBe(1);
      expect(run.stderr).toContain("[FAIL] version");
      expect(run.stderr).toContain("1.14.9");
      const calls = fake.readCalls();
      expect(calls).toEqual([
        ["vault=fixture-vault", "vault", "info=path"],
        ["vault=fixture-vault", "version"],
      ]);
      expect(calls.some((call) => call[1] === "base:query")).toBe(false);
    },
    testTimeoutForCommands(3),
  );

  test(
    "exits 1 with [FAIL] saved-views naming the view and extra path when By variant returns an extra path",
    () => {
      const fixtureFolder = buildCommittedFixture("obsidian-local-bad-view-");
      const today = formatLocalIsoDate(new Date());
      const specs = expectedSavedViewsOracle(today);
      const extraPath = "wiki/research/extra-note.md";
      const targetKey = "saved-views/research.base::By variant";
      const rowsByView = Object.fromEntries(
        specs.map((spec) => {
          const key = `${spec.savedViewPath}::${spec.viewName}`;
          const paths =
            key === targetKey
              ? [...spec.expectedPaths, extraPath]
              : spec.expectedPaths;
          return [key, capturedSavedViewRows(paths)];
        }),
      );

      const fake = obsidianLocalCheckFixture({
        vaultPath: fixtureFolder,
        rowsByView,
      });

      const run = runBunScript(localCheckScriptPath, [], {
        envOverrides: {
          ...fake.env,
          [obsidianVaultIdEnv]: "fixture-vault",
          [obsidianFixtureFolderEnv]: fixtureFolder,
        },
        timeoutMilliseconds: scriptTestTimeout,
      });

      expect(
        exitCodeOf(run, "local check saved-view mismatch"),
        `${run.stderr}${run.stdout}`,
      ).toBe(1);
      expect(run.stderr).toContain("[FAIL] saved-views");
      expect(run.stderr).toContain("saved-views/research.base :: By variant");
      expect(run.stderr).toContain(extraPath);

      const baseQueryCalls = fake
        .readCalls()
        .filter((call) => call[1] === "base:query");
      expect(baseQueryCalls).toHaveLength(specs.length);
      for (const call of baseQueryCalls) {
        expect(call[0]).toBe("vault=fixture-vault");
      }
    },
    scriptTestTimeout,
  );

  test(
    "stops at the vault guard before any other call when given another vault",
    () => {
      const fixtureFolder = testFolder("obsidian-local-guard-expected-");
      const otherVaultFolder = testFolder("obsidian-local-guard-other-");
      const fake = obsidianCliFixture(
        `process.stdout.write(${JSON.stringify(`${otherVaultFolder}\n`)});`,
      );

      const run = runBunScript(localCheckScriptPath, [], {
        envOverrides: {
          ...fake.env,
          [obsidianVaultIdEnv]: "other-vault",
          [obsidianFixtureFolderEnv]: fixtureFolder,
        },
        timeoutMilliseconds: testTimeoutForCommands(2),
      });
      expect(
        exitCodeOf(run, "local check wrong vault"),
        `${run.stderr}${run.stdout}`,
      ).toBe(1);
      expect(run.stderr).toContain("[FAIL] vault-guard");
      expect(fake.readCalls()).toEqual([
        ["vault=other-vault", "vault", "info=path"],
      ]);
    },
    testTimeoutForCommands(2),
  );

  test("git status repair text points pinned and non-pinned paths at the Obsidian version refresh heading without an unconditional copy instruction", () => {
    const changedPathPartitions = [
      ".obsidian/core-plugins.json",
      "saved-views/research.base",
    ];
    for (const changedPath of changedPathPartitions) {
      const outcome = checkFixtureGitDrift(` M ${changedPath}\0`);
      expect(outcome.ok, changedPath).toBe(false);
      if (!outcome.ok) {
        expect(outcome.repair, changedPath).toContain(
          ".agents/skills/maintain-agent-wiki-core/SKILL.md",
        );
        expect(outcome.repair, changedPath).toContain(
          `"${expectedRefreshHeading}"`,
        );
        expect(outcome.repair, changedPath).toMatch(
          /copy\s+a\s+pinned\s+file/i,
        );
        expect(outcome.repair, changedPath).toContain("report");
        expect(outcome.repair, changedPath).not.toContain(
          "copy Obsidian's written bytes into examples/",
        );
      }
    }
  });

  test("Obsidian version refresh section in the maintainer skill covers pinned oracles, non-pinned reporting, and the full click-through with fixture restore", () => {
    const skill = readSkill(maintainerSkillPath);
    const sectionLines = sectionLinesUnderHeading(
      skill.body,
      `## ${expectedRefreshHeading}`,
    );
    const sectionText = sectionLines.join("\n");
    const steps = numberedSteps(sectionText);

    expect(steps).toHaveLength(4);
    expect(sectionText).toContain("check:obsidian");
    expect(sectionText).toContain("click-through");
    expect(sectionText.toLowerCase()).not.toContain("drift");

    const step3Index = sectionLines.findIndex((line) => /^3\.\s+/.test(line));
    const step4Index = sectionLines.findIndex((line) => /^4\.\s+/.test(line));
    expect(step3Index).toBeGreaterThanOrEqual(0);
    expect(step4Index).toBeGreaterThan(step3Index);

    const step3Block = sectionLines.slice(step3Index, step4Index).join("\n");
    expect(step3Block).toMatch(
      /core-plugins\.json.*expectedCorePluginsOracle.*tests\/support\/example-oracles\.ts/,
    );
    expect(step3Block).toMatch(
      /appearance\.json.*expectedAppearanceSettingsOracle.*tests\/support\/obsidian-snippets\.ts/,
    );
    expect(step3Block).toContain("report");
    expect(step3Block).toContain("do not copy");

    const step4Lines = sectionLines.slice(step4Index);
    const step4Block = step4Lines.join("\n");
    const requiredStep4Terms = [
      "Projects board",
      "status",
      "By variant",
      "New",
      "plus button",
      "skills/wiki/references/obsidian-and-views.md",
      "Saved views",
      "Restore the fixture",
      "checkout -- .",
      "clean -n",
      "Untitled.md",
      "src/",
      "wiki/",
      "snippet:disable",
      "snippet:enable",
    ];
    for (const term of requiredStep4Terms) {
      expect(step4Block, term).toContain(term);
    }
    expect(step4Block).toMatch(/snippets:enabled[^\n]*reads/);
    expect(step4Block).not.toMatch(/clean\s+-[^\s]*f/);

    const plusButtonLineIndex = step4Lines.findIndex((line) =>
      line.includes("plus button"),
    );
    const restoreLineIndex = step4Lines.findIndex((line) =>
      line.includes("Restore the fixture"),
    );
    const fileListLineIndex = step4Lines.findIndex((line) =>
      line.includes("src/"),
    );
    const snippetLineIndex = step4Lines.findIndex((line) =>
      line.includes("snippet:disable"),
    );
    expect(restoreLineIndex).toBeGreaterThan(plusButtonLineIndex);
    expect(fileListLineIndex).toBeGreaterThan(restoreLineIndex);
    expect(snippetLineIndex).toBeGreaterThan(restoreLineIndex);
  });
});
