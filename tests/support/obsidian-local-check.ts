import { minimumObsidianVersionOracle } from "./example-oracles.ts";
import { compareCodeUnits } from "./files.ts";
import { runGitCommand } from "./git-command.ts";
import { openObsidianDoor } from "./obsidian-cli.ts";
import type { ObsidianDoor } from "./obsidian-cli.ts";
import { expectedSavedViewsOracle } from "./obsidian-expected-paths.ts";

export const obsidianVaultIdEnv = "OBSIDIAN_VAULT_ID";
export const obsidianFixtureFolderEnv = "OBSIDIAN_FIXTURE_FOLDER";

type ObsidianLocalCheckStep = {
  readonly step: "vault-guard" | "version" | "saved-views" | "git-status";
  readonly ok: boolean;
  readonly detail: string;
  readonly repair?: string;
};

type ObsidianLocalCheckReport = {
  readonly ok: boolean;
  readonly steps: readonly ObsidianLocalCheckStep[];
};

type VersionParts = readonly [number, number, number];

export function obsidianLocalCheckUsage(): string {
  return [
    "Local Obsidian check (requires the desktop Obsidian app running).",
    "",
    "Environment variables:",
    `  ${obsidianVaultIdEnv}        Obsidian vault id or name for the opened fixture wiki`,
    `  ${obsidianFixtureFolderEnv}  Path to the fixture folder built by obsidian-wiki.ts`,
    "",
    "Setup:",
    "  1. Build the fixture wiki:",
    "     bun tests/support/obsidian-wiki.ts <folder>",
    "  2. Open <folder> as a vault in Obsidian and enable the command-line tool in Obsidian settings.",
    "  3. Run this check:",
    `     ${obsidianVaultIdEnv}=<vault-id> ${obsidianFixtureFolderEnv}=<folder> bun run check:obsidian`,
  ].join("\n");
}

export function readObsidianLocalCheckEnv(
  env: Readonly<Record<string, string | undefined>>,
):
  | {
      readonly ok: true;
      readonly vaultId: string;
      readonly fixtureFolder: string;
    }
  | { readonly ok: false; readonly message: string } {
  const vaultId = (env[obsidianVaultIdEnv] ?? "").trim();
  const fixtureFolder = (env[obsidianFixtureFolderEnv] ?? "").trim();
  const missing: string[] = [];
  if (vaultId === "") missing.push(obsidianVaultIdEnv);
  if (fixtureFolder === "") missing.push(obsidianFixtureFolderEnv);
  if (missing.length > 0) {
    return {
      ok: false,
      message: `Missing required environment variable(s): ${missing.join(", ")}.`,
    };
  }
  return { ok: true, vaultId, fixtureFolder };
}

function parseVersionParts(text: string): VersionParts | undefined {
  const match = /^\s*v?(\d+)\.(\d+)\.(\d+)(?:\b|\s|$)/.exec(text);
  if (match === null) return undefined;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    return undefined;
  }
  return [major, minor, patch];
}

function compareVersionParts(left: VersionParts, right: VersionParts): number {
  if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1;
  if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
  if (left[2] !== right[2]) return left[2] < right[2] ? -1 : 1;
  return 0;
}

export function checkObsidianVersion(
  actualText: string,
  minimumText: string = minimumObsidianVersionOracle,
):
  | { readonly ok: true; readonly version: string }
  | {
      readonly ok: false;
      readonly message: string;
      readonly repair: string;
    } {
  const actual = parseVersionParts(actualText);
  if (actual === undefined) {
    return {
      ok: false,
      message: `Could not parse Obsidian version from "${actualText.trim()}".`,
      repair: `Ensure Obsidian ${minimumText} or later is running and its command-line tool prints a semantic version.`,
    };
  }
  const minimum = parseVersionParts(minimumText);
  if (minimum === undefined) {
    return {
      ok: false,
      message: `Invalid minimum Obsidian version oracle "${minimumText}".`,
      repair: "Set minimumObsidianVersionOracle to a major.minor.patch string.",
    };
  }
  const normalized = actual.join(".");
  if (compareVersionParts(actual, minimum) < 0) {
    return {
      ok: false,
      message: `Obsidian ${normalized} is below the required minimum ${minimumText}.`,
      repair: `Upgrade Obsidian to ${minimumText} or later and rerun.`,
    };
  }
  return { ok: true, version: normalized };
}

function asPlainObject(
  value: unknown,
): Readonly<Record<string, unknown>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  return Object.fromEntries(Object.entries(value));
}

