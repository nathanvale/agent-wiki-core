import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { captureProcessRun, evidenceShowCli } from "./support/evidence-show.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readRecord } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  root,
  runBunTestAsync,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const missingWiki = join(testFolder("evidence-show-process-run-"), "none");

const processRunCases = [
  {
    label: "help",
    argv: ["evidence", "show", "--help"],
    exitCode: 0,
    stdout: "fixture-wiki.evidence.show (inspect)",
    stderr: "",
  },
  {
    label: "usage refusal",
    argv: [
      "evidence",
      "show",
      "--wiki",
      missingWiki,
      "--record",
      "person_ada",
      "--bogus",
    ],
    exitCode: 2,
    stdout: "",
    stderr: "[USAGE_INVALID_INVOCATION]",
  },
  {
    label: "domain refusal",
    argv: ["evidence", "show", "--wiki", missingWiki, "--record", "person_ada"],
    exitCode: 3,
    stdout: "",
    stderr: "[DOMAIN_PRECONDITION_UNMET]",
  },
] as const;

function repositoryCoverageFiles(): readonly string[] {
  const folder = join(root, ".coverage");
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .toSorted()
    .map((name) => {
      const entry = statSync(join(folder, name));
      return `${name} ${String(entry.size)} ${String(entry.mtimeMs)}`;
    });
}

const everyExitTitle =
  "captureProcessRun returns the exit code of every process run and the test carries on";
const laterTestTitle = "the test after the process runs still runs";

describe("captureProcessRun leaves the test process running (#406)", () => {
  test(
    everyExitTitle,
    async () => {
      for (const each of processRunCases) {
        const cli = evidenceShowCli({ stateHome: newStateHome() });
        const run = await captureProcessRun(cli, each.argv);
        expect(run.exitCode, `${each.label}: ${run.stderr}`).toBe(
          each.exitCode,
        );
        if (each.stdout === "") expect(run.stdout, each.label).toBe("");
        else expect(run.stdout, each.label).toContain(each.stdout);
        if (each.stderr === "") expect(run.stderr, each.label).toBe("");
        else expect(run.stderr, each.label).toContain(each.stderr);
      }
    },
    testTimeoutForCommands(processRunCases.length),
  );

  test(laterTestTitle, () => {
    expect(process.exitCode ?? 0).toBe(0);
  });

  test(
    "a bun test run of the process runs and the later test prints its summary",
    async () => {
      const run = await runBunTestAsync(
        [
          "tests/evidence-show-process-run.test.ts",
          "--test-name-pattern",
          `${everyExitTitle}|${laterTestTitle}`,
        ],
        { timeoutMilliseconds: testTimeoutForCommands(4) },
      );
      expect(run.stderr).toMatch(/^ *2 pass$/m);
      expect(run.stderr).toMatch(/^ *0 fail$/m);
      expect(run.stderr).toContain("Ran 2 tests across 1 file.");
      expect(run).toMatchObject({ kind: "exited", exitCode: 0 });
    },
    testTimeoutForCommands(5),
  );

  test(
    "a nested bun test run writes nothing into the repository's .coverage folder, although bunfig.toml turns coverage on there",
    async () => {
      const repositoryTest = readRecord(
        readRecord(
          Bun.TOML.parse(readFileSync(join(root, "bunfig.toml"), "utf8")),
          "bunfig.toml",
        )["test"],
        "bunfig.toml [test]",
      );
      expect(repositoryTest["coverage"]).toBe(true);
      expect(repositoryTest["coverageDir"]).toBe(".coverage");
      const coverageBefore = repositoryCoverageFiles();

      const run = await runBunTestAsync(
        [
          "tests/evidence-show-process-run.test.ts",
          "--test-name-pattern",
          laterTestTitle,
        ],
        { timeoutMilliseconds: testTimeoutForCommands(2) },
      );
      expect(run, run.stderr).toMatchObject({ kind: "exited", exitCode: 0 });
      expect(
        repositoryCoverageFiles(),
        "the nested run wrote into .coverage; check that runBunTestAsync passes coverageFreeBunTestConfig() as --config",
      ).toEqual(coverageBefore);
    },
    testTimeoutForCommands(3),
  );
});
