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
const groupCount = 4;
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

type GroupRun = {
  readonly group: number;
  readonly passed: boolean;
  readonly output: string;
};

const reportPath = (folder: string, group: number) =>
  join(folder, `group-${group}.xml`);

function testFilesIn(cwd: string): readonly string[] {
  return [...testFiles.scanSync({ cwd, onlyFiles: true })].filter(
    (path) => !path.split("/").includes("node_modules"),
  );
}

function writeRunTimes(cwd: string, folder: string): void {
  const recorded: unknown = JSON.parse(reportText(recordedRunTimes));
  const files: unknown = Reflect.get(Object(recorded), "files");
  const everyFile: Record<string, number> = {};
  for (const file of testFilesIn(cwd)) {
    const found: unknown = Reflect.get(Object(files), file);
    everyFile[file] =
      typeof found === "number" ? found : unrecordedFileMilliseconds;
  }
  writeFileSync(
    join(folder, "run-times.json"),
    JSON.stringify({ version: 1, files: everyFile }),
  );
}

function startGroup(cwd: string, folder: string, group: number) {
  const child = startChild(
    [
      process.execPath,
      testRun,
      `--shard=${group}/${groupCount}`,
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
    return ended.kind === "stream-error"
      ? { group, passed: false, output: output + streamErrorMessage(ended) }
      : { group, passed: ended.exitCode === 0, output };
  };
  return { stop: child.stop, run: run() };
}

function groupOfEachFile(folder: string): ReadonlyMap<string, number> {
  const ran = new Map<string, number>();
  for (let group = 1; group <= groupCount; group += 1) {
    const path = reportPath(folder, group);
    const report = readTestRunReportAt(path);
    if (report.kind === "unreadable")
      throw new Error(
        refusalLine({
          cause: `Test group ${group} left no complete report at ${path}, so the tests it ran are unknown`,
          repair:
            "read that group's output, fix what ended it early, then run bun run test:groups",
          docs,
        }),
      );
    for (const { file } of report.files) {
      const earlier = ran.get(file);
      if (earlier !== undefined)
        throw new Error(
          refusalLine({
            cause: `${file} ran in test groups ${earlier} and ${group}, so its tests would count twice`,
            repair:
              "check how this Bun version splits files with --shard, then run bun run test:groups",
            docs,
          }),
        );
      ran.set(file, group);
    }
  }
  return ran;
}

function filesNoGroupRan(
  cwd: string,
  ran: ReadonlyMap<string, number>,
): readonly string[] {
  return testFilesIn(cwd)
    .filter((path) => !ran.has(path))
    .toSorted();
}

function reportText(path: string): string {
  const decoded = decodeStrict(readFileSync(path));
  if (decoded.kind === "ok") return decoded.text;
  throw new Error(
    refusalLine({
      cause: `${path} is not UTF-8, so the test groups' reports cannot be joined`,
      repair:
        "make sure no test writes to that path, then run bun run test:groups",
      docs,
    }),
    { cause: decoded.cause },
  );
}

function mergedReport(folder: string): string {
  const sums = new Map<string, number>(totals.map((name) => [name, 0]));
  const bodies: string[] = [];
  for (let group = 1; group <= groupCount; group += 1) {
    const [, attributes = "", body = ""] =
      rootPattern.exec(reportText(reportPath(folder, group))) ?? [];
    for (const name of totals) {
      const found = new RegExp(`\\s${name}="([\\d.]+)"`).exec(attributes)?.[1];
      sums.set(name, (sums.get(name) ?? 0) + Number(found ?? 0));
    }
    bodies.push(body.trim());
  }
  const root = [...sums].map(([name, sum]) => `${name}="${sum}"`).join(" ");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="bun test" ${root}>\n${bodies.join("\n")}\n</testsuites>\n`;
}

async function runTestGroups(): Promise<number> {
  const cwd = process.cwd();
  const folder = join(cwd, hostedCheckTestResultsFolder);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  writeRunTimes(cwd, folder);
  const groups = Array.from({ length: groupCount }, (_, index) =>
    startGroup(cwd, folder, index + 1),
  );
  const stop = () => groups.forEach((group) => group.stop());
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const runs = await Promise.all(groups.map((group) => group.run));
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
  for (const { group, output } of runs)
    process.stderr.write(`Test group ${group} of ${groupCount}:\n${output}\n`);
  const failed = runs.filter(({ passed }) => !passed);
  if (failed.length > 0)
    process.stderr.write(
      `${refusalLine({
        cause: `Test group(s) ${failed.map(({ group }) => group).join(", ")} of ${groupCount} failed`,
        repair: "fix each failure printed above, then run bun run test:groups",
        docs,
      })}\n`,
    );
  const ran = groupOfEachFile(folder);
  writeFileSync(join(folder, "junit.xml"), mergedReport(folder));
  const missed = filesNoGroupRan(cwd, ran);
  if (missed.length > 0)
    process.stderr.write(
      `${refusalLine({
        cause: `${missed.length} test file(s) ran in no test group: ${missed.join(", ")}`,
        repair:
          "give each file at least one test, or correct its name, then run bun run test:groups",
        docs,
      })}\n`,
    );
  return failed.length > 0 || missed.length > 0 ? 1 : 0;
}

if (import.meta.main)
  await runEntry(
    {
      check: "test-groups",
      repair: "run bun run test:groups again from the repository root.",
      docs,
    },
    runTestGroups,
  );
