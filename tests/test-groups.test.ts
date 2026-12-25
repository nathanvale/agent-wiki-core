import { expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { exitCodeOf } from "./support/fixture-process.ts";
import { testFolder } from "./support/test-folder.ts";
import { runBunScriptAsync } from "./support/wiki.ts";

const testGroups = resolve(import.meta.dir, "../scripts/test-groups.ts");
const testRunFolder = resolve(import.meta.dir, "support/test-run-folder.ts");
const passing = 'import { test } from "bun:test";\ntest("passes", () => {});\n';
const fillerFiles = 4;
const testMilliseconds = 60_000;

async function runTestGroups(cwd: string, arg: string) {
  const run = await runBunScriptAsync(testGroups, [arg], { cwd });
  return {
    exitCode: exitCodeOf(run, `test-groups ${arg}`),
    output: run.stdout + run.stderr,
  };
}

async function runOnePart(files: Readonly<Record<string, string>>) {
  const folder = testFolder("test-groups-");
  writeFileSync(
    join(folder, "bunfig.toml"),
    `[test]\npreload = [${JSON.stringify(testRunFolder)}]\n`,
  );
  for (let index = 1; index <= fillerFiles; index += 1)
    writeFileSync(join(folder, `filler-${index}.test.ts`), passing);
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(folder, name), text);
  return { folder, part: await runTestGroups(folder, "--part=1/1") };
}

test.concurrent(
  "a clean run joins its groups, and a lost or doubled group report is refused",
  async () => {
    const { folder, part } = await runOnePart({});
    expect(part.exitCode, part.output).toBe(0);
    const joined = await runTestGroups(folder, "--join=1");
    expect(joined.exitCode, joined.output).toBe(0);
    const report = readFileSync(
      join(folder, ".test-results/junit.xml"),
      "utf8",
    );
    expect(report).toContain(`<testsuites name="bun test" tests="4" `);
    for (let index = 1; index <= fillerFiles; index += 1)
      expect(report).toContain(`filler-${index}.test.ts`);

    const [first, second] = [1, 2].map((group) =>
      join(folder, `.test-results/group-${group}.xml`),
    );
    if (first === undefined || second === undefined)
      throw new Error("Two group report paths were expected.");
    const secondReport = readFileSync(second, "utf8");
    rmSync(second);
    rmSync(join(folder, ".test-results/junit.xml"));
    const lost = await runTestGroups(folder, "--join=1");
    expect(lost.output).toContain("Test group 2 left no complete report");
    expect(lost.output).toContain("ran in no test group: filler-");
    expect(lost.exitCode, lost.output).toBe(1);
    expect(existsSync(join(folder, ".test-results/junit.xml"))).toBe(false);

    const none = await runTestGroups(folder, "--part=2/1");
    expect(none.output).toContain("names no part to run");
    expect(none.exitCode, none.output).toBe(2);

    writeFileSync(
      second,
      secondReport
        .replace('tests="2"', 'tests="4"')
        .replace(/(<testsuites[^>]*>)([^]*)(?=<\/testsuites>)/, "$1$2$2"),
    );
    const doubledInside = await runTestGroups(folder, "--join=1");
    expect(doubledInside.output).toContain(
      "Test group 2 reports files that had already run: filler-",
    );
    expect(doubledInside.exitCode, doubledInside.output).toBe(1);

    writeFileSync(second, report);
    const doubled = await runTestGroups(folder, "--join=1");
    expect(doubled.output).toContain(
      "Test group 2 reports files that had already run: filler-",
    );
    expect(doubled.exitCode, doubled.output).toBe(1);
    expect(existsSync(join(folder, ".test-results/junit.xml"))).toBe(false);
  },
  testMilliseconds,
);

test.concurrent(
  "a failure thrown after a file's last test ended fails its part",
  async () => {
    const { part } = await runOnePart({
      "late.test.ts":
        'import { test } from "bun:test";\ntest("ends first", () => {\n  setTimeout(() => {\n    throw new Error("planted late failure");\n  }, 300);\n});\n',
    });
    expect(part.output).toContain("planted late failure");
    expect(part.exitCode, part.output).toBe(1);
  },
  testMilliseconds,
);

test.concurrent(
  "a failed test fails its part, and the join refuses its report too",
  async () => {
    const { folder, part } = await runOnePart({
      "red.test.ts":
        'import { expect, test } from "bun:test";\ntest("is red", () => {\n  expect(1).toBe(2);\n});\n',
    });
    expect(part.exitCode, part.output).toBe(1);
    const joined = await runTestGroups(folder, "--join=1");
    expect(joined.output).toContain("reports 1 failed test(s)");
    expect(joined.exitCode, joined.output).toBe(1);
  },
  testMilliseconds,
);

test.concurrent(
  "a test file that holds no test is refused by name when the parts join",
  async () => {
    const { folder } = await runOnePart({ "empty.test.ts": "export {};\n" });
    const joined = await runTestGroups(folder, "--join=1");
    expect(joined.output).toContain(
      "1 test file(s) ran in no test group: empty.test.ts",
    );
    expect(joined.exitCode, joined.output).toBe(1);
  },
  testMilliseconds,
);

test.concurrent(
  "a test that ends its process early is refused even with exit code 0",
  async () => {
    const { folder, part } = await runOnePart({
      "exits.test.ts":
        'import { test } from "bun:test";\ntest("exits", () => {\n  process.exit(0);\n});\n',
    });
    expect(part.exitCode, part.output).toBe(1);
    const joined = await runTestGroups(folder, "--join=1");
    expect(joined.output).toContain("left no complete report");
    expect(joined.exitCode, joined.output).toBe(1);
  },
  testMilliseconds,
);
