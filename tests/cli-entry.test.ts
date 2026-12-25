import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { exitCodeOf, minimalEnvironment } from "./support/fixture-process.ts";
import {
  cliEntryProbeListVariable,
  cliEntryProbePath,
} from "./support/cli-entry-probe.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  root,
  runBunScriptAsync,
  testTimeoutForCommands,
} from "./support/wiki.ts";

type EntryPointRun = {
  readonly entryPoint: string;
  readonly extraEnv: Readonly<Record<string, string>>;
  readonly exitCode: number;
  readonly says: string;
};

const sourceFolders = ["src", "scripts", "examples", "tests"] as const;

const entryPointRuns: readonly EntryPointRun[] = [
  {
    entryPoint: "src/cli.ts",
    extraEnv: {},
    exitCode: 0,
    says: "Usage: agent-wiki-core <command>",
  },
  {
    entryPoint: "tests/fixtures/consumer-cli.ts",
    extraEnv: {},
    exitCode: 0,
    says: "Usage: fixture-wiki <command>",
  },
  {
    entryPoint: "tests/fixtures/crash-consumer-cli.ts",
    extraEnv: {},
    exitCode: 0,
    says: "Usage: fixture-wiki <command>",
  },
  {
    entryPoint: "tests/fixtures/item-store-writer-cli.ts",
    extraEnv: {},
    exitCode: 2,
    says: "Missing writer request path.",
  },
  {
    entryPoint: "tests/fixtures/nightly-run-fixture.ts",
    extraEnv: {},
    exitCode: 2,
    says: "Missing --wiki.",
  },
  {
    entryPoint: "tests/fixtures/full-output-cli.ts",
    extraEnv: {},
    exitCode: 2,
    says: "Usage: full-output-cli.ts",
  },
  {
    entryPoint: "examples/nightly-run/nightly-run.ts",
    extraEnv: {},
    exitCode: 2,
    says: "Usage: bun --no-env-file nightly-run.ts",
  },
  {
    entryPoint: "examples/agent-guard/claude-pre-tool-use.ts",
    extraEnv: {},
    exitCode: 2,
    says: "the hook was not given a wiki root",
  },
  {
    entryPoint: "examples/agent-guard/pre-commit.ts",
    extraEnv: { CLAUDECODE: "1" },
    exitCode: 1,
    says: "git rev-parse --show-toplevel exited",
  },
  {
    entryPoint: "scripts/check-commit-labels.ts",
    extraEnv: {},
    exitCode: 1,
    says: "check:commit-labels: git rev-list --reverse",
  },
  {
    entryPoint: "scripts/check-gated-paths.ts",
    extraEnv: {},
    exitCode: 1,
    says: 'Base "origin/main" is missing.',
  },
  {
    entryPoint: "scripts/eval-person-note.ts",
    extraEnv: {},
    exitCode: 1,
    says: "WIKI_EVAL_MODEL_COMMAND is not set.",
  },
  {
    entryPoint: "scripts/verify-fixture.ts",
    extraEnv: {},
    exitCode: 2,
    says: "usage: bun run scripts/verify-fixture.ts",
  },
  {
    entryPoint: "scripts/verify-party-key-fixture.ts",
    extraEnv: {},
    exitCode: 1,
    says: "Usage: verify-party-key-fixture.ts <action> <scratch>",
  },
  {
    entryPoint: "scripts/verify-scenarios.ts",
    extraEnv: {},
    exitCode: 1,
    says: 'Module not found "node_modules/agent-cli-kernel',
  },
];

const testGroupsPreload = "scripts/test-end-wait.ts";
const testRunnerSettings = z.object({
  test: z.object({ preload: z.array(z.string()) }),
});

function testRunnerPreloads(): ReadonlySet<string> {
  const settings: unknown = Bun.TOML.parse(
    readFileSync(join(root, "bunfig.toml"), "utf8"),
  );
  const parsed = testRunnerSettings.safeParse(settings);
  if (!parsed.success) {
    throw new Error(
      `bunfig.toml has no [test] preload list of strings: ${parsed.error.message}. Repair: restore the preload list, then rerun bun run test tests/cli-entry.test.ts.`,
    );
  }
  return new Set(
    [...parsed.data.test.preload, testGroupsPreload].map((entry) =>
      resolve(root, entry),
    ),
  );
}

