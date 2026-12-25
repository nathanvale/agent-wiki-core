import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startChild, streamErrorMessage } from "./process-runner.ts";
import { decodeStrict } from "./strict-text.ts";
import { refusalDocsUrl, refusalLine, runEntry } from "./refusal-entry.ts";
import {
  hostedCheckTestResultsFolder,
  readTestRunReportAt,
} from "../tests/support/test-run-report.ts";

const docs = refusalDocsUrl({ page: "test-run" });
const groupsPerPart = 2;
const stopMilliseconds = 5_000;
const testRun = join(import.meta.dir, "test-run.ts");
const testEndWait = fileURLToPath(
  new URL("./test-end-wait.ts", import.meta.url),
);
const recordedRunTimes = join(import.meta.dir, "../tests/test-run-times.json");
const unrecordedFileMilliseconds = 600;
const testFiles = new Bun.Glob(
  "**/*{.,_}{test,spec}.{js,jsx,ts,tsx,mjs,cjs,mts,cts}",
);
const rootPattern = /<testsuites\b([^>]*)>([\s\S]*)<\/testsuites>/;
const totals = ["tests", "assertions", "failures", "skipped", "time"] as const;
const usage =
  "bun scripts/test-groups.ts --part=<part>/<parts> | --join=<parts>";

type GroupRun = {
  readonly group: number;
  readonly passed: boolean;
  readonly output: string;
};

const reportPath = (folder: string, group: number) =>
  join(folder, `group-${group}.xml`);

const numbersTo = (last: number) =>
  Array.from({ length: last }, (_, index) => index + 1);

function testFilesIn(cwd: string): readonly string[] {
  return [...testFiles.scanSync({ cwd, onlyFiles: true })].filter(
    (path) => !path.split("/").includes("node_modules"),
  );
}

function reportText(path: string): string {
  const decoded = decodeStrict(readFileSync(path));
  if (decoded.kind === "ok") return decoded.text;
  throw new Error(
    refusalLine({
      cause: `${path} is not UTF-8, so the test groups cannot read it`,
      repair: "restore that file, then run the test groups again",
      docs,
    }),
    { cause: decoded.cause },
  );
}

function recordedFileTimes(): ReadonlyMap<string, number> {
  const recorded: unknown = JSON.parse(reportText(recordedRunTimes));
  const files: unknown = Reflect.get(Object(recorded), "files");
  const entries =
    typeof files === "object" && files !== null ? Object.entries(files) : [];
  const times = new Map(
    entries.flatMap(([file, time]) =>
      typeof time === "number" ? [[file, time] as const] : [],
    ),
  );
  if (times.size > 0 && times.size === entries.length) return times;
  throw new Error(
    refusalLine({
      cause: `${recordedRunTimes} does not give each file it lists a number of milliseconds`,
      repair: "restore that file, then run the test groups again",
      docs,
    }),
  );
}

function writeRunTimes(cwd: string, folder: string): void {
  const recorded = recordedFileTimes();
  const everyFile = Object.fromEntries(
    testFilesIn(cwd).map((file) => [
      file,
      recorded.get(file) ?? unrecordedFileMilliseconds,
    ]),
  );
  writeFileSync(
    join(folder, "run-times.json"),
    JSON.stringify({ version: 1, files: everyFile }),
  );
}

function startGroup(
  cwd: string,
  folder: string,
  group: number,
  groups: number,
) {
  const child = startChild(
    [
      process.execPath,
      testRun,
      `--shard=${group}/${groups}`,
      `--timings=${join(folder, "run-times.json")}`,
      `--preload=${testEndWait}`,
      `--coverage-dir=${join(cwd, ".coverage", `group-${group}`)}`,
      "--reporter=junit",
      `--reporter-outfile=${reportPath(folder, group)}`,
    ],
    { cwd, env: process.env, graceMilliseconds: stopMilliseconds },
  );
  const run = async (): Promise<GroupRun> => {
    const ended = await child.finished;
    const output = ended.stdout + ended.stderr;
    if (ended.kind === "stream-error")
      return {
        group,
        passed: false,
        output: output + streamErrorMessage(ended),
      };
    return ended.incompleteStreams
      ? { group, passed: false, output: `${output}\nIts output was cut short.` }
      : { group, passed: ended.exitCode === 0, output };
  };
  return { stop: child.stop, run: run() };
}

