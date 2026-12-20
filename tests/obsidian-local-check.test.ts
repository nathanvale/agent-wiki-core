import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { minimumObsidianVersionOracle } from "./support/example-oracles.ts";
import { exitCodeOf } from "./support/fixture-process.ts";
import { expectedSavedViewsOracle } from "./support/obsidian-expected-paths.ts";
import {
  checkFixtureGitDrift,
  checkObsidianVersion,
  compareSavedViewPaths,
  obsidianFixtureFolderEnv,
  obsidianLocalCheckUsage,
  obsidianVaultIdEnv,
  parseSavedViewJsonPaths,
  readObsidianLocalCheckEnv,
} from "./support/obsidian-local-check.ts";
import { git } from "./support/git-fixture.ts";
import { readStringArray } from "./support/json.ts";
import { buildObsidianWiki } from "./support/obsidian-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
import { root, runBunScript, testTimeoutForCommands } from "./support/wiki.ts";

const localCheckScriptPath = join(root, "tests/obsidian-local-check.ts");
const scriptTestTimeout = testTimeoutForCommands(3);

function fakeObsidianBin(scriptBody: string): {
  readonly env: Readonly<Record<string, string>>;
  readonly readCalls: () => readonly (readonly string[])[];
} {
  const binFolder = testFolder("obsidian-local-fake-bin-");
  const logPath = join(binFolder, "calls.jsonl");
  const scriptPath = join(binFolder, "obsidian");
  const source = [
    `#!${process.execPath}`,
    'import { appendFileSync } from "node:fs";',
    `appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(process.argv.slice(2)) + "\\n");`,
    scriptBody,
  ].join("\n");
  writeFileSync(scriptPath, `${source}\n`, "utf8");
  chmodSync(scriptPath, 0o755);

  return {
    env: {
      PATH: `${binFolder}:${process.env["PATH"] ?? ""}`,
    },
    readCalls: () => {
      try {
        const text = readFileSync(logPath, "utf8").trim();
        if (text === "") return [];
        return text
          .split("\n")
          .map((line) => readStringArray(JSON.parse(line), "fake call log"));
      } catch {
        return [];
      }
    },
  };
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

  test("parses saved view JSON outputs and reports missing and unexpected note paths", () => {
    const fromFilePath = parseSavedViewJsonPaths(
      JSON.stringify([
        { "file.path": "wiki/projects/sample-project.md" },
        { "file.path": "wiki/projects/seed-project.md" },
      ]),
      "saved-views/projects.base :: Projects board",
    );
    expect(fromFilePath).toEqual({
      ok: true,
      paths: [
        "wiki/projects/sample-project.md",
        "wiki/projects/seed-project.md",
      ],
    });

    const fromWikilink = parseSavedViewJsonPaths(
      JSON.stringify([
        { Research: "[[wiki/research/r1.md|R1]]" },
        { Research: "[[wiki/research/r2.md]]" },
      ]),
      "saved-views/research.base :: By variant",
    );
    expect(fromWikilink).toEqual({
      ok: true,
      paths: ["wiki/research/r1.md", "wiki/research/r2.md"],
    });

    const badJson = parseSavedViewJsonPaths("{not json", "probe");
    expect(badJson.ok).toBe(false);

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

  test("expected-paths oracle covers every view in every saved view file including By variant and Projects board", () => {
    const specs = expectedSavedViewsOracle("2026-12-20");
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
    ]);
    expect(byKey.get("saved-views/research.base :: Current answers")).toEqual([
      "wiki/research/r1.md",
      "wiki/research/r2.md",
      "wiki/research/r4.md",
    ]);
    expect(byKey.get("saved-views/research.base :: Superseded")).toEqual([
      "wiki/research/r3.md",
    ]);
    expect(
      byKey.get(
        "saved-views/research.base :: Holiday research older than 30 days",
      ),
    ).toEqual(["wiki/research/r2.md"]);
    expect(specs.length).toBe(10);
  });

  test("reports git status drift naming every changed file", () => {
    expect(checkFixtureGitDrift("")).toEqual({ ok: true });

    const drift = checkFixtureGitDrift(
      " M .obsidian/core-plugins.json\n?? .obsidian/extra.json\nR  old.md -> new.md\n",
    );
    expect(drift.ok).toBe(false);
    if (!drift.ok) {
      expect(drift.changedFiles).toEqual([
        ".obsidian/core-plugins.json",
        ".obsidian/extra.json",
        "new.md",
      ]);
      expect(drift.message).toContain(".obsidian/core-plugins.json");
      expect(drift.message).toContain(".obsidian/extra.json");
      expect(drift.message).toContain("new.md");
      expect(drift.repair).toContain("maintain-agent-wiki-core");
    }
  });

  test("requires both environment variables and prints fixture setup instructions when missing", () => {
    const usage = obsidianLocalCheckUsage();
    expect(usage).toContain(obsidianVaultIdEnv);
    expect(usage).toContain(obsidianFixtureFolderEnv);
    expect(usage).toContain("bun tests/support/obsidian-wiki.ts");
    expect(usage).toContain("check:obsidian");

    const missingBoth = readObsidianLocalCheckEnv({});
    expect(missingBoth.ok).toBe(false);

    const missingFolder = readObsidianLocalCheckEnv({
      [obsidianVaultIdEnv]: "fixture-vault",
    });
    expect(missingFolder.ok).toBe(false);

    const present = readObsidianLocalCheckEnv({
      [obsidianVaultIdEnv]: "fixture-vault",
      [obsidianFixtureFolderEnv]: "fixture-wiki",
    });
    expect(present).toEqual({
      ok: true,
      vaultId: "fixture-vault",
      fixtureFolder: "fixture-wiki",
    });
  });
});