function sourceFiles(): readonly string[] {
  const preloads = testRunnerPreloads();
  const glob = new Bun.Glob("**/*.ts");
  return sourceFolders
    .flatMap((folder) =>
      [...glob.scanSync({ cwd: join(root, folder) })].map((path) =>
        join(root, folder, path),
      ),
    )
    .filter(
      (path) =>
        !path.endsWith(".test.ts") &&
        !path.endsWith(".d.ts") &&
        !preloads.has(path) &&
        path !== cliEntryProbePath,
    )
    .sort();
}

async function probeInChild(paths: readonly string[], commandCount: number) {
  const folder = testFolder("cli-entry-");
  const listPath = join(folder, "probe-list.json");
  writeFileSync(listPath, JSON.stringify(paths));
  return await runBunScriptAsync(cliEntryProbePath, [], {
    cwd: folder,
    environment: minimalEnvironment({
      ...Object.fromEntries(
        entryPointRuns.flatMap(({ extraEnv }) => Object.entries(extraEnv)),
      ),
      [cliEntryProbeListVariable]: listPath,
    }),
    timeoutMilliseconds: testTimeoutForCommands(commandCount),
  });
}

describe("entry points run only as the main module", () => {
  const files = sourceFiles();

  test("the scanned files include every entry point", () => {
    const missing = entryPointRuns
      .map(({ entryPoint }) => entryPoint)
      .filter((entryPoint) => !files.includes(join(root, entryPoint)));
    expect(
      missing,
      "An entry point is outside the scanned folders, so the import test cannot see it. Repair: add its folder to sourceFolders, then rerun bun run test tests/cli-entry.test.ts.",
    ).toEqual([]);
  });

  test(
    "importing every module in src, scripts, examples and tests writes nothing, sets no exit code and does not end the importer",
    async () => {
      const run = await probeInChild(files, 3);
      expect(
        run,
        "A module ran on import: the first line out of order names it. Repair: put its run code under if (import.meta.main), then rerun bun run test tests/cli-entry.test.ts.",
      ).toEqual({
        kind: "exited",
        exitCode: 0,
        stdout: files.map((path) => `loaded ${path}\n`).join(""),
        stderr: "",
      });
    },
    testTimeoutForCommands(4),
  );

  test(
    "a planted module that writes and sets an exit code on import is caught by the loader, and sees no arguments",
    async () => {
      const folder = testFolder("cli-entry-planted-");
      const planted = join(folder, "planted.ts");
      writeFileSync(
        planted,
        'import { writeSync } from "node:fs";\nwriteSync(1, `ran on import with arguments ${JSON.stringify(process.argv.slice(2))}\\n`);\nprocess.exitCode = 3;\n',
      );
      const quiet = join(root, "src/cli.ts");
      const run = await probeInChild([quiet, planted], 1);
      expect(
        run,
        "The probe missed a module that writes and sets an exit code on import, or handed it arguments. Repair: fix tests/support/cli-entry-probe.ts, then rerun bun run test tests/cli-entry.test.ts.",
      ).toEqual({
        kind: "exited",
        exitCode: 3,
        stdout: `loaded ${quiet}\nran on import with arguments []\nloaded ${planted} with exit code 3\n`,
        stderr: "",
      });
    },
    testTimeoutForCommands(2),
  );

  test.each(entryPointRuns)(
    "$entryPoint runs when started as the main module",
    async ({ entryPoint, extraEnv, exitCode, says }) => {
      const run = await runBunScriptAsync(join(root, entryPoint), [], {
        cwd: testFolder("cli-entry-run-"),
        environment: minimalEnvironment(extraEnv),
      });
      expect(
        {
          exitCode: exitCodeOf(run, entryPoint),
          says: `${run.stdout}${run.stderr}`.includes(says),
        },
        `${entryPoint} did not run as the main module (stdout: ${JSON.stringify(run.stdout)}, stderr: ${JSON.stringify(run.stderr)}). Repair: check its if (import.meta.main) guard, then rerun bun run test tests/cli-entry.test.ts.`,
      ).toEqual({ exitCode, says: true });
    },
    testTimeoutForCommands(2),
  );
});