function extractLinkTargetPath(text: string): string | undefined {
  const wikilink = /^\[\[([^|\]]+)(?:\|[^\]]*)?\]\]$/.exec(text.trim());
  if (wikilink?.[1] !== undefined) return wikilink[1].trim();
  const markdownLink = /^\[[^\]]+\]\(([^)]+)\)$/.exec(text.trim());
  if (markdownLink?.[1] !== undefined) return markdownLink[1].trim();
  return undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function directPathFromRecord(
  record: Readonly<Record<string, unknown>>,
): string | undefined {
  const fromPath =
    nonEmptyString(record["file.path"]) ?? nonEmptyString(record["path"]);
  if (fromPath !== undefined) return fromPath;
  const fileValue = record["file"];
  const directFile = nonEmptyString(fileValue);
  if (directFile !== undefined) return directFile;
  const fileRecord = asPlainObject(fileValue);
  return fileRecord === undefined
    ? undefined
    : nonEmptyString(fileRecord["path"]);
}

function linkPathFromRecord(
  record: Readonly<Record<string, unknown>>,
): string | undefined {
  for (const value of Object.values(record)) {
    if (typeof value !== "string") continue;
    const linkTarget = extractLinkTargetPath(value);
    if (linkTarget !== undefined) return linkTarget;
  }
  return undefined;
}

function pathFromRow(row: unknown): string | undefined {
  const asString = nonEmptyString(row);
  if (asString !== undefined) return asString;
  const record = asPlainObject(row);
  if (record === undefined) return undefined;
  return directPathFromRecord(record) ?? linkPathFromRecord(record);
}

function unknownArrayOf(value: unknown): readonly unknown[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return Array.from<unknown>(value);
}

function rowsArrayFromJson(parsed: unknown): readonly unknown[] | undefined {
  const direct = unknownArrayOf(parsed);
  if (direct !== undefined) return direct;
  const record = asPlainObject(parsed);
  if (record === undefined) return undefined;
  for (const key of ["rows", "results", "items", "files"]) {
    const candidate = unknownArrayOf(record[key]);
    if (candidate !== undefined) return candidate;
  }
  return undefined;
}

export function parseSavedViewJsonPaths(
  jsonText: string,
  label: string,
):
  | { readonly ok: true; readonly paths: readonly string[] }
  | { readonly ok: false; readonly message: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      message: `${label}: invalid JSON from Obsidian (${detail}).`,
    };
  }
  const rows = rowsArrayFromJson(parsed);
  if (rows === undefined) {
    return {
      ok: false,
      message: `${label}: expected a JSON array of rows from Obsidian.`,
    };
  }
  const paths: string[] = [];
  for (const [index, row] of rows.entries()) {
    const extracted = pathFromRow(row);
    if (extracted === undefined) {
      return {
        ok: false,
        message: `${label}: row ${String(index)} has no recognizable note path.`,
      };
    }
    paths.push(extracted);
  }
  return { ok: true, paths };
}

export function compareSavedViewPaths(
  expectedPaths: readonly string[],
  actualPaths: readonly string[],
  label: string,
):
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly missing: readonly string[];
      readonly unexpected: readonly string[];
      readonly message: string;
    } {
  const expectedSet = new Set(expectedPaths);
  const actualSet = new Set(actualPaths);
  const missing = [...expectedSet]
    .filter((path) => !actualSet.has(path))
    .toSorted(compareCodeUnits);
  const unexpected = [...actualSet]
    .filter((path) => !expectedSet.has(path))
    .toSorted(compareCodeUnits);
  if (missing.length === 0 && unexpected.length === 0) {
    return { ok: true };
  }
  const parts: string[] = [];
  if (missing.length > 0) parts.push(`missing [${missing.join(", ")}]`);
  if (unexpected.length > 0) {
    parts.push(`unexpected [${unexpected.join(", ")}]`);
  }
  return {
    ok: false,
    missing,
    unexpected,
    message: `${label}: ${parts.join("; ")}.`,
  };
}

export function checkFixtureGitDrift(porcelainStdout: string):
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly changedFiles: readonly string[];
      readonly message: string;
      readonly repair: string;
    } {
  const changedFiles = porcelainStdout
    .split(/\r?\n/)
    .filter((line) => line.length >= 4)
    .map((line) => {
      const rest = line.slice(3).trim();
      const arrowIndex = rest.indexOf(" -> ");
      return arrowIndex === -1 ? rest : rest.slice(arrowIndex + 4).trim();
    })
    .filter((file) => file !== "")
    .toSorted(compareCodeUnits);

  if (changedFiles.length === 0) {
    return { ok: true };
  }
  return {
    ok: false,
    changedFiles,
    message: `Fixture git status is not empty; changed files: ${changedFiles.join(", ")}.`,
    repair:
      "Follow the Obsidian release refresh steps in .agents/skills/maintain-agent-wiki-core/SKILL.md to copy Obsidian's written bytes into examples/ and its test oracle with a changeset.",
  };
}

