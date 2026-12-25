import { decodeStrict } from "./strict-text.ts";
import { refusalDocsUrl, refusalLine, runEntry } from "./refusal-entry.ts";

const docs = refusalDocsUrl({ page: "test-run" });
const pollMilliseconds = 5_000;
const waitMilliseconds = 20 * 60_000;
const requestMilliseconds = 15_000;
const failedReadsLimit = 5;
const usage = "bun scripts/test-parts.ts wait <parts> | with-check";
const statuses = new Set([
  "completed",
  "in_progress",
  "pending",
  "queued",
  "requested",
  "waiting",
]);

type WorkflowJob = {
  readonly name: string;
  readonly completed: boolean;
  readonly conclusion: string;
  readonly startedAt: number;
};

type Found =
  | { readonly kind: "passed"; readonly line: string }
  | { readonly kind: "refused"; readonly line: string }
  | { readonly kind: "waiting"; readonly on: string };

function required(name: string): string {
  const value = process.env[name];
  if (value !== undefined && value !== "") return value;
  throw new Error(
    refusalLine({
      cause: `${name} is not set, so this run's jobs cannot be read`,
      repair: `run this from the Hosted check workflow, which sets ${name}`,
      docs,
    }),
  );
}

const field = (value: unknown, name: string): unknown =>
  Reflect.get(Object(value), name);

const textField = (value: unknown, name: string): string => {
  const found = field(value, name);
  return typeof found === "string" ? found : "";
};

async function readAttempt(path: string): Promise<unknown> {
  const attempt = `${required("GITHUB_API_URL")}/repos/${required("GITHUB_REPOSITORY")}/actions/runs/${required("GITHUB_RUN_ID")}/attempts/${required("GITHUB_RUN_ATTEMPT")}`;
  const response = await fetch(`${attempt}${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${required("GH_TOKEN")}`,
    },
    signal: AbortSignal.timeout(requestMilliseconds),
  });
  if (!response.ok)
    throw new Error(`GitHub answered ${response.status} for ${path}`);
  const body = decodeStrict(new Uint8Array(await response.arrayBuffer()));
  if (body.kind !== "ok") throw new Error(`GitHub's ${path} is not UTF-8`);
  return JSON.parse(body.text);
}

async function jobsOfThisAttempt(): Promise<readonly WorkflowJob[]> {
  const jobs = field(await readAttempt("/jobs?per_page=100"), "jobs");
  if (!Array.isArray(jobs)) throw new Error("GitHub listed no jobs");
  return jobs.map((job: unknown) => {
    const name = textField(job, "name");
    const status = textField(job, "status");
    if (name === "" || !statuses.has(status))
      throw new Error(
        `GitHub gave job "${name}" the unknown state "${status}"`,
      );
    return {
      name,
      completed: status === "completed",
      conclusion: textField(job, "conclusion"),
      startedAt: Date.parse(textField(job, "started_at")),
    };
  });
}

async function everyPartPassed(parts: number): Promise<Found> {
  const jobs = await jobsOfThisAttempt();
  const names = Array.from(
    { length: parts },
    (_, index) => `test (${index + 1})`,
  );
  const ended = names.map((name) => {
    const listed = jobs.filter((job) => job.name === name);
    return listed.find((job) => !job.completed) === undefined
      ? (listed.find((job) => job.conclusion !== "success") ?? listed[0])
      : undefined;
  });
  const running = names.filter((_, index) => ended[index] === undefined);
  if (running.length > 0) return { kind: "waiting", on: running.join(", ") };
  const failed = ended.flatMap((job) =>
    job === undefined || job.conclusion === "success"
      ? []
      : [`${job.name} ended as ${job.conclusion || "unknown"}`],
  );
  return failed.length === 0
    ? { kind: "passed", line: `${names.join(", ")} passed.` }
    : {
        kind: "refused",
        line: refusalLine({
          cause: failed.join("; "),
          repair:
            "read that job's output, fix each failure it names, then push, or rerun the failed jobs",
          docs,
        }),
      };
}

async function checkRunsToo(): Promise<Found> {
  const began = Date.parse(textField(await readAttempt(""), "run_started_at"));
  const check = (await jobsOfThisAttempt()).find((job) => job.name === "check");
  if (check === undefined || Number.isNaN(began))
    return { kind: "waiting", on: "check" };
  if (!check.completed || check.startedAt >= began)
    return { kind: "passed", line: "check runs in this attempt too." };
  return {
    kind: "refused",
    line: refusalLine({
      cause:
        "This test job was rerun without check, so check would keep its earlier result whatever these tests do",
      repair: "rerun all jobs of this run, not this job alone",
      docs,
    }),
  };
}

async function settled(read: () => Promise<Found>): Promise<number> {
  const deadline = Date.now() + waitMilliseconds;
  let failedReads = 0;
  let waitingOn = "GitHub's first answer";
  while (Date.now() < deadline) {
    try {
      const found = await read();
      failedReads = 0;
      if (found.kind !== "waiting") {
        const passed = found.kind === "passed";
        (passed ? process.stdout : process.stderr).write(`${found.line}\n`);
        return passed ? 0 : 1;
      }
      waitingOn = found.on;
    } catch (error) {
      failedReads += 1;
      if (failedReads === failedReadsLimit) throw error;
    }
    await Bun.sleep(pollMilliseconds);
  }
  process.stderr.write(
    `${refusalLine({
      cause: `Still waiting on ${waitingOn} after ${waitMilliseconds / 60_000} minutes`,
      repair: "read that job's page, then rerun all jobs of this run",
      docs,
    })}\n`,
  );
  return 1;
}

async function runTestParts(args: readonly string[]): Promise<number> {
  const parts = /^wait ([1-9]\d?)$/.exec(args.join(" "))?.[1];
  if (parts !== undefined)
    return await settled(() => everyPartPassed(Number(parts)));
  if (args.join(" ") === "with-check") return await settled(checkRunsToo);
  process.stderr.write(
    `${refusalLine({
      cause: `"${args.join(" ")}" is not something test-parts can do`,
      repair: `run ${usage}, with <parts> from 1 to 99`,
      docs,
    })}\n`,
  );
  return 2;
}

if (import.meta.main)
  await runEntry(
    {
      check: "test-parts",
      repair:
        "check that the workflow passes GH_TOKEN with actions: read, then rerun all jobs of this run.",
      docs,
    },
    () => runTestParts(process.argv.slice(2)),
  );
