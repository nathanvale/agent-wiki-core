import { describe, expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mountPointOf } from "./support/agent-guard.ts";
import { seededRandom } from "./support/block-marker-notes.ts";
import {
  gitFixture,
  gitFixtureEnv,
  runGitCommand,
} from "./support/git-fixture.ts";
import { runRumdl } from "./support/note-check.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  runBunEvalAsync,
  runBunScript,
  spawnCoreCliPlain,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const valueAlphabet = ["a", "z", "0", "9", "-", "_"] as const;

function generatedEnvCases(count: number): readonly {
  readonly value: string | undefined;
  readonly exitCode: number;
}[] {
  const random = seededRandom(242);
  return Array.from({ length: count }, (_, index) => {
    const exitCode = index % 4;
    if (index === 0) return { value: undefined, exitCode };
    const length = 3 + Math.floor(random() * 6);
    const value = Array.from(
      { length },
      () => valueAlphabet[Math.floor(random() * valueAlphabet.length)] ?? "a",
    ).join("");
    return { value, exitCode };
  });
}

describe("test support process helpers", () => {
  test("mountPointOf returns the absolute mount point for any existing folder", () => {
    const folder = testFolder("mount-point-");
    try {
      const mountPoint = mountPointOf(folder);
      expect(mountPoint.startsWith("/")).toBe(true);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test(
    "generated environment overrides and exit codes round-trip across script, eval, git, rumdl and core CLI helpers",
    async () => {
      const folder = testFolder("process-helpers-");
      const repo = gitFixture("process-helpers-git-");
      try {
        const probeScript = join(folder, "probe.ts");
        writeFileSync(
          probeScript,
          [
            'const value = process.env["PROBE_VALUE"] ?? "<unset>";',
            'const exitCode = Number(process.argv[2] ?? "0");',
            "process.stdout.write(`${value}\\n`);",
            "process.exit(exitCode);",
          ].join("\n"),
        );

        for (const item of generatedEnvCases(4)) {
          const scriptRun = runBunScript(probeScript, [String(item.exitCode)], {
            envOverrides: { PROBE_VALUE: item.value },
          });
          expect(scriptRun.exitedDueToTimeout).toBe(false);
          expect(scriptRun.exitCode).toBe(item.exitCode);
          expect(scriptRun.stdout.trim()).toBe(item.value ?? "<unset>");
        }

        const evalRun = await runBunEvalAsync(
          'process.stdout.write(process.env["EVAL_MARKER"] ?? ""); process.exit(7);',
          { extraEnv: { EVAL_MARKER: "ok-eval" } },
        );
        expect(evalRun.signalCode).toBeNull();
        expect(evalRun.exitCode).toBe(7);
        expect(evalRun.stdout).toBe("ok-eval");

        const gitRun = runGitCommand(repo, ["status", "--short"], {
          env: gitFixtureEnv({ omitGitPrefix: true }),
        });
        expect(gitRun.exitCode).toBe(0);
        expect(gitRun.stdout).toBe("");

        const rumdlRun = runRumdl(["--version"]);
        expect(rumdlRun.exitCode).toBe(0);
        expect(rumdlRun.stdout).toContain("rumdl");

        const cliRun = spawnCoreCliPlain(["status", "--json"]);
        expect(cliRun.exitCode).toBe(0);
        expect(cliRun.stderr).toBe("");
      } finally {
        rmSync(folder, { recursive: true, force: true });
        rmSync(repo, { recursive: true, force: true });
      }
    },
    testTimeoutForCommands(8),
  );
});
