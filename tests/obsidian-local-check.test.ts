import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseNote } from "../src/shared/markdown-sections.ts";
import { minimumObsidianVersionOracle } from "./support/example-oracles.ts";
import { collectFilesRecursively, compareCodeUnits } from "./support/files.ts";
import { git } from "./support/git-fixture.ts";
import {
  expectedSavedViewsOracle,
  fixtureProjectPathsOracle,
  fixtureResearchNotesOracle,
} from "./support/obsidian-expected-paths.ts";
import {
  capturedSavedViewRows,
  obsidianLocalCheckFixture,
} from "./support/obsidian-cli-fixture.ts";
import {
  checkFixtureGitDrift,
  checkObsidianVersion,
  compareSavedViewPaths,
  formatLocalIsoDate,
  formatObsidianLocalCheckReport,
  obsidianFixtureFolderEnv,
  obsidianLocalCheckUsage,
  obsidianVaultIdEnv,
  parseSavedViewJsonPaths,
  readObsidianLocalCheckEnv,
  runObsidianLocalCheck,
} from "./support/obsidian-local-check.ts";
import {
  parseSavedView,
  savedViewsDir,
  viewNamesOf,
} from "./support/obsidian-saved-views.ts";
import { buildObsidianWiki } from "./support/obsidian-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const fixedTodayIsoDate = "2026-12-20";
const fixtureWikiDir = join(root, "tests/fixtures/obsidian-wiki/wiki");

function buildCommittedFixture(prefix: string): string {
  const fixtureFolder = testFolder(prefix);
  buildObsidianWiki(fixtureFolder);
  git(fixtureFolder, "init", "--quiet", "--initial-branch=main");
  git(fixtureFolder, "add", "--all");
  git(fixtureFolder, "commit", "--quiet", "-m", "Initialize fixture");
  return fixtureFolder;
}

