import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { startChild } from "./process-runner.ts";

const repository = resolve(import.meta.dirname, "..");
const helperLimitMilliseconds = 240_000;
const helper = "node_modules/agent-cli-kernel/skills/verify-cli/verify.ts";
const scenarioFolder = "verify/scenarios";
const settingsPath = "verify/scenario-settings.json";

type ScenarioSettings = {
  readonly target: string;
  readonly environment: Readonly<Record<string, string>>;
};

type StationRow = {
  readonly command: string;
  readonly cause: string;
  readonly state: string;
};

type ScenarioOutcome = {
  readonly scenario: string;
  readonly runFolder: string;
  readonly launchExit: number;
  readonly driveExit: number;
  readonly driveMessage: string;
  readonly reportMessage: string;
  readonly stations: readonly StationRow[];
  readonly seconds: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readSettings(): ReadonlyMap<string, ScenarioSettings> {
  const parsed: unknown = JSON.parse(
    readFileSync(join(repository, settingsPath), "utf8"),
  );
  const scenarios = isRecord(parsed) ? parsed["scenarios"] : undefined;
  if (!isRecord(scenarios))
    throw new Error(`${settingsPath} must hold a "scenarios" object.`);
  const settings = new Map<string, ScenarioSettings>();
  for (const [name, entry] of Object.entries(scenarios)) {
    const target = isRecord(entry) ? entry["target"] : undefined;
    const environment = isRecord(entry) ? entry["environment"] : undefined;
    if (typeof target !== "string" || !isRecord(environment))
      throw new Error(
        `${settingsPath} scenario ${name} needs a target and an environment.`,
      );
    const variables: Record<string, string> = {};
    for (const [key, value] of Object.entries(environment)) {
      if (typeof value !== "string")
        throw new Error(`${settingsPath} ${name}.${key} must be a string.`);
      variables[key] = value;
    }
    settings.set(name, { target, environment: variables });
  }
  return settings;
}

async function helperRun(
  argv: readonly string[],
  environment: Readonly<Record<string, string>>,
): Promise<{ readonly exitCode: number; readonly stdout: string }> {
  const { stdout, stderr, exitCode } = await startChild(
    ["bun", "--no-env-file", helper, ...argv],
    {
      cwd: repository,
      env: { ...process.env, ...environment },
      limitMilliseconds: helperLimitMilliseconds,
    },
  ).finished;
  return { exitCode, stdout: stdout.trim() === "" ? stderr : stdout };
}

function envelopeMessage(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed) && typeof parsed["message"] === "string")
      return parsed["message"];
  } catch {
    return text.trim().split("\n")[0] ?? "";
  }
  return text.trim().split("\n")[0] ?? "";
}

function stationRows(text: string): readonly StationRow[] {
  const parsed: unknown = JSON.parse(text);
  const result = isRecord(parsed) ? parsed["result"] : undefined;
  const data = isRecord(result) ? result["data"] : undefined;
  const stations = isRecord(data) ? data["stations"] : undefined;
  if (!Array.isArray(stations)) return [];
  return stations.flatMap((row: unknown) =>
    isRecord(row) &&
    typeof row["command"] === "string" &&
    typeof row["cause"] === "string" &&
    typeof row["state"] === "string"
      ? [{ command: row["command"], cause: row["cause"], state: row["state"] }]
      : [],
  );
}

async function driveScenario(
  runsFolder: string,
  scenario: string,
  settings: ScenarioSettings,
): Promise<ScenarioOutcome> {
  const started = performance.now();
  const runFolder = join(mkdtempSync(join(runsFolder, `${scenario}.`)), "run");
  const launch = await helperRun(
    ["launch", runFolder, settings.target, "--json"],
    settings.environment,
  );
  const stateEnvironment = {
    ...settings.environment,
    XDG_STATE_HOME: join(runFolder, "scratch", "state"),
  };
  const drive =
    launch.exitCode === 0
      ? await helperRun(
          [
            "drive",
            runFolder,
            join(scenarioFolder, `${scenario}.json`),
            "--json",
          ],
          stateEnvironment,
        )
      : { exitCode: -1, stdout: "not driven: launch refused" };
  const report =
    launch.exitCode === 0
      ? await helperRun(["report", runFolder, "--json"], stateEnvironment)
      : { exitCode: -1, stdout: "" };
  if (launch.exitCode === 0)
    await helperRun(["cleanup", runFolder], stateEnvironment);
  return {
    scenario,
    runFolder,
    launchExit: launch.exitCode,
    driveExit: drive.exitCode,
    driveMessage: envelopeMessage(
      launch.exitCode === 0 ? drive.stdout : launch.stdout,
    ),
    reportMessage: envelopeMessage(report.stdout),
    stations: report.exitCode === 0 ? stationRows(report.stdout) : [],
    seconds: Math.round(performance.now() - started) / 1000,
  };
}

const settings = readSettings();
const scenarios = readdirSync(join(repository, scenarioFolder))
  .filter((name) => name.endsWith(".json"))
  .map((name) => basename(name, ".json"))
  .toSorted();
const unsettled = scenarios.filter((name) => !settings.has(name));
const orphaned = [...settings.keys()].filter(
  (name) => !scenarios.includes(name),
);
if (unsettled.length > 0 || orphaned.length > 0) {
  process.stderr.write(
    `${settingsPath} must name every scenario once. Missing: ${unsettled.join(", ") || "none"}. Without a scenario file: ${orphaned.join(", ") || "none"}.\n`,
  );
  process.exit(3);
}

const runsFolder =
  process.env["VERIFY_RUNS_FOLDER"] ?? mkdtempSync(join(tmpdir(), "vcli."));
mkdirSync(runsFolder, { recursive: true });
const outcomes = await Promise.all(
  scenarios.map((scenario) => {
    const entry = settings.get(scenario);
    if (entry === undefined) throw new Error(`No settings for ${scenario}.`);
    return driveScenario(runsFolder, scenario, entry);
  }),
);
writeFileSync(
  join(runsFolder, "summary.json"),
  `${JSON.stringify(outcomes, null, 2)}\n`,
);
for (const outcome of outcomes)
  process.stdout.write(
    `${outcome.driveExit === 0 ? "MET  " : "UNMET"} ${outcome.scenario} (${String(outcome.seconds)} s): ${outcome.driveMessage} ${outcome.reportMessage}\n`,
  );
const failed = outcomes.filter((outcome) => outcome.driveExit !== 0);
process.stdout.write(
  `${String(outcomes.length - failed.length)} of ${String(outcomes.length)} scenarios met. Runs and evidence: ${runsFolder}\n`,
);
process.exit(failed.length === 0 ? 0 : 1);
