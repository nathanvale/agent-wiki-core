import { realpathSync } from "node:fs";
import { commandTimeoutMilliseconds } from "../../scripts/test-timeout.ts";
import { captureProcess } from "./fixture-process.ts";
import type { FixtureProcessRun } from "./fixture-process.ts";

type ObsidianDoorOptions = {
  readonly vaultId: string;
  readonly fixtureFolder: string;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly timeoutMilliseconds?: number | undefined;
};

export type ObsidianDoorFailureKind =
  | "invalid-input"
  | "fixture-folder-missing"
  | "cli-not-enabled"
  | "obsidian-not-found"
  | "vault-path-mismatch"
  | "command-failed";

type ObsidianDoorFailure = {
  readonly ok: false;
  readonly kind: ObsidianDoorFailureKind;
  readonly message: string;
  readonly repair: string;
  readonly stdout: string;
  readonly stderr: string;
};

type ObsidianCallOutcome =
  | { readonly ok: true; readonly answer: string }
  | ObsidianDoorFailure;

type ObsidianSavedViewRequest = {
  readonly savedViewPath: string;
  readonly viewName: string;
};

export type ObsidianDoor = {
  readonly vaultId: string;
  readonly fixtureFolder: string;
  readonly vaultPath: string;
  readonly version: () => ObsidianCallOutcome;
  readonly readSavedView: (
    request: ObsidianSavedViewRequest,
  ) => ObsidianCallOutcome;
};

type OpenObsidianDoorOutcome =
  | { readonly ok: true; readonly door: ObsidianDoor }
  | ObsidianDoorFailure;

const defaultObsidianTimeoutMilliseconds = commandTimeoutMilliseconds;

const refusalPatterns: readonly {
  readonly needle: string;
  readonly kind: ObsidianDoorFailureKind;
  readonly message: string;
  readonly repair: string;
}[] = [
  {
    needle: "not enabled",
    kind: "cli-not-enabled",
    message: "Obsidian reported that its command-line tool is not enabled.",
    repair:
      "Enable the command-line tool in Obsidian's settings (Settings -> General -> Command line interface) and rerun.",
  },
  {
    needle: "unable to find obsidian",
    kind: "obsidian-not-found",
    message: "Obsidian could not be found by its command-line tool.",
    repair:
      "Install or start Obsidian, enable its command-line tool in settings, and ensure `obsidian` is on PATH.",
  },
];

function failure(
  kind: ObsidianDoorFailureKind,
  message: string,
  repair: string,
  stdout = "",
  stderr = "",
): ObsidianDoorFailure {
  return { ok: false, kind, message, repair, stdout, stderr };
}

function resolveRealPath(folder: string): string | undefined {
  try {
    return realpathSync(folder);
  } catch {
    return undefined;
  }
}

function refusalFromText(
  stdout: string,
  stderr: string,
): ObsidianDoorFailure | undefined {
  const combined = `${stdout}\n${stderr}`.toLowerCase();
  for (const pattern of refusalPatterns) {
    if (combined.includes(pattern.needle)) {
      return failure(
        pattern.kind,
        pattern.message,
        pattern.repair,
        stdout,
        stderr,
      );
    }
  }
  return undefined;
}

function interpretProcessRun(
  run: FixtureProcessRun,
  label: string,
): ObsidianCallOutcome {
  switch (run.kind) {
    case "timed-out":
      return failure(
        "command-failed",
        `${label} timed out after ${String(run.timeoutMilliseconds)} ms.`,
        "Ensure Obsidian is running and responsive, then rerun.",
        run.stdout,
        run.stderr,
      );
    case "signalled":
      return failure(
        "command-failed",
        `${label} ended by signal ${run.signalCode}.`,
        "Start Obsidian cleanly and rerun.",
        run.stdout,
        run.stderr,
      );
    case "exited": {
      const textRefusal = refusalFromText(run.stdout, run.stderr);
      if (textRefusal !== undefined) return textRefusal;
      if (run.exitCode !== 0) {
        const detail = run.stderr.trim() || run.stdout.trim() || "(no output)";
        return failure(
          "command-failed",
          `${label} exited ${String(run.exitCode)}: ${detail}`,
          "Start Obsidian, open the fixture folder as a vault, enable the command-line tool in settings, and rerun.",
          run.stdout,
          run.stderr,
        );
      }
      return { ok: true, answer: run.stdout.trim() };
    }
    default: {
      const unhandled: never = run;
      return unhandled;
    }
  }
}

