import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { startChild, streamErrorMessage } from "./process-runner.ts";
import { refusalDocsUrl, refusalLine, runEntry } from "./refusal-entry.ts";
import { decodeStrict } from "./strict-text.ts";

const verifyHelper = join(
  "node_modules",
  "agent-cli-kernel",
  "skills",
  "verify-cli",
  "verify.ts",
);
const settingsPath = join("verify", "scenario-settings.json");
const scenariosFolder = join("verify", "scenarios");
const docs = refusalDocsUrl({ page: "entry-refusal" });

const settingsShape = z.looseObject({
  scenarios: z.record(z.string(), z.unknown()),
});

type Part = { readonly part: number; readonly parts: number };

function partOf(given: string | undefined): Part | undefined {
  if (given === undefined || given === "") return undefined;
  const [, part, parts] = /^([1-9])\/([1-9])$/.exec(given) ?? [];
  if (Number(part) <= Number(parts))
    return { part: Number(part), parts: Number(parts) };
  throw new Error(
    refusalLine({
      cause: `VERIFY_PART is ${JSON.stringify(given)}, which names no part`,
      repair: "set it to <part>/<parts>, such as 1/2, or unset it",
      docs,
    }),
  );
}

function settingsOfPart(folder: string, { part, parts }: Part): string {
  const decoded = decodeStrict(readFileSync(settingsPath));
  if (decoded.kind !== "ok")
    throw new Error(
      refusalLine({
        cause: `${settingsPath} is not UTF-8`,
        repair: "restore that file",
        docs,
      }),
      { cause: decoded.cause },
    );
  const given: unknown = JSON.parse(decoded.text);
  const settings = settingsShape.parse(given);
  const files = new Set(
    readdirSync(scenariosFolder).filter((name) => name.endsWith(".json")),
  );
  const settled = Object.keys(settings.scenarios);
  const every = new Set([
    ...settled,
    ...[...files].map((name) => name.slice(0, -".json".length)),
  ]);
  const chosen = new Set(
    [...every].toSorted().filter((_, index) => index % parts === part - 1),
  );
  mkdirSync(join(folder, "scenarios"));
  for (const name of chosen)
    if (files.has(`${name}.json`))
      copyFileSync(
        join(scenariosFolder, `${name}.json`),
        join(folder, "scenarios", `${name}.json`),
      );
  const path = join(folder, "scenario-settings.json");
  writeFileSync(
    path,
    JSON.stringify({
      ...settings,
      scenarios: Object.fromEntries(
        settled
          .filter((name) => chosen.has(name))
          .map((name) => [name, settings.scenarios[name]]),
      ),
    }),
  );
  return path;
}

async function main(): Promise<number> {
  const part = partOf(process.env.VERIFY_PART);
  if (part === undefined) return await driveScenarios(settingsPath);
  const folder = mkdtempSync(join(tmpdir(), "verify-part-"));
  try {
    return await driveScenarios(settingsOfPart(folder, part));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function driveScenarios(settings: string): Promise<number> {
  const configuredFolder = process.env.VERIFY_RUNS_FOLDER?.trim();
  const runsFolder =
    configuredFolder && configuredFolder.length > 0
      ? configuredFolder
      : join(mkdtempSync(join(tmpdir(), "verify-scenarios-")), "runs");

  const child = startChild(
    [
      process.execPath,
      "--no-env-file",
      verifyHelper,
      "drive-scenarios",
      settings,
      runsFolder,
      ...process.argv.slice(2),
    ],
    { cwd: process.cwd() },
  );

  const stop = () => child.stop();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  const finished = await child.finished;
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);

  if (finished.stdout.length > 0) process.stdout.write(finished.stdout);
  if (finished.stderr.length > 0) process.stderr.write(finished.stderr);

  if (finished.kind === "stream-error") {
    process.stderr.write(`${streamErrorMessage(finished)}\n`);
    return 1;
  }
  return finished.exitCode;
}

if (import.meta.main)
  await runEntry(
    {
      check: "verify",
      repair:
        "run bun install and then bun run verify from the repository root.",
      docs,
    },
    main,
  );
