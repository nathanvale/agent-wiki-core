import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { exitCodeOf } from "./support/fixture-process.ts";
import { runBunScriptAsync } from "./support/wiki.ts";

const script = resolve(import.meta.dir, "../scripts/test-parts.ts");
const testMilliseconds = 60_000;
const attemptBegan = "2026-01-02T00:00:00Z";
const beforeAttempt = "2026-01-01T00:00:00Z";
const duringAttempt = "2026-01-02T00:00:05Z";
const attemptPath = "/repos/owner/name/actions/runs/7/attempts/2";

type Job = {
  readonly name: string;
  readonly status: "queued" | "in_progress" | "completed" | "";
  readonly conclusion: string | null;
  readonly started_at: string;
};

const ended = (name: string, conclusion: string, started_at = duringAttempt) =>
  ({ name, status: "completed", conclusion, started_at }) satisfies Job;
const going = (name: string) =>
  ({
    name,
    status: "in_progress",
    conclusion: null,
    started_at: duringAttempt,
  }) satisfies Job;

async function runAgainst(
  args: readonly string[],
  answers: readonly (readonly Job[] | "error")[],
) {
  let reads = 0;
  using server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (request.headers.get("authorization") !== "Bearer fixture")
        return new Response("no token", { status: 401 });
      if (pathname === attemptPath)
        return Response.json({ run_started_at: attemptBegan });
      if (pathname !== `${attemptPath}/jobs`)
        return new Response("no such path", { status: 404 });
      const answer = answers[Math.min(reads, answers.length - 1)];
      reads += 1;
      return answer === "error" || answer === undefined
        ? new Response("down", { status: 502 })
        : Response.json({ jobs: answer });
    },
  });
  const run = await runBunScriptAsync(script, args, {
    environment: {
      ...process.env,
      GITHUB_API_URL: `http://127.0.0.1:${server.port}`,
      GITHUB_REPOSITORY: "owner/name",
      GITHUB_RUN_ID: "7",
      GITHUB_RUN_ATTEMPT: "2",
      GH_TOKEN: "fixture",
    },
    timeoutMilliseconds: testMilliseconds,
  });
  return {
    reads,
    exitCode: exitCodeOf(run, "test-parts"),
    output: run.stdout + run.stderr,
  };
}

test.concurrent(
  "wait keeps waiting while a test job is unlisted, running or unreadable, then passes",
  async () => {
    const run = await runAgainst(
      ["wait", "2"],
      [
        [ended("test (1)", "success")],
        "error",
        [
          ended("test (1)", "success"),
          ended("test (2)", "success", beforeAttempt),
          going("test (2)"),
        ],
        [ended("test (1)", "success"), ended("test (2)", "success")],
      ],
    );
    expect(run.exitCode, run.output).toBe(0);
    expect(run.reads).toBe(4);
  },
  testMilliseconds,
);

test.concurrent.each(["failure", "cancelled", "skipped", "timed_out"])(
  "wait refuses a test job that ended as %s",
  async (conclusion) => {
    const run = await runAgainst(
      ["wait", "2"],
      [[ended("test (1)", "success"), ended("test (2)", conclusion)]],
    );
    expect(run.output).toContain(`test (2) ended as ${conclusion}`);
    expect(run.exitCode, run.output).toBe(1);
  },
  testMilliseconds,
);

test.concurrent(
  "wait refuses once GitHub cannot be read five times running",
  async () => {
    const run = await runAgainst(["wait", "1"], ["error"]);
    expect(run.output).toContain("GitHub answered 502");
    expect(run.exitCode, run.output).toBe(1);
    expect(run.reads).toBe(5);
  },
  testMilliseconds,
);

test.concurrent(
  "with-check refuses a test job rerun without check, whose earlier pass would stand",
  async () => {
    const run = await runAgainst(
      ["with-check"],
      [[going("test (1)"), ended("check", "success", beforeAttempt)]],
    );
    expect(run.output).toContain("was rerun without check");
    expect(run.exitCode, run.output).toBe(1);
  },
  testMilliseconds,
);

test.concurrent(
  "with-check refuses when GitHub gives check no known state",
  async () => {
    const run = await runAgainst(
      ["with-check"],
      [[{ ...going("check"), status: "" }]],
    );
    expect(run.output).toContain('gave job "check" the unknown state');
    expect(run.exitCode, run.output).toBe(1);
  },
  testMilliseconds,
);

test.concurrent.each([
  ["is still running", going("check")],
  ["already failed in this attempt", ended("check", "failure")],
])(
  "with-check passes when check %s",
  async (_, check) => {
    const run = await runAgainst(
      ["with-check"],
      [[going("test (1)")], [check]],
    );
    expect(run.exitCode, run.output).toBe(0);
    expect(run.reads).toBe(2);
  },
  testMilliseconds,
);
