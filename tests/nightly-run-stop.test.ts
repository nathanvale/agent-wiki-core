import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fullOutputBytes } from "./fixtures/full-output-cli.ts";
import {
  type FixtureProcessRun,
  minimalEnvironment,
  root,
  runProcess,
  startProcess,
  testTimeoutForCommands,
} from "./support/fixture-process.ts";
import {
  type NightlyRunFixture,
  chatBatchFile,
  childrenLeft,
  logTextOf,
  nightlyBatchFiles,
  nightlyChildrenPerRun,
  nightlyEndState,
  nightlyRunFixture,
  runFoldersLeft,
  runNightlyFixture,
  stepsOf,
  fileAppears,
} from "./support/nightly-run.ts";
import { signalGroup, trackGroup } from "./support/process-groups.ts";
import { processGone } from "./support/process-probe.ts";

const stopGraceMilliseconds = 10_000;

function exitCodeText(run: FixtureProcessRun): number | string {
  return run.kind === "exited" ? run.exitCode : run.kind;
}

function startNightlyRun(
  fixture: NightlyRunFixture,
  options: {
    readonly cli: string;
    readonly batchFiles: readonly string[];
    readonly argv?: readonly string[];
  },
) {
  return startProcess({
    command: [
      process.execPath,
      "--no-env-file",
      "run",
      join(root, "tests/fixtures/nightly-run-fixture.ts"),
      "--wiki",
      fixture.wiki,
      ...options.batchFiles.flatMap((file) => ["--batch", file]),
      "--cli",
      options.cli,
      "--pid-folder",
      fixture.folder,
      ...(options.argv ?? []),
    ],
    label: `Nightly run with the ${options.cli} CLI`,
    env: minimalEnvironment(fixture.environment),
    timeoutMilliseconds: testTimeoutForCommands(nightlyChildrenPerRun),
  });
}

function startStoppableRun(fixture: NightlyRunFixture) {
  return startNightlyRun(fixture, {
    cli: "stop-wrapper",
    batchFiles: nightlyBatchFiles(fixture.folder),
  });
}

function pidOf(fixture: NightlyRunFixture, name: string): number {
  return Number(readFileSync(join(fixture.folder, name), "utf8").trim());
}

async function processGroupOf(pid: number): Promise<string> {
  const read = await runProcess({
    command: ["ps", "-o", "pgid=", "-p", String(pid)],
    label: `Process group of ${String(pid)}`,
    env: minimalEnvironment({}),
  });
  return read.kind === "exited" && read.exitCode === 0
    ? read.stdout.trim()
    : `no process group for ${String(pid)} (${read.kind})`;
}

async function escapedFromTheStep(fixture: NightlyRunFixture): Promise<number> {
  await fileAppears(join(fixture.folder, "escaped"), 30_000);
  const escaped = pidOf(fixture, "escaped");
  trackGroup(escaped);
  trackGroup(pidOf(fixture, "escape-step"));
  const stepGroup = await processGroupOf(pidOf(fixture, "escape-step"));
  expect(stepGroup).toBe(String(pidOf(fixture, "escape-step")));
  expect(await processGroupOf(escaped)).not.toBe(stepGroup);
  return escaped;
}

async function unbrokenEndState() {
  const unbroken = nightlyRunFixture();
  const whole = await runNightlyFixture(unbroken, {
    batchFiles: nightlyBatchFiles(unbroken.folder),
  });
  expect(
    exitCodeText(whole.run),
    `${whole.run.stderr}${whole.run.stdout}`,
  ).toBe(0);
  return nightlyEndState(unbroken);
}