async function runPart(
  cwd: string,
  part: number,
  parts: number,
): Promise<number> {
  const folder = join(cwd, hostedCheckTestResultsFolder);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeRunTimes(cwd, folder);
  const first = (part - 1) * groupsPerPart;
  const groups = numbersTo(groupsPerPart).map((index) =>
    startGroup(cwd, folder, first + index, parts * groupsPerPart),
  );
  const stop = () => groups.forEach((group) => group.stop());
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const runs = await Promise.all(groups.map((group) => group.run));
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
  for (const { group, output } of runs)
    process.stderr.write(`Test group ${group}:\n${output}\n`);
  const failed = runs.filter(({ passed }) => !passed);
  if (failed.length === 0) return 0;
  process.stderr.write(
    `${refusalLine({
      cause: `Test group(s) ${failed.map(({ group }) => group).join(", ")} failed`,
      repair:
        "fix each failure printed above, then run bun run test on its test file",
      docs,
    })}\n`,
  );
  return 1;
}

function groupProblem(
  folder: string,
  group: number,
  ran: Map<string, number>,
): string | undefined {
  const path = reportPath(folder, group);
  const report = readTestRunReportAt(path);
  if (report.kind === "unreadable")
    return refusalLine({
      cause: `Test group ${group} left no complete report at ${path}, so the tests it ran are unknown`,
      repair: "read that group's output, fix what ended it early, then rerun",
      docs,
    });
  const twice: string[] = [];
  for (const { file } of report.files) {
    if (ran.has(file)) twice.push(file);
    ran.set(file, group);
  }
  if (twice.length > 0)
    return refusalLine({
      cause: `Test group ${group} reports files that had already run: ${twice.join(", ")}`,
      repair:
        "check how this Bun version splits files with --shard, then rerun",
      docs,
    });
  if (report.failures === 0) return undefined;
  return refusalLine({
    cause: `Test group ${group} reports ${report.failures} failed test(s)`,
    repair: "fix each failure that group's output names, then rerun",
    docs,
  });
}

function joinedReport(paths: readonly string[]): string {
  const sums = new Map<string, number>(totals.map((name) => [name, 0]));
  const bodies: string[] = [];
  for (const path of paths) {
    const [, attributes = "", body = ""] =
      rootPattern.exec(reportText(path)) ?? [];
    for (const name of totals) {
      const found = new RegExp(`\\s${name}="([\\d.]+)"`).exec(attributes)?.[1];
      sums.set(name, (sums.get(name) ?? 0) + Number(found ?? 0));
    }
    bodies.push(body.trim());
  }
  const root = [...sums].map(([name, sum]) => `${name}="${sum}"`).join(" ");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="bun test" ${root}>\n${bodies.join("\n")}\n</testsuites>\n`;
}

function joinParts(cwd: string, parts: number): number {
  const folder = join(cwd, hostedCheckTestResultsFolder);
  const joined = join(folder, "junit.xml");
  rmSync(joined, { force: true });
  const groups = numbersTo(parts * groupsPerPart);
  const ran = new Map<string, number>();
  const problems = groups.flatMap(
    (group) => groupProblem(folder, group, ran) ?? [],
  );
  const missed = testFilesIn(cwd)
    .filter((path) => !ran.has(path))
    .toSorted();
  if (missed.length > 0)
    problems.push(
      refusalLine({
        cause: `${missed.length} test file(s) ran in no test group: ${missed.join(", ")}`,
        repair:
          "give each file at least one test, or correct its name, then rerun",
        docs,
      }),
    );
  const paths = groups.map((group) => reportPath(folder, group));
  const reports = paths.map((path) => readTestRunReportAt(path));
  const filesListed = reports.reduce(
    (sum, report) =>
      report.kind === "unreadable" ? Number.NaN : sum + report.files.length,
    0,
  );
  const everyFileOnce = missed.length === 0 && filesListed === ran.size;
  if (everyFileOnce) writeFileSync(joined, joinedReport(paths));
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  if (problems.length > 0) return 1;
  process.stdout.write(
    `Joined ${groups.length} test groups: ${ran.size} test files, each run once.\n`,
  );
  return 0;
}

async function runTestGroups(args: readonly string[]): Promise<number> {
  const cwd = process.cwd();
  const [, part, parts] =
    /^--part=([1-9]\d?)\/([1-9]\d?)$/.exec(args.join(" ")) ?? [];
  if (Number(part) <= Number(parts))
    return await runPart(cwd, Number(part), Number(parts));
  const joined = /^--join=([1-9]\d?)$/.exec(args.join(" "))?.[1];
  if (joined !== undefined) return joinParts(cwd, Number(joined));
  process.stderr.write(
    `${refusalLine({
      cause: `"${args.join(" ")}" names no part to run and no parts to join`,
      repair: `run ${usage}, with <part> no higher than <parts>`,
      docs,
    })}\n`,
  );
  return 2;
}

if (import.meta.main)
  await runEntry(
    {
      check: "test-groups",
      repair: "run it again from the repository root.",
      docs,
    },
    () => runTestGroups(process.argv.slice(2)),
  );