describe("obsidian local check script", () => {
  test(
    "stops with setup instructions when environment variables are missing",
    () => {
      const run = runBunScript(localCheckScriptPath, [], {
        envOverrides: {
          [obsidianVaultIdEnv]: undefined,
          [obsidianFixtureFolderEnv]: undefined,
        },
        timeoutMilliseconds: scriptTestTimeout,
      });

      expect(
        exitCodeOf(run, "local check missing env"),
        `${run.stderr}${run.stdout}`,
      ).toBe(1);
      expect(run.stderr).toContain(obsidianVaultIdEnv);
      expect(run.stderr).toContain(obsidianFixtureFolderEnv);
      expect(run.stderr).toContain("bun tests/support/obsidian-wiki.ts");
    },
    scriptTestTimeout,
  );

  test(
    "passes end-to-end against a real fixture wiki with a fake obsidian binary and fails on git drift",
    () => {
      const fixtureFolder = testFolder("obsidian-local-e2e-");
      buildObsidianWiki(fixtureFolder);
      git(fixtureFolder, "init", "--quiet", "--initial-branch=main");
      git(fixtureFolder, "add", "--all");
      git(fixtureFolder, "commit", "--quiet", "-m", "Initialize fixture");

      const today = new Date().toISOString().slice(0, 10);
      const oracleRows = Object.fromEntries(
        expectedSavedViewsOracle(today).map((spec) => [
          `${spec.savedViewPath}::${spec.viewName}`,
          spec.expectedPaths.map((path) => ({ "file.path": path })),
        ]),
      );

      const fake = fakeObsidianBin(`
const args = process.argv.slice(2);
const rowsByView = ${JSON.stringify(oracleRows)};
if (args[1] === "vault" && args[2] === "info=path") {
  process.stdout.write(${JSON.stringify(`${fixtureFolder}\n`)});
} else if (args[1] === "version") {
  process.stdout.write("1.15.1\\n");
} else if (args[1] === "base:query") {
  const pathArg = (args.find((a) => a.startsWith("path=")) ?? "").slice(5);
  const viewArg = (args.find((a) => a.startsWith("view=")) ?? "").slice(5);
  const rows = rowsByView[pathArg + "::" + viewArg];
  if (rows === undefined) {
    process.stderr.write("unknown view: " + pathArg + "::" + viewArg);
    process.exitCode = 1;
  } else {
    process.stdout.write(JSON.stringify(rows) + "\\n");
  }
} else {
  process.stderr.write("unexpected args: " + args.join(" "));
  process.exitCode = 1;
}
`);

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
      expect(passRun.stdout).toContain("vault-guard");
      expect(passRun.stdout).toContain("version");
      expect(passRun.stdout).toContain("saved-views");
      expect(passRun.stdout).toContain("git-status");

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
      expect(driftRun.stderr).toContain(".obsidian/core-plugins.json");
    },
    scriptTestTimeout,
  );

  test(
    "stops at the vault guard before any other call when given another vault",
    () => {
      const fixtureFolder = testFolder("obsidian-local-guard-expected-");
      const otherVaultFolder = testFolder("obsidian-local-guard-other-");
      const fake = fakeObsidianBin(
        `process.stdout.write(${JSON.stringify(`${otherVaultFolder}\n`)});`,
      );

      const run = runBunScript(localCheckScriptPath, [], {
        envOverrides: {
          ...fake.env,
          [obsidianVaultIdEnv]: "other-vault",
          [obsidianFixtureFolderEnv]: fixtureFolder,
        },
        timeoutMilliseconds: scriptTestTimeout,
      });
      expect(
        exitCodeOf(run, "local check wrong vault"),
        `${run.stderr}${run.stdout}`,
      ).toBe(1);
      expect(run.stderr).toContain("vault-guard");
      expect(fake.readCalls()).toEqual([
        ["vault=other-vault", "vault", "info=path"],
      ]);
    },
    scriptTestTimeout,
  );
});