describe("stopping the nightly order example", () => {
  test(
    "one SIGTERM stops the current child's whole group within the grace and ends the run with exit 143, the grandchild and the run folder gone; a following full run ends as an unbroken run would",
    async () => {
      const fixture = nightlyRunFixture();
      const running = startStoppableRun(fixture);
      await fileAppears(join(fixture.folder, "grandchild"), 30_000);
      trackGroup(pidOf(fixture, "wrapper"));
      const sent = performance.now();
      running.signal("SIGTERM");
      const ended = await running.ending();
      const elapsed = performance.now() - sent;
      expect(ended, `${ended.stderr}${ended.stdout}`).toMatchObject({
        kind: "exited",
        exitCode: 143,
      });
      expect(ended.stdout).toBe("");
      expect(elapsed).toBeLessThan(stopGraceMilliseconds + 1_000);
      expect(await processGone(pidOf(fixture, "grandchild"))).toBe(true);
      expect(await childrenLeft(fixture.folder)).toEqual([]);
      expect(runFoldersLeft(fixture)).toEqual([]);
      const resumed = await runNightlyFixture(fixture, {
        batchFiles: nightlyBatchFiles(fixture.folder),
      });
      expect(
        exitCodeText(resumed.run),
        `${resumed.run.stderr}${resumed.run.stdout}`,
      ).toBe(0);
      expect(nightlyEndState(fixture)).toEqual(await unbrokenEndState());
    },
    testTimeoutForCommands(3 * nightlyChildrenPerRun) + stopGraceMilliseconds,
  );

  test(
    "a second SIGTERM kills the current child's group at once and ends the run by SIGTERM itself, the grandchild gone",
    async () => {
      const fixture = nightlyRunFixture();
      const running = startStoppableRun(fixture);
      await fileAppears(join(fixture.folder, "grandchild"), 30_000);
      trackGroup(pidOf(fixture, "wrapper"));
      running.signal("SIGTERM");
      await fileAppears(join(fixture.folder, "stopping"), 5_000);
      const sent = performance.now();
      running.signal("SIGTERM");
      const ended = await running.ending();
      const elapsed = performance.now() - sent;
      expect(ended, `${ended.stderr}${ended.stdout}`).toMatchObject({
        kind: "signalled",
        signalCode: "SIGTERM",
      });
      expect(elapsed).toBeLessThan(1_000);
      expect(await childrenLeft(fixture.folder)).toEqual([]);
      expect(await processGone(pidOf(fixture, "grandchild"))).toBe(true);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );

  test.each(["hang", "reject"] as const)(
    "a drafting agent that does not deliver (%s) gives one problem line for its record, the other record is still appended, the morning line is printed, exit 1, and the agent's process is gone",
    async (mode) => {
      const fixture = nightlyRunFixture();
      const result = await runNightlyFixture(fixture, {
        batchFiles: nightlyBatchFiles(fixture.folder),
        argv: [
          "--draft",
          mode,
          "--fault-record",
          "person_grace",
          "--draft-deadline",
          "500",
        ],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.lines[0]).toStartWith("Problems: ");
      expect(result.lines.slice(1)).toEqual([
        mode === "hang"
          ? "append did not end before its deadline (person_grace)."
          : "append: drafting rows for person_grace failed: the drafting agent ended without a draft. Repair: check the drafting agent's own log, make it write the draft file before its deadline, then run the nightly order again.",
      ]);
      expect(logTextOf(fixture.wiki)).toContain("chat:ada-1");
      if (mode === "hang") {
        expect(await processGone(pidOf(fixture, "draft-person_grace"))).toBe(
          true,
        );
      }
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );

  test.each(["full-stdout", "full-stderr"] as const)(
    "a CLI that fills %s reads as no answer on every step, one problem line each, and the run ends well within one step deadline",
    async (cli) => {
      expect(fullOutputBytes.stdout).toBeGreaterThan(4 * 1024 * 1024);
      expect(fullOutputBytes.stderr).toBeGreaterThan(64 * 1024);
      const fixture = nightlyRunFixture();
      const stepDeadline = 8_000;
      const started = performance.now();
      const result = await runNightlyFixture(fixture, {
        batchFiles: [chatBatchFile(fixture.folder)],
        argv: ["--cli", cli, "--step-deadline", String(stepDeadline)],
      });
      const elapsed = performance.now() - started;
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.lines).toEqual([
        "No morning line: rhythm status gave no readable answer.",
        `push gave no readable answer (${join(fixture.folder, "chat.json")}).`,
        "read-uncited gave no readable answer (rhythm status).",
        "refresh gave no readable answer (brief refresh).",
        "check gave no readable answer (family check).",
        "check gave no readable answer (note check).",
      ]);
      expect(elapsed).toBeLessThan(stepDeadline);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );
  test(
    "SIGINT stops the current child's whole group and ends the run with exit 130, the grandchild gone",
    async () => {
      const fixture = nightlyRunFixture();
      const running = startStoppableRun(fixture);
      await fileAppears(join(fixture.folder, "grandchild"), 30_000);
      trackGroup(pidOf(fixture, "wrapper"));
      running.signal("SIGINT");
      const ended = await running.ending();
      expect(ended, `${ended.stderr}${ended.stdout}`).toMatchObject({
        kind: "exited",
        exitCode: 130,
      });
      expect(await processGone(pidOf(fixture, "grandchild"))).toBe(true);
      expect(await childrenLeft(fixture.folder)).toEqual([]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun) + stopGraceMilliseconds,
  );

  test(
    "a CLI step that runs past its step deadline has its group stopped and gives one problem line; the run goes on, prints the morning line and exits 1",
    async () => {
      const fixture = nightlyRunFixture();
      const result = await runNightlyFixture(fixture, {
        batchFiles: [chatBatchFile(fixture.folder)],
        argv: ["--cli", "slow-refresh", "--step-deadline", "1500"],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.lines[0]).toStartWith("Problems: ");
      expect(result.lines.slice(1)).toEqual([
        "refresh did not end before its deadline (brief refresh).",
      ]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );

  test.each(["killed-refresh", "exit-130-refresh"] as const)(
    "a CLI step stopped from outside (%s) reads as stopped, one problem line, and the run goes on to exit 1",
    async (cli) => {
      const fixture = nightlyRunFixture();
      const result = await runNightlyFixture(fixture, {
        batchFiles: [chatBatchFile(fixture.folder)],
        argv: ["--cli", cli],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.lines[0]).toStartWith("Problems: ");
      expect(result.lines.slice(1)).toEqual([
        "refresh was stopped (brief refresh).",
      ]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );

  test(
    "a process a step leaves behind in its group is stopped when the step ends normally, the run exits 0 and its run folder is gone",
    async () => {
      const fixture = nightlyRunFixture();
      const result = await runNightlyFixture(fixture, {
        batchFiles: nightlyBatchFiles(fixture.folder),
        argv: ["--cli", "lingering-refresh"],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(0);
      expect(await processGone(pidOf(fixture, "lingering"))).toBe(true);
      expect(runFoldersLeft(fixture)).toEqual([]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );

  test(
    "a step whose process escapes its group and holds the output open still ends at its step deadline plus the pipe bound, one problem line, exit 1; the escaped process outlives the run and the test stops it",
    async () => {
      const fixture = nightlyRunFixture();
      const stepDeadline = 2_000;
      const started = performance.now();
      const running = startNightlyRun(fixture, {
        cli: "escape-push",
        batchFiles: [chatBatchFile(fixture.folder)],
        argv: ["--step-deadline", String(stepDeadline)],
      });
      const escaped = await escapedFromTheStep(fixture);
      const ended = await running.ending();
      const elapsed = performance.now() - started;
      expect(exitCodeText(ended), `${ended.stderr}${ended.stdout}`).toBe(1);
      const lines = ended.stdout.split("\n").filter((line) => line !== "");
      expect(lines[0]).toStartWith("Problems: ");
      expect(lines.slice(1)).toEqual([
        `push did not end before its deadline (${join(fixture.folder, "chat.json")}).`,
      ]);
      expect(elapsed).toBeLessThan(stepDeadline + stopGraceMilliseconds);
      expect(await processGone(escaped)).toBe(false);
      signalGroup(escaped, "SIGKILL");
      expect(await processGone(escaped)).toBe(true);
      expect(await childrenLeft(fixture.folder)).toEqual([]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );

  test(
    "SIGTERM during a step whose process escapes its group and holds the output open ends the run with exit 143 within the grace; the test stops the escaped process",
    async () => {
      const fixture = nightlyRunFixture();
      const running = startNightlyRun(fixture, {
        cli: "escape-push",
        batchFiles: [chatBatchFile(fixture.folder)],
      });
      const escaped = await escapedFromTheStep(fixture);
      const sent = performance.now();
      running.signal("SIGTERM");
      const ended = await running.ending();
      const elapsed = performance.now() - sent;
      expect(ended, `${ended.stderr}${ended.stdout}`).toMatchObject({
        kind: "exited",
        exitCode: 143,
      });
      expect(elapsed).toBeLessThan(stopGraceMilliseconds + 1_000);
      signalGroup(escaped, "SIGKILL");
      expect(await processGone(escaped)).toBe(true);
      expect(await childrenLeft(fixture.folder)).toEqual([]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );
  test.each([
    ["malformed-uncited", 1],
    ["negative-count-uncited", 1],
    ["fraction-count-uncited", 1],
    ["empty-uncited", 0],
    ["null-uncited", 0],
  ] as const)(
    "a rhythm status answer from %s: a wrong shape or a count that is not a whole number of zero or more reads as no answer before any drafting, one problem line, exit 1; an empty or null list drafts nothing and exits 0",
    async (cli, exitCode) => {
      const fixture = nightlyRunFixture();
      const result = await runNightlyFixture(fixture, {
        batchFiles: [chatBatchFile(fixture.folder)],
        argv: ["--cli", cli],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(exitCode);
      expect(result.lines.slice(1)).toEqual(
        exitCode === 0
          ? []
          : ["read-uncited gave no readable answer (rhythm status)."],
      );
      expect(stepsOf(result).filter((step) => step.step === "append")).toEqual(
        [],
      );
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );

  test(
    "a step whose leader ends at once on SIGTERM while another process in its group needs a moment to finish gives that process its grace: it records that it finished, and the run still ends within the step deadline plus the grace",
    async () => {
      const fixture = nightlyRunFixture();
      const stepDeadline = 1_500;
      const started = performance.now();
      const result = await runNightlyFixture(fixture, {
        batchFiles: [chatBatchFile(fixture.folder)],
        argv: [
          "--cli",
          "graceful-group-refresh",
          "--step-deadline",
          String(stepDeadline),
        ],
      });
      const elapsed = performance.now() - started;
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.lines.slice(1)).toEqual([
        "refresh did not end before its deadline (brief refresh).",
      ]);
      expect(readdirSync(fixture.folder)).toContain("member-finished");
      expect(elapsed).toBeLessThan(stepDeadline + stopGraceMilliseconds);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );
  test.each([
    [
      "full-stderr-answer",
      ["refresh gave no readable answer (brief refresh)."],
    ],
    ["short-stderr-answer", []],
  ] as const)(
    "a step with a valid JSON answer and %s reads as no answer only when its stderr ran past the budget",
    async (cli, problems) => {
      expect(fullOutputBytes.stderr).toBeGreaterThan(64 * 1024);
      const fixture = nightlyRunFixture();
      const result = await runNightlyFixture(fixture, {
        batchFiles: [chatBatchFile(fixture.folder)],
        argv: ["--cli", cli],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(problems.length === 0 ? 0 : 1);
      expect(result.lines.slice(1)).toEqual([...problems]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );
  test(
    "a drafting agent whose draft deadline passes while it is still starting is stopped all the same: one problem line for its record, exit 1, and its process is gone",
    async () => {
      const fixture = nightlyRunFixture();
      const result = await runNightlyFixture(fixture, {
        batchFiles: nightlyBatchFiles(fixture.folder),
        argv: [
          "--draft",
          "hang-slow-start",
          "--fault-record",
          "person_grace",
          "--draft-deadline",
          "300",
        ],
      });
      expect(
        exitCodeText(result.run),
        `${result.run.stderr}${result.run.stdout}`,
      ).toBe(1);
      expect(result.lines.slice(1)).toEqual([
        "append did not end before its deadline (person_grace).",
      ]);
      expect(readdirSync(fixture.folder)).toContain(
        "draft-stopped-person_grace",
      );
      expect(await childrenLeft(fixture.folder)).toEqual([]);
    },
    testTimeoutForCommands(nightlyChildrenPerRun),
  );
});