describe("obsidian local check pure rules", () => {
  test("compares Obsidian versions numerically by part against minimumObsidianVersionOracle", () => {
    expect(checkObsidianVersion(minimumObsidianVersionOracle)).toEqual({
      ok: true,
      version: minimumObsidianVersionOracle,
    });
    expect(checkObsidianVersion("1.15.1 (installer 1.8.10)")).toEqual({
      ok: true,
      version: "1.15.1",
    });
    expect(checkObsidianVersion("2.0.0")).toEqual({
      ok: true,
      version: "2.0.0",
    });
    expect(checkObsidianVersion("1.15.10")).toEqual({
      ok: true,
      version: "1.15.10",
    });

    const olderMinor = checkObsidianVersion("1.14.9");
    expect(olderMinor.ok).toBe(false);

    const singleDigitMinor = checkObsidianVersion("1.9.0");
    expect(singleDigitMinor.ok).toBe(false);
    if (!singleDigitMinor.ok) {
      expect(singleDigitMinor.message).toContain("1.9.0");
      expect(singleDigitMinor.message).toContain(minimumObsidianVersionOracle);
      expect(singleDigitMinor.repair).toContain(minimumObsidianVersionOracle);
    }

    const malformed = checkObsidianVersion("not-a-version");
    expect(malformed.ok).toBe(false);
  });

  test("formats local calendar date without shifting to UTC", () => {
    const localDate = new Date(2026, 11, 20, 0, 15, 0);
    expect(formatLocalIsoDate(localDate)).toBe("2026-12-20");
    const earlyMonth = new Date(2026, 0, 5, 23, 45, 0);
    expect(formatLocalIsoDate(earlyMonth)).toBe("2026-01-05");
  });

  test("parses captured base:query JSON shape only and refuses unknown shapes and Error: text by name", () => {
    const capturedProjects = parseSavedViewJsonPaths(
      JSON.stringify([
        {
          path: "wiki/projects/closed-project.md",
          Project: "[[wiki/projects/closed-project.md|Closed Project]]",
          Summary: "Finished project.",
          Updated: "2026-10-30",
        },
        {
          path: "wiki/projects/sample-project.md",
          Project: "[[wiki/projects/sample-project.md|Sample Project]]",
          Summary: "Reference project.",
          Updated: "2026-11-15",
        },
      ]),
      "saved-views/projects.base :: Projects board",
    );
    expect(capturedProjects).toEqual({
      ok: true,
      paths: [
        "wiki/projects/closed-project.md",
        "wiki/projects/sample-project.md",
      ],
    });

    const emptyView = parseSavedViewJsonPaths(
      "[]",
      "saved-views/research-about-this.base :: Research about this note",
    );
    expect(emptyView).toEqual({ ok: true, paths: [] });

    const errorReply = parseSavedViewJsonPaths(
      "Error: View not found: No such view\nAvailable views: Projects board\n",
      "saved-views/projects.base :: No such view",
    );
    expect(errorReply.ok).toBe(false);
    if (!errorReply.ok) {
      expect(errorReply.message).toContain(
        "saved-views/projects.base :: No such view",
      );
      expect(errorReply.message).toContain("Error: View not found");
      expect(errorReply.message).toContain("Repair:");
    }

    const legacyEnvelope = parseSavedViewJsonPaths(
      JSON.stringify({ rows: [{ path: "wiki/research/r1.md" }] }),
      "saved-views/research.base :: By variant",
    );
    expect(legacyEnvelope.ok).toBe(false);
    if (!legacyEnvelope.ok) {
      expect(legacyEnvelope.message).toContain("object");
    }

    const legacyFilePathKey = parseSavedViewJsonPaths(
      JSON.stringify([{ "file.path": "wiki/projects/sample-project.md" }]),
      "saved-views/projects.base :: Projects board",
    );
    expect(legacyFilePathKey.ok).toBe(false);
    if (!legacyFilePathKey.ok) {
      expect(legacyFilePathKey.message).toContain('"path"');
    }

    const wikilinkOnlyRow = parseSavedViewJsonPaths(
      JSON.stringify([{ Research: "[[wiki/research/r1.md|R1]]" }]),
      "saved-views/research.base :: By variant",
    );
    expect(wikilinkOnlyRow.ok).toBe(false);

    const stringElement = parseSavedViewJsonPaths(
      JSON.stringify(["wiki/research/r1.md"]),
      "saved-views/research.base :: By variant",
    );
    expect(stringElement.ok).toBe(false);
    if (!stringElement.ok) {
      expect(stringElement.message).toContain("string");
    }

    const blankPath = parseSavedViewJsonPaths(
      JSON.stringify([{ path: "   " }]),
      "saved-views/research.base :: By variant",
    );
    expect(blankPath.ok).toBe(false);

    const badJson = parseSavedViewJsonPaths("{not json", "probe");
    expect(badJson.ok).toBe(false);
  });

  test("compares saved view paths and reports missing and unexpected note paths", () => {
    const exact = compareSavedViewPaths(
      ["wiki/research/r2.md", "wiki/research/r1.md"],
      ["wiki/research/r1.md", "wiki/research/r2.md"],
      "saved-views/research.base :: By variant",
    );
    expect(exact).toEqual({ ok: true });

    const mismatch = compareSavedViewPaths(
      ["wiki/research/r1.md", "wiki/research/r2.md"],
      ["wiki/research/r1.md", "wiki/research/r3.md"],
      "saved-views/research.base :: By variant",
    );
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.missing).toEqual(["wiki/research/r2.md"]);
      expect(mismatch.unexpected).toEqual(["wiki/research/r3.md"]);
      expect(mismatch.message).toContain("wiki/research/r2.md");
      expect(mismatch.message).toContain("wiki/research/r3.md");
    }
  });

  test("expected-paths oracle matches every view name in examples/saved-views/ in order and every fixture note header", () => {
    const baseFiles = readdirSync(savedViewsDir)
      .filter((name) => name.endsWith(".base"))
      .toSorted(compareCodeUnits);
    const ownerViewKeys: string[] = [];
    for (const fileName of baseFiles) {
      const parsed = parseSavedView(fileName);
      for (const viewName of viewNamesOf(parsed, fileName)) {
        ownerViewKeys.push(`saved-views/${fileName} :: ${viewName}`);
      }
    }

    const specs = expectedSavedViewsOracle(fixedTodayIsoDate);
    const oracleViewKeys = specs.map(
      (spec) => `${spec.savedViewPath} :: ${spec.viewName}`,
    );
    expect(oracleViewKeys).toEqual(ownerViewKeys);

    const fixtureProjectPaths = collectFilesRecursively(
      join(fixtureWikiDir, "projects"),
    )
      .filter((file) => file.endsWith(".md"))
      .map((file) => `wiki/projects/${file}`)
      .toSorted(compareCodeUnits);
    expect([...fixtureProjectPathsOracle].toSorted(compareCodeUnits)).toEqual(
      fixtureProjectPaths,
    );

    const fixtureResearchFiles = collectFilesRecursively(
      join(fixtureWikiDir, "research"),
    )
      .filter((file) => file.endsWith(".md"))
      .toSorted(compareCodeUnits);
    const fixtureResearchFromHeaders = fixtureResearchFiles.map((file) => {
      const relativePath = `wiki/research/${file}`;
      const text = readFileSync(join(fixtureWikiDir, "research", file), "utf8");
      const note = parseNote(relativePath, text);
      return {
        path: relativePath,
        created: note.created ?? "",
        variant: note.variant ?? "",
        replacedBy: note.replacedBy,
      };
    });
    expect(fixtureResearchNotesOracle).toEqual(fixtureResearchFromHeaders);

    const byKey = new Map(
      specs.map((spec) => [
        `${spec.savedViewPath} :: ${spec.viewName}`,
        spec.expectedPaths,
      ]),
    );
    expect(byKey.get("saved-views/projects.base :: Projects board")).toEqual([
      "wiki/projects/closed-project.md",
      "wiki/projects/sample-project.md",
      "wiki/projects/seed-project.md",
    ]);
    expect(byKey.get("saved-views/research.base :: By variant")).toEqual([
      "wiki/research/r1.md",
      "wiki/research/r2.md",
      "wiki/research/r3.md",
      "wiki/research/r4.md",
      "wiki/research/replaced-research-earlier.md",
      "wiki/research/replaced-research-stale.md",
    ]);
    expect(byKey.get("saved-views/research.base :: Current answers")).toEqual([
      "wiki/research/r1.md",
      "wiki/research/r2.md",
      "wiki/research/r4.md",
    ]);
    expect(byKey.get("saved-views/research.base :: Superseded")).toEqual([
      "wiki/research/r3.md",
      "wiki/research/replaced-research-earlier.md",
      "wiki/research/replaced-research-stale.md",
    ]);
    expect(
      byKey.get(
        "saved-views/research.base :: Holiday research older than 30 days",
      ),
    ).toEqual(["wiki/research/r2.md"]);
    expect(
      byKey.get(
        "saved-views/research.base :: Product research older than a year",
      ),
    ).toEqual([]);
  });

  test("reports git status -z drift naming every changed file including files inside a new folder", () => {
    expect(checkFixtureGitDrift("")).toEqual({ ok: true });

    const porcelainZero = [
      " M .obsidian/core-plugins.json",
      "?? .obsidian/plugins/alpha.json",
      "?? .obsidian/plugins/beta.json",
      "R  new name.md",
      "old name.md",
      "",
    ].join("\0");

    const drift = checkFixtureGitDrift(porcelainZero);
    expect(drift.ok).toBe(false);
    if (!drift.ok) {
      expect(drift.changedFiles).toEqual([
        ".obsidian/core-plugins.json",
        ".obsidian/plugins/alpha.json",
        ".obsidian/plugins/beta.json",
        "new name.md",
      ]);
      expect(drift.message).toContain(".obsidian/core-plugins.json");
      expect(drift.message).toContain(".obsidian/plugins/alpha.json");
      expect(drift.message).toContain(".obsidian/plugins/beta.json");
      expect(drift.message).toContain("new name.md");
      expect(drift.repair).toContain("maintain-agent-wiki-core");
    }
  });

  test("requires both environment variables and prints fixture setup instructions when missing", () => {
    const usage = obsidianLocalCheckUsage();
    expect(usage).toContain(obsidianVaultIdEnv);
    expect(usage).toContain(obsidianFixtureFolderEnv);
    expect(usage).toContain("bun tests/support/obsidian-wiki.ts");
    expect(usage).toContain("check:obsidian");

    expect(readObsidianLocalCheckEnv({}).ok).toBe(false);
    expect(
      readObsidianLocalCheckEnv({ [obsidianVaultIdEnv]: "fixture-vault" }).ok,
    ).toBe(false);
    expect(
      readObsidianLocalCheckEnv({
        [obsidianVaultIdEnv]: "fixture-vault",
        [obsidianFixtureFolderEnv]: "fixture-wiki",
      }),
    ).toEqual({
      ok: true,
      vaultId: "fixture-vault",
      fixtureFolder: "fixture-wiki",
    });
  });
});

