import { expect, test } from "bun:test";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { exitCodeOf } from "./support/fixture-process.ts";
import { testFolder } from "./support/test-folder.ts";
import { root, runBunScriptAsync } from "./support/wiki.ts";

const script = resolve(import.meta.dir, "../scripts/verify-scenarios.ts");
const driver = "node_modules/agent-cli-kernel/skills/verify-cli/verify.ts";
const recordingDriver = `import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
const settings = process.argv[3];
process.stdout.write(JSON.stringify({
  settings: JSON.parse(readFileSync(settings, "utf8")),
  files: readdirSync(join(dirname(settings), "scenarios")).toSorted(),
}));
`;
const drivenSchema = z.object({
  settings: z.object({
    schema: z.string(),
    scenarios: z.record(z.string(), z.unknown()),
  }),
  files: z.array(z.string()),
});

function committedScenarios(): string {
  const folder = testFolder("verify-parts-");
  cpSync(join(root, "verify"), join(folder, "verify"), { recursive: true });
  mkdirSync(join(folder, driver, ".."), { recursive: true });
  writeFileSync(join(folder, driver), recordingDriver);
  return folder;
}

async function runPart(cwd: string, part: string) {
  const run = await runBunScriptAsync(script, [], {
    cwd,
    extraEnv: { VERIFY_PART: part },
  });
  return {
    exitCode: exitCodeOf(run, `verify-scenarios part ${part}`),
    stdout: run.stdout,
    output: run.stdout + run.stderr,
  };
}

async function driven(cwd: string, part: string) {
  const run = await runPart(cwd, part);
  expect(run.exitCode, run.output).toBe(0);
  const parsed: unknown = JSON.parse(run.stdout);
  return drivenSchema.parse(parsed);
}

test("the two halves together drive every committed scenario once, with its own settings", async () => {
  const folder = committedScenarios();
  const whole = await driven(folder, "");
  const halves = [await driven(folder, "1/2"), await driven(folder, "2/2")];
  expect(whole.files).toEqual(
    readdirSync(join(root, "verify/scenarios")).toSorted(),
  );
  expect(halves.flatMap(({ files }) => files).toSorted()).toEqual(whole.files);
  const [first, second] = halves;
  expect({
    ...first?.settings.scenarios,
    ...second?.settings.scenarios,
  }).toEqual(whole.settings.scenarios);
  for (const { settings } of halves)
    expect(settings.schema).toBe(whole.settings.schema);
});

test("a scenario without settings and settings without a scenario each still reach the driver", async () => {
  const folder = committedScenarios();
  writeFileSync(join(folder, "verify/scenarios/aaa-unsettled.json"), "{}");
  rmSync(join(folder, "verify/scenarios/spec-h-6-example-flow.json"));
  const halves = [await driven(folder, "1/2"), await driven(folder, "2/2")];
  const files = halves.flatMap((half) => half.files);
  const settled = halves.flatMap(({ settings }) =>
    Object.keys(settings.scenarios),
  );
  expect(files).toContain("aaa-unsettled.json");
  expect(settled).not.toContain("aaa-unsettled");
  expect(settled).toContain("spec-h-6-example-flow");
  expect(files).not.toContain("spec-h-6-example-flow.json");
});

test.each(["0/2", "3/2", "half"])("part %s is refused", async (part) => {
  const run = await runPart(committedScenarios(), part);
  expect(run.output).toContain("which names no part");
  expect(run.exitCode, run.output).toBe(1);
});
