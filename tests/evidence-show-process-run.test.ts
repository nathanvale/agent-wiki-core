import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { captureProcessRun, evidenceShowCli } from "./support/evidence-show.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
import { runBunTestAsync, testTimeoutForCommands } from "./support/wiki.ts";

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

const everyExitTitle =
  "captureProcessRun returns the exit code of every process run and the test carries on";
const laterTestTitle = "the test after the process runs still runs";
let returnedLabels: readonly string[] = [];

describe("captureProcessRun leaves the test process running (#406)", () => {
  test(
    everyExitTitle,
    async () => {
      const labels: string[] = [];
      for (const each of processRunCases) {
        const cli = evidenceShowCli({ stateHome: newStateHome() });
        const run = await captureProcessRun(cli, each.argv);
        expect(run.exitCode, each.label).toBe(each.exitCode);
        if (each.stdout === "") expect(run.stdout, each.label).toBe("");
        else expect(run.stdout, each.label).toContain(each.stdout);
        if (each.stderr === "") expect(run.stderr, each.label).toBe("");
        else expect(run.stderr, each.label).toContain(each.stderr);
        labels.push(each.label);
      }
      returnedLabels = labels;
    },
    testTimeoutForCommands(processRunCases.length),
  );

  test(laterTestTitle, () => {
    expect(
      returnedLabels,
      `the labels come from "${everyExitTitle}"; run both tests together`,
    ).toEqual(["help", "usage refusal", "domain refusal"]);
  });

  test(
    "a bun test run of the process runs and the later test prints its summary",
    async () => {
      const run = await runBunTestAsync(
        [
          "tests/evidence-show-process-run.test.ts",
          "--coverage-dir",
          testFolder("evidence-show-process-run-coverage-"),
          "--test-name-pattern",
          `${everyExitTitle}|${laterTestTitle}`,
        ],
        { timeoutMilliseconds: testTimeoutForCommands(4) },
      );
      expect(run.stderr).toMatch(/^ *2 pass$/m);
      expect(run.stderr).toMatch(/^ *0 fail$/m);
      expect(run.stderr).toContain("Ran 2 tests across 1 file.");
      expect(run.exitCode).toBe(0);
    },
    testTimeoutForCommands(5),
  );
});
