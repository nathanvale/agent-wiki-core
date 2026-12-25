import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { exitCodeOf } from "./support/fixture-process.ts";
import { testFolder } from "./support/test-folder.ts";
import { runBunScriptAsync, testTimeoutForCommands } from "./support/wiki.ts";

const testGroups = resolve(import.meta.dir, "../scripts/test-groups.ts");
const testRunFolder = resolve(import.meta.dir, "support/test-run-folder.ts");
const passing = 'import { test } from "bun:test";\ntest("passes", () => {});\n';
const fillerFiles = 8;

async function runGroups(files: Readonly<Record<string, string>>) {
  const folder = testFolder("test-groups-");
  writeFileSync(
    join(folder, "bunfig.toml"),
    `[test]\npreload = [${JSON.stringify(testRunFolder)}]\n`,
  );
  for (let index = 1; index <= fillerFiles; index += 1)
    writeFileSync(join(folder, `filler-${index}.test.ts`), passing);
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(folder, name), text);
  const run = await runBunScriptAsync(testGroups, [], { cwd: folder });
  const report = join(folder, ".test-results/junit.xml");
  return {
    exitCode: exitCodeOf(run, "test-groups"),
    output: run.stdout + run.stderr,
    report: existsSync(report) ? readFileSync(report, "utf8") : undefined,
  };
}

test.concurrent(
  "a clean run passes and joins every group's tests into one report",
  async () => {
    const run = await runGroups({});
    expect(run.output).not.toContain("Repair:");
    expect(run.exitCode, run.output).toBe(0);
    expect(run.report).toContain(`<testsuites name="bun test" tests="8" `);
    for (let index = 1; index <= fillerFiles; index += 1)
      expect(run.report).toContain(`filler-${index}.test.ts`);
  },
  testTimeoutForCommands(1),
);

test.concurrent(
  "a failure thrown after a file's last test ended fails the run",
  async () => {
    const run = await runGroups({
      "late.test.ts":
        'import { test } from "bun:test";\ntest("ends first", () => {\n  setTimeout(() => {\n    throw new Error("planted late failure");\n  }, 300);\n});\n',
    });
    expect(run.output).toContain("planted late failure");
    expect(run.exitCode, run.output).toBe(1);
  },
  testTimeoutForCommands(1),
);

test.concurrent(
  "a test file that holds no test is refused by name",
  async () => {
    const run = await runGroups({ "empty.test.ts": "export {};\n" });
    expect(run.output).toContain(
      "1 test file(s) ran in no test group: empty.test.ts",
    );
    expect(run.exitCode, run.output).toBe(1);
  },
  testTimeoutForCommands(1),
);

test.concurrent(
  "a test that ends its process early is refused even with exit code 0",
  async () => {
    const run = await runGroups({
      "exits.test.ts":
        'import { test } from "bun:test";\ntest("exits", () => {\n  process.exit(0);\n});\n',
    });
    expect(run.output).toContain("left no complete report");
    expect(run.exitCode, run.output).toBe(1);
  },
  testTimeoutForCommands(1),
);
