import { z } from "zod";
import { minimumObsidianVersionOracle } from "./example-oracles.ts";
import { compareCodeUnits } from "./files.ts";
import { runGitCommand } from "./git-command.ts";
import { openObsidianDoor } from "./obsidian-cli.ts";
import type { ObsidianDoor } from "./obsidian-cli.ts";
import { expectedSavedViewsOracle } from "./obsidian-expected-paths.ts";

export const obsidianVaultIdEnv = "OBSIDIAN_VAULT_ID";
export const obsidianFixtureFolderEnv = "OBSIDIAN_FIXTURE_FOLDER";

const savedViewRowSchema = z.object({
  path: z.string().trim().min(1),
});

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

export function formatLocalIsoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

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

function jsonShapeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function parseSavedViewJsonPaths(
  jsonText: string,
  label: string,
):
  | { readonly ok: true; readonly paths: readonly string[] }
  | { readonly ok: false; readonly message: string } {
  const trimmed = jsonText.trim();
  if (trimmed.startsWith("Error:")) {
    const firstLine = trimmed.split(/\r?\n/)[0] ?? trimmed;
    return {
      ok: false,
      message: `${label}: Obsidian returned an error (${firstLine}). Repair: verify that the saved view file and view name exist in the fixture vault and match examples/saved-views/.`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      message: `${label}: invalid JSON from Obsidian (${detail}).`,
    };
  }
  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      message: `${label}: expected a top-level JSON array of row objects from Obsidian, received ${jsonShapeName(parsed)}.`,
    };
  }
  const paths: string[] = [];
  for (const [index, row] of parsed.entries()) {
    const validated = savedViewRowSchema.safeParse(row);
    if (!validated.success) {
      return {
        ok: false,
        message: `${label}: row ${String(index)} must be a JSON object with a non-empty string "path" field (received ${jsonShapeName(row)}).`,
      };
    }
    paths.push(validated.data.path);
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

export function checkFixtureGitDrift(porcelainZeroStdout: string):
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly changedFiles: readonly string[];
      readonly message: string;
      readonly repair: string;
    } {
  const entries = porcelainZeroStdout.split("\0");
  const changedFiles: string[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined || entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const filePath = entry.slice(3);
    if (filePath !== "") {
      changedFiles.push(filePath);
    }
    if (
      status[0] === "R" ||
      status[0] === "C" ||
      status[1] === "R" ||
      status[1] === "C"
    ) {
      index += 1;
    }
  }
  const sortedFiles = changedFiles.toSorted(compareCodeUnits);

  if (sortedFiles.length === 0) {
    return { ok: true };
  }
  return {
    ok: false,
    changedFiles: sortedFiles,
    message: `Fixture git status is not empty; changed files: ${sortedFiles.join(", ")}.`,
    repair:
      'Follow "Obsidian version refresh" in .agents/skills/maintain-agent-wiki-core/SKILL.md to copy Obsidian\'s written bytes into examples/obsidian/ and its test oracle with a changeset.',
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
  readonly todayIsoDate: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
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

  const viewsStep = checkAllSavedViews(opened.door, input.todayIsoDate);
  steps.push(viewsStep);
  if (!viewsStep.ok) {
    return { ok: false, steps };
  }

  let statusRun: ReturnType<typeof runGitCommand>;
  try {
    statusRun = runGitCommand(
      opened.door.fixtureFolder,
      ["status", "--porcelain", "-z", "--untracked-files=all"],
      input.env === undefined ? {} : { env: input.env },
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    steps.push({
      step: "git-status",
      ok: false,
      detail,
      repair:
        "Ensure git is available on PATH and nothing holds a lock in the fixture repository, then rerun.",
    });
    return { ok: false, steps };
  }
  if (statusRun.exitCode !== 0) {
    steps.push({
      step: "git-status",
      ok: false,
      detail: `git status --porcelain -z --untracked-files=all exited ${String(statusRun.exitCode)}: ${statusRun.stderr.trim()}`,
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
