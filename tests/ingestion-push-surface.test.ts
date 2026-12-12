import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { command, commonCauses, contractFor } from "agent-cli-kernel";
import { stateAddon } from "agent-cli-kernel/addons/state";
import {
  noInput,
  stateReportIdentity,
  wikiCoreCauses,
  wikiCoreFor,
  wikiStateFolders,
} from "agent-wiki-core/commands";
import { exampleDeclarationsOracle } from "./support/ingestion.ts";
import {
  newStateHome,
  parseProcessEnvelope,
  runFixtureInProcess,
  runFixtureProcess,
} from "./support/ingestion-wiki.ts";
import {
  parseJsonRecord,
  readObject,
  readRecordArray,
  readStringArray,
} from "./support/json.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

describe("spec B check 1: kernel pin, public surface, opt-in mount and discovery", () => {
  test("kernel pin carries 0707cec2 (grouped and wrapped plain help, help on empty invocation and the notNeeded effect transaction)", () => {
    const manifest = parseJsonRecord(
      readFileSync(join(root, "package.json"), "utf8"),
      "package.json",
    );
    const deps = readObject(manifest["dependencies"], "dependencies", (r) => r);
    expect(deps["agent-cli-kernel"]).toBe(
      "github:nathanvale/agent-cli-kernel#0707cec264e519795be3397ae682ce157c52c1a3",
    );
  });

  test("recorded-surface.json lists ./commands helpers, core-mounted ingestion routes, causes and environment reads with no test-only command", () => {
    const surface = parseJsonRecord(
      readFileSync(join(root, "recorded-surface.json"), "utf8"),
      "recorded-surface.json",
    );
    const exportsMap = readObject(surface["exports"], "exports", (r) => r);
    const commandsExports = readObject(
      exportsMap["./commands"],
      "exports./commands",
      (r) => r,
    );
    expect(commandsExports["wikiStateFolders"]).toBe("value");
    expect(commandsExports["stateReportIdentity"]).toBe("value");

    const envVars = readStringArray(
      surface["environmentVariables"],
      "environmentVariables",
    );
    expect(envVars).toContain("XDG_STATE_HOME");
    expect(envVars).toContain("HOME");

    const fixtureDiscovery = readObject(
      surface["fixtureDiscovery"],
      "fixtureDiscovery",
      (r) => r,
    );
    const paths = readStringArray(
      fixtureDiscovery["availablePaths"],
      "fixtureDiscovery.availablePaths",
    );
    expect(paths).toContain("fixture-wiki.ingestion-batch.push");
    expect(paths).toContain("fixture-wiki.state.report");
    expect(paths.some((id) => id.includes(".reader."))).toBe(false);
    expect(paths.some((id) => id.includes(".plain."))).toBe(false);

    const result = readObject(
      fixtureDiscovery["result"],
      "fixtureDiscovery.result",
      (r) => r,
    );
    const data = readObject(result["data"], "fixtureDiscovery.data", (r) => r);
    const rawCommands = Array.isArray(data["commands"]) ? data["commands"] : [];
    const commands = rawCommands.map((entry) =>
      readObject(entry, "command", (r) => r),
    );
    const pushEntry = commands.find(
      (entry) =>
        readObject(entry["command"], "command", (r) => r)["commandIdentity"] ===
        "fixture-wiki.ingestion-batch.push",
    );
    expect(pushEntry).toBeDefined();
    const stations = readRecordArray(
      pushEntry?.["stations"],
      "push.stations",
      (entry) => String(entry["causeCode"]),
    );
    expect(stations).toContain("DOMAIN_INGESTION_BATCH_REFUSED");
    expect(stations).toContain("DOMAIN_INGESTION_HELD");
    expect(stations).toContain("DOMAIN_INGESTION_UNRESOLVED");
    expect(stations).toContain("DOMAIN_INGESTION_UNAVAILABLE");
    expect(stations).toContain("DOMAIN_INGESTION_UNCONFIRMED");
  });

  test(
    "fixture without ingestion omits ingestion-batch push and state report from discovery and --help",
    () => {
      const stateHome = newStateHome();
      const discovery = runFixtureProcess(
        stateHome,
        ["--discover-all", "--json"],
        { ingestion: false },
      );
      expect(discovery.exitCode, `${discovery.stderr}${discovery.stdout}`).toBe(
        0,
      );
      const envelope = parseProcessEnvelope(discovery);
      const paths = readStringArray(
        envelope["availablePaths"],
        "availablePaths",
      );
      expect(paths).not.toContain("fixture-wiki.ingestion-batch.push");
      expect(paths).not.toContain("fixture-wiki.state.report");

      const help = runFixtureProcess(stateHome, ["--help"], {
        ingestion: false,
      });
      expect(help.exitCode, help.stderr).toBe(0);
      expect(help.stdout).not.toContain("ingestion-batch push");
      expect(help.stdout).not.toContain("state report");
    },
    testTimeoutForCommands(2),
  );

  test("wikiCoreFor accepts a matching report identity and throws on a mismatched one even when both report commands are declared", () => {
    const stateHome = newStateHome();
    const environment = { XDG_STATE_HOME: stateHome, HOME: stateHome };
    const folders = wikiStateFolders("trial-wiki", environment);
    expect(folders.resolved).toBe(true);

    const matchingState = stateAddon({
      root: folders.state,
      report: stateReportIdentity("trial-wiki"),
    });
    const matched = wikiCoreFor("trial-wiki", {
      repoRoot: root,
      environment,
      ingestion: { ...exampleDeclarationsOracle, state: matchingState },
    });
    expect(
      matched.some(
        (entry) => entry.commandIdentity === "trial-wiki.ingestion-batch.push",
      ),
    ).toBe(true);

    const otherReport = command({
      identity: "trial-wiki.other.report",
      route: ["other", "report"],
      summary: "Another report command.",
      input: noInput,
      capabilities: {},
      run: (_input, context) =>
        context.result(
          {
            commandIdentity: "trial-wiki.other.report",
            causeCode: "SUCCESS_UNCHANGED" satisfies keyof typeof commonCauses,
          },
          {
            message: "Other report.",
            data: {},
            effects: {
              completed: [],
              remaining: [],
              uncertain: [],
              inventoryComplete: true,
            },
          },
        ),
    });
    const mismatchedState = stateAddon({
      root: folders.state,
      report: "trial-wiki.other.report",
    });
    expect(() =>
      contractFor({
        cli: "trial-wiki",
        commands: [
          otherReport,
          ...wikiCoreFor("trial-wiki", {
            repoRoot: root,
            environment,
            ingestion: {
              ...exampleDeclarationsOracle,
              state: mismatchedState,
            },
          }),
        ],
        causes: { ...commonCauses, ...wikiCoreCauses },
        state: mismatchedState.descriptor,
        installedAddons: ["programs", "diagnostics", "state"],
      }),
    ).toThrow("stateReportIdentity");
  });

  test("discover-command shows every ingestion handoff inspecting the same command with no arguments as ifNoResult", async () => {
    const stateHome = newStateHome();
    const discovered = await runFixtureInProcess(stateHome, [
      "--discover-command",
      "fixture-wiki.ingestion-batch.push",
    ]);
    expect(discovered.kind).toBe("envelope");
    if (discovered.kind !== "envelope") return;
    expect(discovered.exitCode, discovered.envelope.message).toBe(0);
    const data = readObject(
      discovered.envelope.result.data,
      "discover-command data",
      (r) => r,
    );
    const ifNoResultStep = readObject(
      data["ifNoResult"],
      "ifNoResult",
      (r) => r,
    );
    expect(ifNoResultStep).toEqual({
      kind: "command",
      command: "fixture-wiki.state.report",
      args: [],
    });

    const rawStations = Array.isArray(data["stations"]) ? data["stations"] : [];
    const stations = rawStations.map((entry) =>
      readObject(entry, "station", (r) => r),
    );
    const handoffStations = stations.filter((entry) => {
      const cause = String(entry["causeCode"]);
      if (!cause.startsWith("DOMAIN_INGESTION_")) return false;
      const guidance = readObject(entry["guidance"], "guidance", (r) => r);
      return Object.hasOwn(guidance, "handoff");
    });
    expect(handoffStations.length).toBe(4);
    for (const station of handoffStations) {
      const guidance = readObject(station["guidance"], "guidance", (r) => r);
      const handoff = readObject(guidance["handoff"], "handoff", (r) => r);
      expect(handoff["inspect"]).toEqual([ifNoResultStep]);
    }
  });
});
