import { describe, expect, test } from "bun:test";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mountPointOf } from "./support/agent-guard.ts";
import { coverageFreeBunTestConfigText } from "./support/bun-test-config.ts";
import { seededRandom } from "./support/block-marker-notes.ts";
import { runGitCommand } from "./support/git-command.ts";
import { git, gitFixture } from "./support/git-fixture.ts";
import { exitCodeOf } from "./support/fixture-process.ts";
import { runRumdl } from "./support/note-check.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  runBunEvalAsync,
  runBunScript,
  spawnCliPlain,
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
          expect(scriptRun).toMatchObject({ kind: "exited" });
          expect(
            exitCodeOf(scriptRun, "runBunScript probe"),
            `${scriptRun.stderr}${scriptRun.stdout}`,
          ).toBe(item.exitCode);
          expect(scriptRun.stdout.trim()).toBe(item.value ?? "<unset>");
        }

        const evalRun = await runBunEvalAsync(
          'process.stdout.write(process.env["EVAL_MARKER"] ?? ""); process.exit(7);',
          { extraEnv: { EVAL_MARKER: "ok-eval" } },
        );
        expect(evalRun).toMatchObject({ kind: "exited" });
        expect(
          exitCodeOf(evalRun, "runBunEvalAsync probe"),
          `${evalRun.stderr}${evalRun.stdout}`,
        ).toBe(7);
        expect(evalRun.stdout).toBe("ok-eval");

        const gitRun = runGitCommand(repo, ["status", "--short"], {
          omitGitPrefix: true,
        });
        expect(gitRun.exitCode, gitRun.stderr).toBe(0);
        expect(gitRun.stdout).toBe("");

        const rumdlRun = runRumdl(["--version"]);
        expect(rumdlRun.exitCode, rumdlRun.stderr).toBe(0);
        expect(rumdlRun.stdout).toContain("rumdl");

        const cliRun = spawnCoreCliPlain(["status", "--json"]);
        expect(cliRun.exitCode, `${cliRun.stderr}${cliRun.stdout}`).toBe(0);
        expect(cliRun.stderr).toBe("");
      } finally {
        rmSync(folder, { recursive: true, force: true });
        rmSync(repo, { recursive: true, force: true });
      }
    },
    testTimeoutForCommands(8),
  );

  test("runGitCommand strips caller repository overrides, reapplies read hardening, and keeps caller values", () => {
    const folder = testFolder("git-env-hardening-");
    const repo = gitFixture("git-env-hardening-repo-");
    try {
      const bogusGitDir = join(folder, "missing-git-dir");
      const bogusIndexFile = join(folder, "missing-index");
      const callerEnv = {
        GIT_DIR: bogusGitDir,
        GIT_WORK_TREE: folder,
        GIT_INDEX_FILE: bogusIndexFile,
        GIT_OBJECT_DIRECTORY: join(folder, "missing-objects"),
        GIT_ALTERNATE_OBJECT_DIRECTORIES: join(folder, "missing-alt"),
        GIT_COMMON_DIR: join(folder, "missing-common"),
        GIT_OPTIONAL_LOCKS: "1",
        GIT_NO_LAZY_FETCH: "0",
        GIT_TERMINAL_PROMPT: "1",
        GIT_NO_REPLACE_OBJECTS: "0",
        CUSTOM_GIT_CALLER: "kept",
      };

      const statusRun = runGitCommand(repo, ["status", "--short"], {
        env: callerEnv,
      });
      expect(statusRun.exitCode, statusRun.stderr).toBe(0);
      expect(statusRun.stdout).toBe("");

      const probeRun = runGitCommand(
        repo,
        [
          "-c",
          'alias.probe=!printf "%s|%s|%s|%s|%s|%s|%s\\n" "$GIT_DIR" "$GIT_INDEX_FILE" "$GIT_OPTIONAL_LOCKS" "$GIT_NO_LAZY_FETCH" "$GIT_TERMINAL_PROMPT" "$GIT_NO_REPLACE_OBJECTS" "$CUSTOM_GIT_CALLER"',
          "probe",
        ],
        { env: callerEnv },
      );
      expect(probeRun.exitCode, probeRun.stderr).toBe(0);
      expect(probeRun.stdout.trim()).toBe("||0|1|0|1|kept");
    } finally {
      rmSync(folder, { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
    }
  });

  test("runGitCommand gives git the same fixture settings and identity as the template's git, so a commit made through either reads the same", () => {
    const repo = gitFixture("git-settings-match-");
    try {
      const withoutTime = (ident: string) =>
        ident.replace(/ \d+ [+-]\d{4}$/, "");
      const throughTemplate = {
        settings: git(repo, "config", "--list", "--show-scope"),
        author: withoutTime(git(repo, "var", "GIT_AUTHOR_IDENT")),
        committer: withoutTime(git(repo, "var", "GIT_COMMITTER_IDENT")),
      };
      const read = (...args: string[]) => {
        const run = runGitCommand(repo, args);
        expect(run.exitCode, run.stderr).toBe(0);
        return run.stdout.trim();
      };
      expect({
        settings: read("config", "--list", "--show-scope"),
        author: withoutTime(read("var", "GIT_AUTHOR_IDENT")),
        committer: withoutTime(read("var", "GIT_COMMITTER_IDENT")),
      }).toEqual(throughTemplate);
      expect(throughTemplate.author).toBe("Fixture <fixture@example.invalid>");
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  test("runBunScript returns a timed-out ending, naming the still-running child, when a script exceeds timeoutMilliseconds", () => {
    const folder = testFolder("bun-script-timeout-");
    try {
      const hangScript = join(folder, "hang.ts");
      writeFileSync(hangScript, "await Bun.sleep(10_000);\n");

      const run = runBunScript(hangScript, [], { timeoutMilliseconds: 150 });
      expect(run).toMatchObject({
        kind: "timed-out",
        holder: "child",
        timeoutMilliseconds: 150,
      });
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test(
    "runBunEvalAsync rejects with a timeout message on a hung child instead of returning SIGKILL",
    async () => {
      const failure = await runBunEvalAsync("await Bun.sleep(30_000);", {
        timeoutMilliseconds: 150,
      }).then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(Error);
      expect(String(failure)).toContain("timed out");
    },
    testTimeoutForCommands(2),
  );

  test("spawnCliPlain runs the Bun that runs the tests, not a bun found first on PATH", () => {
    const folder = testFolder("spawn-cli-plain-runtime-");
    const pathBun = join(folder, "bun");
    writeFileSync(pathBun, "#!/bin/sh\necho bun-on-path\nexit 97\n");
    chmodSync(pathBun, 0o755);
    const script = join(folder, "runtime.ts");
    writeFileSync(script, "process.stdout.write(process.execPath);\n");

    const run = spawnCliPlain(script, [], {
      extraEnv: { PATH: `${folder}:${process.env.PATH ?? ""}` },
    });
    expect(run.stderr).toBe("");
    expect(run.exitCode, run.stderr).toBe(0);
    expect(run.stdout).toBe(process.execPath);
  });

  test("spawnCliPlain reads exactly 1,000,000 bytes of stdout, and refuses a command that writes one more, naming the capture limit and a Repair", () => {
    const script = join(testFolder("spawn-cli-plain-capture-"), "writes.ts");
    writeFileSync(
      script,
      'process.stdout.write("x".repeat(Number(process.argv[2])));\n',
    );

    const atLimit = spawnCliPlain(script, ["1000000"]);
    expect(atLimit.exitCode, atLimit.stderr).toBe(0);
    expect(atLimit.stdout).toBe("x".repeat(1_000_000));

    expect(() => spawnCliPlain(script, ["1000001"])).toThrow(
      `Command ${process.execPath} ${script} 1000001 failed while reading stdout: it passed the 1000000-byte output limit, so the child was stopped. Repair: make the child write less, or raise outputLimitBytes. Repair: rerun; if it repeats, check what holds or closes the child's pipes.`,
    );
  });

  test("the nested bun test config keeps every table and key except coverage, turns coverage off and makes each preload absolute", () => {
    const bunfig = [
      'logLevel = "warn"',
      "",
      "[install]",
      'auto = "disable"',
      'linker = "isolated"',
      "",
      "[test]",
      'preload = ["./tests/support/test-run-folder.ts", "../shared/setup.ts"]',
      "onlyFailures = true",
      "coverage = true",
      'coverageReporter = ["lcov"]',
      'coverageDir = ".coverage"',
      'coveragePathIgnorePatterns = ["tests/**"]',
      "timeout = 5000",
      "",
    ].join("\n");

    expect(coverageFreeBunTestConfigText(bunfig, "/repo/root")).toBe(
      [
        'logLevel = "warn"',
        "",
        "[install]",
        'auto = "disable"',
        'linker = "isolated"',
        "",
        "[test]",
        "coverage = false",
        'preload = ["/repo/root/tests/support/test-run-folder.ts","/repo/shared/setup.ts"]',
        "onlyFailures = true",
        "timeout = 5000",
        "",
      ].join("\n"),
    );
  });

  test("the nested bun test config adds [test] with coverage off when bunfig has none", () => {
    expect(
      coverageFreeBunTestConfigText('[install]\nauto = "disable"\n', "/repo"),
    ).toBe('[install]\nauto = "disable"\n\n[test]\ncoverage = false\n');
  });

  test("the nested bun test config refuses a table it cannot copy, naming it and a Repair, rather than dropping it", () => {
    expect(() =>
      coverageFreeBunTestConfigText(
        '[test]\nonlyFailures = true\n\n[test.reporter]\njunit = "out.xml"\n',
        "/repo",
      ),
    ).toThrow(
      "bunfig.toml [test].reporter is not a string, number, boolean or list of those, so the nested bun test config cannot copy it. Repair: teach coverageFreeBunTestConfigText in tests/support/bun-test-config.ts to write [test].reporter, then run tests/process-helpers.test.ts again.",
    );
  });

  test("runBunEvalAsync still returns SIGKILL when the child kills itself before the timeout", async () => {
    const killed = await runBunEvalAsync(
      'process.kill(process.pid, "SIGKILL");',
    );
    expect(killed.kind).toBe("signalled");
    expect(killed).toMatchObject({ signalCode: "SIGKILL" });
  });
});