function checkAllSavedViews(
  door: ObsidianDoor,
  todayIsoDate: string,
): ObsidianLocalCheckStep {
  const specs = expectedSavedViewsOracle(todayIsoDate);
  const failures: string[] = [];

  for (const spec of specs) {
    const label = `${spec.savedViewPath} :: ${spec.viewName}`;
    const outcome = door.readSavedView({
      savedViewPath: spec.savedViewPath,
      viewName: spec.viewName,
    });
    if (!outcome.ok) {
      failures.push(`${label}: ${outcome.message} (${outcome.repair})`);
      continue;
    }
    const parsed = parseSavedViewJsonPaths(outcome.answer, label);
    if (!parsed.ok) {
      failures.push(parsed.message);
      continue;
    }
    const comparison = compareSavedViewPaths(
      spec.expectedPaths,
      parsed.paths,
      label,
    );
    if (!comparison.ok) {
      failures.push(comparison.message);
    }
  }

  if (failures.length > 0) {
    return {
      step: "saved-views",
      ok: false,
      detail: failures.join("\n  "),
      repair:
        "Inspect the failing saved view in Obsidian and reconcile examples/saved-views/ or the fixture notes.",
    };
  }
  return {
    step: "saved-views",
    ok: true,
    detail: `All ${String(specs.length)} saved views returned the expected note paths.`,
  };
}

export function runObsidianLocalCheck(input: {
  readonly vaultId: string;
  readonly fixtureFolder: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly todayIsoDate?: string;
  readonly timeoutMilliseconds?: number;
}): ObsidianLocalCheckReport {
  const steps: ObsidianLocalCheckStep[] = [];
  const opened = openObsidianDoor({
    vaultId: input.vaultId,
    fixtureFolder: input.fixtureFolder,
    env: input.env,
    timeoutMilliseconds: input.timeoutMilliseconds,
  });
  if (!opened.ok) {
    steps.push({
      step: "vault-guard",
      ok: false,
      detail: opened.message,
      repair: opened.repair,
    });
    return { ok: false, steps };
  }
  steps.push({
    step: "vault-guard",
    ok: true,
    detail: `Vault "${opened.door.vaultId}" matches ${opened.door.fixtureFolder}.`,
  });

  const versionOutcome = opened.door.version();
  if (!versionOutcome.ok) {
    steps.push({
      step: "version",
      ok: false,
      detail: versionOutcome.message,
      repair: versionOutcome.repair,
    });
    return { ok: false, steps };
  }
  const versionCheck = checkObsidianVersion(versionOutcome.answer);
  if (!versionCheck.ok) {
    steps.push({
      step: "version",
      ok: false,
      detail: versionCheck.message,
      repair: versionCheck.repair,
    });
    return { ok: false, steps };
  }
  steps.push({
    step: "version",
    ok: true,
    detail: `Obsidian ${versionCheck.version} meets minimum ${minimumObsidianVersionOracle}.`,
  });

  const todayIsoDate =
    input.todayIsoDate ?? new Date().toISOString().slice(0, 10);
  const viewsStep = checkAllSavedViews(opened.door, todayIsoDate);
  steps.push(viewsStep);
  if (!viewsStep.ok) {
    return { ok: false, steps };
  }

  const statusRun = runGitCommand(opened.door.fixtureFolder, [
    "status",
    "--porcelain",
  ]);
  if (statusRun.exitCode !== 0) {
    steps.push({
      step: "git-status",
      ok: false,
      detail: `git status --porcelain exited ${String(statusRun.exitCode)}: ${statusRun.stderr.trim()}`,
      repair:
        "Ensure the fixture folder was initialized as a git repository via `bun tests/support/obsidian-wiki.ts <folder>`.",
    });
    return { ok: false, steps };
  }
  const drift = checkFixtureGitDrift(statusRun.stdout);
  if (!drift.ok) {
    steps.push({
      step: "git-status",
      ok: false,
      detail: drift.message,
      repair: drift.repair,
    });
    return { ok: false, steps };
  }
  steps.push({
    step: "git-status",
    ok: true,
    detail: "Fixture git status is empty.",
  });
  return { ok: true, steps };
}

export function formatObsidianLocalCheckReport(
  report: ObsidianLocalCheckReport,
): string {
  const lines: string[] = [];
  for (const step of report.steps) {
    const status = step.ok ? "PASS" : "FAIL";
    lines.push(`[${status}] ${step.step}: ${step.detail}`);
    if (step.repair !== undefined) {
      lines.push(`  Repair: ${step.repair}`);
    }
  }
  return lines.join("\n");
}