function runObsidianWithVault(
  vaultId: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  timeoutMilliseconds: number,
): ObsidianCallOutcome {
  const command = ["obsidian", `vault=${vaultId}`, ...args];
  const label = command.join(" ");
  let run: FixtureProcessRun;
  try {
    run = captureProcess({
      command,
      label,
      env,
      timeoutMilliseconds,
    });
  } catch (error) {
    const code: unknown = Reflect.get(Object(error), "code");
    const detail = error instanceof Error ? error.message : String(error);
    if (code === "ENOENT" || detail.toLowerCase().includes("executable")) {
      return failure(
        "obsidian-not-found",
        `Could not start Obsidian command-line tool: ${detail}`,
        "Install Obsidian, enable its command-line tool in settings, and ensure `obsidian` is on PATH.",
      );
    }
    return failure(
      "command-failed",
      `Failed to run ${label}: ${detail}`,
      "Check that Obsidian is installed and running, then rerun.",
    );
  }
  return interpretProcessRun(run, label);
}

export function openObsidianDoor(
  options: ObsidianDoorOptions,
): OpenObsidianDoorOutcome {
  const vaultId = options.vaultId.trim();
  const fixtureInput = options.fixtureFolder.trim();
  if (vaultId === "" || fixtureInput === "") {
    return failure(
      "invalid-input",
      "Both vaultId and fixtureFolder must be non-empty.",
      "Provide the Obsidian vault id and the fixture folder built with `bun tests/support/obsidian-wiki.ts <folder>`.",
    );
  }

  const resolvedFixture = resolveRealPath(fixtureInput);
  if (resolvedFixture === undefined) {
    return failure(
      "fixture-folder-missing",
      `Fixture folder does not exist: ${fixtureInput}`,
      "Build the fixture with `bun tests/support/obsidian-wiki.ts <folder>`, open it as a vault in Obsidian, and pass that folder.",
    );
  }

  const env = options.env ?? process.env;
  const timeoutMilliseconds =
    options.timeoutMilliseconds ?? defaultObsidianTimeoutMilliseconds;

  const pathOutcome = runObsidianWithVault(
    vaultId,
    ["vault", "info=path"],
    env,
    timeoutMilliseconds,
  );
  if (!pathOutcome.ok) return pathOutcome;

  const reportedPath = pathOutcome.answer;
  const resolvedVault = resolveRealPath(reportedPath);
  if (resolvedVault === undefined || resolvedVault !== resolvedFixture) {
    return failure(
      "vault-path-mismatch",
      `Obsidian vault "${vaultId}" points to "${resolvedVault ?? reportedPath}", expected fixture folder "${resolvedFixture}".`,
      "Open the fixture folder as a vault in Obsidian and pass its vault id so no other vault is touched.",
      reportedPath,
      "",
    );
  }

  const door: ObsidianDoor = {
    vaultId,
    fixtureFolder: resolvedFixture,
    vaultPath: resolvedVault,
    version: () =>
      runObsidianWithVault(vaultId, ["version"], env, timeoutMilliseconds),
    readSavedView: (request) =>
      runObsidianWithVault(
        vaultId,
        [
          "base:query",
          `path=${request.savedViewPath}`,
          `view=${request.viewName}`,
          "format=json",
        ],
        env,
        timeoutMilliseconds,
      ),
  };
  return { ok: true, door };
}