describe("runObsidianLocalCheck end-to-end", () => {
  test(
    "fails saved-views when a view returns an extra path and logs one base:query per oracle view",
    () => {
      const fixtureFolder = buildCommittedFixture("obsidian-local-mismatch-");
      const specs = expectedSavedViewsOracle(fixedTodayIsoDate);
      const extraPath = "wiki/research/unexpected-extra.md";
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

      const report = runObsidianLocalCheck({
        vaultId: "fixture-vault",
        fixtureFolder,
        todayIsoDate: fixedTodayIsoDate,
        env: fake.env,
      });

      expect(report.ok).toBe(false);
      const formatted = formatObsidianLocalCheckReport(report);
      expect(formatted).toContain("[FAIL] saved-views");
      expect(formatted).toContain("saved-views/research.base :: By variant");
      expect(formatted).toContain(extraPath);

      const baseQueryCalls = fake
        .readCalls()
        .filter((call) => call[1] === "base:query");
      expect(baseQueryCalls).toHaveLength(specs.length);
      for (const call of baseQueryCalls) {
        expect(call[0]).toBe("vault=fixture-vault");
      }
    },
    testTimeoutForCommands(14),
  );

  test(
    "names both files inside a new untracked folder in git-status drift",
    () => {
      const fixtureFolder = buildCommittedFixture("obsidian-local-new-folder-");
      const newFolder = join(fixtureFolder, ".obsidian", "new-dir");
      mkdirSync(newFolder, { recursive: true });
      writeFileSync(join(newFolder, "first.json"), "{}\n", "utf8");
      writeFileSync(join(newFolder, "second.json"), "{}\n", "utf8");

      const specs = expectedSavedViewsOracle(fixedTodayIsoDate);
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

      const report = runObsidianLocalCheck({
        vaultId: "fixture-vault",
        fixtureFolder,
        todayIsoDate: fixedTodayIsoDate,
        env: fake.env,
      });
      expect(report.ok).toBe(false);
      const formatted = formatObsidianLocalCheckReport(report);
      expect(formatted).toContain("[FAIL] git-status");
      expect(formatted).toContain(".obsidian/new-dir/first.json");
      expect(formatted).toContain(".obsidian/new-dir/second.json");
    },
    testTimeoutForCommands(14),
  );

  test(
    "turns a signalled git status into [FAIL] git-status with its repair after passed steps and passes injected env to git",
    () => {
      const fixtureFolder = buildCommittedFixture("obsidian-local-git-signal-");
      const specs = expectedSavedViewsOracle(fixedTodayIsoDate);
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

      const fakeGitDir = testFolder("obsidian-fake-git-signal-");
      const fakeGitPath = join(fakeGitDir, "git");
      writeFileSync(
        fakeGitPath,
        `#!${process.execPath}\nprocess.kill(process.pid, "SIGKILL");\n`,
        "utf8",
      );
      chmodSync(fakeGitPath, 0o755);

      const report = runObsidianLocalCheck({
        vaultId: "fixture-vault",
        fixtureFolder,
        todayIsoDate: fixedTodayIsoDate,
        env: {
          ...fake.env,
          PATH: `${fakeGitDir}:${fake.env["PATH"] ?? ""}`,
        },
      });

      expect(report.ok).toBe(false);
      const lines = formatObsidianLocalCheckReport(report).split("\n");
      expect(lines[0]).toMatch(/^\[PASS\] vault-guard:/);
      expect(lines[1]).toMatch(/^\[PASS\] version:/);
      expect(lines[2]).toMatch(/^\[PASS\] saved-views:/);
      expect(lines[3]).toMatch(/^\[FAIL\] git-status:/);
      expect(lines.join("\n")).toContain("Repair:");
    },
    testTimeoutForCommands(14),
  );
});
