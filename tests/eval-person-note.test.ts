import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stopProcess } from "../scripts/test-run.ts";
import { testFolder } from "./support/test-folder.ts";
import { commandTimeoutMilliseconds, root } from "./support/wiki.ts";

const evalScriptPath = join(root, "scripts/eval-person-note.ts");
const shortHarnessTimeoutMilliseconds = 400;

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Reflect.get(Object(error), "code") === "EPERM";
  }
}

function runEvalScript(extraEnv: Readonly<Record<string, string | undefined>>) {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  for (const [key, value] of Object.entries(extraEnv)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  return Bun.spawnSync([process.execPath, "run", evalScriptPath], {
    cwd: root,
    env,
    stdout: "pipe",
    stderr: "pipe",
    timeout: commandTimeoutMilliseconds,
    killSignal: "SIGKILL",
  });
}

function createFakeModelCommand(
  folder: string,
  graderPayload: string,
  logPath: string,
): string {
  const scriptPath = join(folder, "fake-model.ts");
  const script = `
import { appendFileSync } from "node:fs";
const prompt = await Bun.stdin.text();
const isGrader = prompt.includes("GOLD ANSWERS");
appendFileSync(${JSON.stringify(logPath)}, (isGrader ? "grader" : "answerer") + "\\n");
if (isGrader) {
  process.stdout.write(${JSON.stringify(graderPayload)} + "\\n");
} else {
  process.stdout.write("1. 2026-12-06 Sunday coffee at Linden Hill\\n");
}
`;
  writeFileSync(scriptPath, script, "utf8");
  chmodSync(scriptPath, 0o755);
  return `${process.execPath} run ${JSON.stringify(scriptPath)}`;
}

describe("eval:person-note harness", () => {
  test("exits 1 with a repair line and runs nothing when WIKI_EVAL_MODEL_COMMAND is unset", () => {
    const run = runEvalScript({ WIKI_EVAL_MODEL_COMMAND: undefined });

    expect(run.exitedDueToTimeout).toBe(false);
    expect(run.exitCode).toBe(1);
    expect(run.stdout.toString()).toBe("");
    const stderr = run.stderr.toString();
    expect(stderr).toContain("WIKI_EVAL_MODEL_COMMAND");
    expect(stderr).toContain("Repair:");
  });

  test("runs three blind answerers and one grader, prints scores, mean and invented facts, and passes at mean >= 7 even with invented facts", () => {
    const folder = testFolder("eval-person-note-pass-");
    const logPath = join(folder, "calls.log");
    const graderReply = JSON.stringify({
      runs: [
        {
          run: 1,
          score: 11,
          inventedFacts: ["Claimed Ada owns a second dog"],
        },
        {
          run: 2,
          score: 10,
          inventedFacts: [],
        },
        {
          run: 3,
          score: 12,
          inventedFacts: ["Invented a winter trip", "Invented a street number"],
        },
      ],
    });
    const command = createFakeModelCommand(folder, graderReply, logPath);
    const run = runEvalScript({ WIKI_EVAL_MODEL_COMMAND: command });

    expect(run.exitedDueToTimeout).toBe(false);
    expect(run.exitCode).toBe(0);

    const calls = readFileSync(logPath, "utf8").trim().split("\n");
    expect(calls).toEqual(["answerer", "answerer", "answerer", "grader"]);

    const stdout = run.stdout.toString();
    expect(stdout).toContain("Run 1: 11/14");
    expect(stdout).toContain("Run 2: 10/14");
    expect(stdout).toContain("Run 3: 12/14");
    expect(stdout).toContain("Mean: 11.00/14");
    expect(stdout).toContain("Claimed Ada owns a second dog");
    expect(stdout).toContain("Invented a winter trip");
    expect(stdout).toContain("Total invented facts: 3");
  });

  test("exits 1 when the mean score is below 7 of 14", () => {
    const folder = testFolder("eval-person-note-fail-");
    const logPath = join(folder, "calls.log");
    const graderReply = JSON.stringify({
      runs: [
        { run: 1, score: 5, inventedFacts: [] },
        { run: 2, score: 6, inventedFacts: [] },
        { run: 3, score: 6, inventedFacts: [] },
      ],
    });
    const command = createFakeModelCommand(folder, graderReply, logPath);
    const run = runEvalScript({ WIKI_EVAL_MODEL_COMMAND: command });

    expect(run.exitedDueToTimeout).toBe(false);
    expect(run.exitCode).toBe(1);
    expect(run.stdout.toString()).toContain("Mean: 5.67/14");
  });

  test("reaps a grandchild process group when WIKI_EVAL_MODEL_COMMAND times out", () => {
    const folder = testFolder("eval-person-note-timeout-");
    const pidPath = join(folder, "grandchild.pid");
    const scriptPath = join(folder, "hanging-model.sh");
    writeFileSync(
      scriptPath,
      [
        "#!/bin/sh",
        "/bin/sleep 60 &",
        `echo "$!" > ${JSON.stringify(pidPath)}`,
        "wait",
        "",
      ].join("\n"),
      "utf8",
    );
    chmodSync(scriptPath, 0o755);

    const run = runEvalScript({
      WIKI_EVAL_MODEL_COMMAND: `/bin/sh ${JSON.stringify(scriptPath)}`,
      WIKI_EVAL_MODEL_TIMEOUT_MS: String(shortHarnessTimeoutMilliseconds),
    });

    const grandchildPid = Number(readFileSync(pidPath, "utf8").trim());
    expect(Number.isSafeInteger(grandchildPid)).toBe(true);
    expect(grandchildPid).toBeGreaterThan(0);

    try {
      expect(run.exitedDueToTimeout).toBe(false);
      expect(run.exitCode).toBe(1);
      expect(run.stderr.toString()).toContain("timed out");
      expect(isProcessAlive(grandchildPid)).toBe(false);
    } finally {
      stopProcess(grandchildPid, false, "SIGKILL");
    }
  });
});
