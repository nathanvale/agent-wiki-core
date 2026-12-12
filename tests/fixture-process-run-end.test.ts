import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { root, startProcess } from "./support/fixture-process.ts";
import { processGone } from "./support/process-probe.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  coverageFreeBunTestConfig,
  testTimeoutForCommands,
} from "./support/wiki.ts";

function heldChildTest(testTimeoutMilliseconds: number): string {
  const owner = JSON.stringify(join(root, "tests/support/fixture-process.ts"));
  return `import { test } from "bun:test";
import { startProcess } from ${owner};

test("holds a child", async () => {
  const running = startProcess({
    command: ["/bin/sh", "-c", "sleep 600 & echo $$ $! >&2; wait"],
    label: "Held child",
    env: process.env,
    timeoutMilliseconds: 600_000,
  });
  const pids = (await running.untilStderr("\\n")).trim();
  process.stderr.write(\`holding \${String(process.pid)} \${pids} held\\n\`);
  await running.ending();
}, ${String(testTimeoutMilliseconds)});
`;
}

async function startHeldRun(testTimeoutMilliseconds: number) {
  const file = join(testFolder("held-child-run-"), "held-child.test.ts");
  writeFileSync(file, heldChildTest(testTimeoutMilliseconds));
  const nested = startProcess({
    command: [
      process.execPath,
      "test",
      `--config=${coverageFreeBunTestConfig()}`,
      file,
    ],
    label: "Nested bun test holding a child",
    env: process.env,
  });
  const seen = await nested.untilStderr(" held\n");
  const held = /holding (\d+) (\d+) (\d+) held/.exec(seen);
  if (held === null) {
    await nested.stop();
    throw new Error(
      `The nested run did not print the ids it holds. Repair: read its stderr, then rerun bun run test tests/fixture-process-run-end.test.ts. stderr: ${seen}`,
    );
  }
  const [runner, shell, sleeper] = held.slice(1).map(Number);
  return { nested, runner, shell, sleeper };
}

describe("children a test run still holds are stopped when the run ends", () => {
  test(
    "an interrupted run stops the process group its test still held",
    async () => {
      const { nested, runner, shell, sleeper } = await startHeldRun(600_000);
      process.kill(Number(runner), "SIGINT");
      const run = await nested.ending();
      expect(run).toMatchObject({ kind: "signalled", signalCode: "SIGINT" });
      expect(await processGone(Number(shell))).toBe(true);
      expect(await processGone(Number(sleeper))).toBe(true);
    },
    testTimeoutForCommands(2),
  );

  test(
    "a run that abandons a test at its timeout stops the group that test held",
    async () => {
      const { nested, shell, sleeper } = await startHeldRun(3_000);
      const run = await nested.ending();
      expect(run).toMatchObject({ kind: "exited", exitCode: 1 });
      expect(await processGone(Number(shell))).toBe(true);
      expect(await processGone(Number(sleeper))).toBe(true);
    },
    testTimeoutForCommands(2),
  );
});
