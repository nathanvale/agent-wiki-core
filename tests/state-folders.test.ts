import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wikiStateFolders } from "agent-wiki-core/commands";
import { stateFolderEnvironmentVariables } from "../src/shared/state-folders.ts";
import {
  captureProcess,
  exitCodeOf,
  root,
  testTimeoutForCommands,
} from "./support/fixture-process.ts";
import { parseJsonRecord, readObject } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";

const createdFolders: string[] = [];

function createTempFolder(prefix: string): string {
  const folder = testFolder(prefix);
  createdFolders.push(folder);
  return folder;
}

function createWikiRoot(prefix: string): string {
  const wikiRoot = createTempFolder(prefix);
  mkdirSync(join(wikiRoot, "wiki"), { recursive: true });
  writeFileSync(join(wikiRoot, "family-table.json"), "{}\n");
  return wikiRoot;
}

function runCoreStateReport(
  environmentOverrides: Readonly<Record<string, string | undefined>>,
): {
  readonly exitCode: number;
  readonly output: string;
  readonly envelope: Record<string, unknown>;
} {
  const baseEnv: Record<string, string | undefined> = { ...process.env };
  delete baseEnv["AGENT_WIKI_CORE_STATE_DIR"];
  delete baseEnv["XDG_STATE_HOME"];
  const env: Record<string, string | undefined> = {
    ...baseEnv,
    ...environmentOverrides,
  };
  const cliPath = join(root, "src/cli.ts");
  const command = [
    process.execPath,
    "--no-env-file",
    "run",
    cliPath,
    "state",
    "report",
    "--json",
  ];
  const label = `Command ${command.join(" ")}`;
  const run = captureProcess({
    command,
    label,
    cwd: root,
    env,
  });
  const exitCode = exitCodeOf(run, label);
  const envelope = parseJsonRecord(run.stdout, "state report json stdout");
  return { exitCode, output: `${run.stderr}${run.stdout}`, envelope };
}

function readStoreConditionIds(envelope: Record<string, unknown>): string[] {
  const result = readObject(envelope["result"], "envelope.result", (r) => r);
  const data = readObject(result["data"], "envelope.result.data", (r) => r);
  const rawConditions = Array.isArray(data["storeConditions"])
    ? data["storeConditions"]
    : [];
  return rawConditions.map((entry) => {
    const condition = readObject(entry, "storeCondition", (r) => r);
    return String(condition["storeId"]);
  });
}

function generatedCliNames(): readonly string[] {
  const segments = [
    "a",
    "wiki",
    "core",
    "cli2",
    "MyApp",
    "99",
    "x0y",
    "notes",
  ] as const;
  const separators = ["-", "--", "_", ".", "/", ".-", " "] as const;
  const names: string[] = [];
  for (let index = 0; index < 48; index += 1) {
    const first = segments[index % segments.length] ?? "wiki";
    const second = segments[(index * 3 + 1) % segments.length] ?? "core";
    const separator = separators[index % separators.length] ?? "-";
    if (index % 4 === 0) {
      names.push(first);
    } else if (index % 4 === 1) {
      names.push(`${first}${separator}${second}`);
    } else if (index % 4 === 2) {
      const third = segments[(index * 5 + 2) % segments.length] ?? "cli";
      const secondSeparator =
        separators[(index + 2) % separators.length] ?? "_";
      names.push(`${first}${separator}${second}${secondSeparator}${third}`);
    } else {
      names.push(`${separator}${first}${separator}${second}${separator}`);
    }
  }
  return names;
}

afterEach(() => {
  while (createdFolders.length > 0) {
    const folder = createdFolders.pop();
    if (folder !== undefined) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

describe("wikiStateFolders per-CLI override", () => {
  test("derives <CLI>_STATE_DIR and lists it with XDG_STATE_HOME and HOME", () => {
    expect(stateFolderEnvironmentVariables("agent-wiki-core")).toEqual([
      "AGENT_WIKI_CORE_STATE_DIR",
      "XDG_STATE_HOME",
      "HOME",
    ]);
    expect(stateFolderEnvironmentVariables("my--wiki.cli_2")).toEqual([
      "MY_WIKI_CLI_2_STATE_DIR",
      "XDG_STATE_HOME",
      "HOME",
    ]);
  });

  test("pins agent-wiki-cli to AGENT_WIKI_CLI_STATE_DIR through wikiStateFolders", () => {
    const overrideFolder = createTempFolder("wcore-agent-wiki-cli-override-");
    expect(
      wikiStateFolders("agent-wiki-cli", {
        AGENT_WIKI_CLI_STATE_DIR: overrideFolder,
      }),
    ).toEqual({
      resolved: true,
      state: join(overrideFolder, "state"),
      itemStore: join(overrideFolder, "item-store"),
    });
    expect(stateFolderEnvironmentVariables("agent-wiki-cli")).toEqual([
      "AGENT_WIKI_CLI_STATE_DIR",
      "XDG_STATE_HOME",
      "HOME",
    ]);
  });

  test("uses normalized override folder for state and itemStore even when XDG_STATE_HOME and HOME are unset or relative", () => {
    const base = createTempFolder("wcore-state-override-");
    const unnormalized = `${base}/nested/../chosen/./folder/`;
    const expectedBase = join(base, "chosen", "folder");

    const withUnsetDefaults = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: unnormalized,
    });
    expect(withUnsetDefaults).toEqual({
      resolved: true,
      state: join(expectedBase, "state"),
      itemStore: join(expectedBase, "item-store"),
    });

    const withRelativeDefaults = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: unnormalized,
      XDG_STATE_HOME: "relative/xdg",
      HOME: "relative/home",
    });
    expect(withRelativeDefaults).toEqual({
      resolved: true,
      state: join(expectedBase, "state"),
      itemStore: join(expectedBase, "item-store"),
    });

    const otherXdg = createTempFolder("wcore-state-xdg-");
    const overridingValidXdg = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: expectedBase,
      XDG_STATE_HOME: otherXdg,
      HOME: otherXdg,
    });
    expect(overridingValidXdg).toEqual({
      resolved: true,
      state: join(expectedBase, "state"),
      itemStore: join(expectedBase, "item-store"),
    });
  });

  test("refuses an empty override without falling back to XDG_STATE_HOME or HOME", () => {
    const fallbackHome = createTempFolder("wcore-state-fallback-");
    const result = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: "",
      XDG_STATE_HOME: fallbackHome,
      HOME: fallbackHome,
    });
    expect(result.resolved).toBe(false);
    if (result.resolved) return;
    expect(result.message).toContain("AGENT_WIKI_CORE_STATE_DIR");
    expect(result.message).toContain("is empty");
    expect(result.message).toContain("must be an absolute path");
    expect(result.message).toContain("outside any wiki root");
    expect(result.message).toContain("unset it");
  });

  test("refuses a whitespace-only override without falling back to XDG_STATE_HOME or HOME", () => {
    const fallbackHome = createTempFolder("wcore-state-fallback-");
    const result = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: "   \t\n ",
      XDG_STATE_HOME: fallbackHome,
      HOME: fallbackHome,
    });
    expect(result.resolved).toBe(false);
    if (result.resolved) return;
    expect(result.message).toContain("AGENT_WIKI_CORE_STATE_DIR");
    expect(result.message).toContain("is empty");
    expect(result.message).toContain("must be an absolute path");
    expect(result.message).toContain("outside any wiki root");
    expect(result.message).toContain("unset it");
  });

  test("refuses a relative override without falling back to XDG_STATE_HOME or HOME", () => {
    const fallbackHome = createTempFolder("wcore-state-fallback-");
    const result = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: "relative/state-dir",
      XDG_STATE_HOME: fallbackHome,
      HOME: fallbackHome,
    });
    expect(result.resolved).toBe(false);
    if (result.resolved) return;
    expect(result.message).toContain("AGENT_WIKI_CORE_STATE_DIR");
    expect(result.message).not.toContain("is empty");
    expect(result.message).toContain("must be an absolute path");
    expect(result.message).toContain("outside any wiki root");
    expect(result.message).toContain("unset it");
  });

  test("refuses a leading-space absolute-looking override as not absolute without falling back", () => {
    const fallbackHome = createTempFolder("wcore-state-fallback-");
    const result = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: ` ${fallbackHome}`,
      XDG_STATE_HOME: fallbackHome,
      HOME: fallbackHome,
    });
    expect(result.resolved).toBe(false);
    if (result.resolved) return;
    expect(result.message).toContain("AGENT_WIKI_CORE_STATE_DIR");
    expect(result.message).not.toContain("is empty");
    expect(result.message).toContain("must be an absolute path");
    expect(result.message).toContain("outside any wiki root");
    expect(result.message).toContain("unset it");
  });

  test("preserves a trailing space on an absolute override in state and itemStore", () => {
    const base = createTempFolder("wcore-state-trailing-space-");
    const trailingSpaceFolder = `${base}/wiki-state `;
    const result = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: trailingSpaceFolder,
    });
    expect(result).toEqual({
      resolved: true,
      state: `${trailingSpaceFolder}/state`,
      itemStore: `${trailingSpaceFolder}/item-store`,
    });
  });

  test("refuses an override folder inside a wiki root and names the override variable", () => {
    const wikiRoot = createWikiRoot("wcore-wiki-root-");
    const insideWiki = join(wikiRoot, "sub-state");

    const explicitRootRefusal = wikiStateFolders(
      "agent-wiki-core",
      { AGENT_WIKI_CORE_STATE_DIR: insideWiki },
      wikiRoot,
    );
    expect(explicitRootRefusal.resolved).toBe(false);
    if (explicitRootRefusal.resolved) return;
    expect(explicitRootRefusal.message).toContain("inside a wiki root");
    expect(explicitRootRefusal.message).toContain("AGENT_WIKI_CORE_STATE_DIR");
    expect(explicitRootRefusal.message).not.toContain("XDG_STATE_HOME");

    const discoveredRootRefusal = wikiStateFolders("agent-wiki-core", {
      AGENT_WIKI_CORE_STATE_DIR: insideWiki,
    });
    expect(discoveredRootRefusal.resolved).toBe(false);
    if (discoveredRootRefusal.resolved) return;
    expect(discoveredRootRefusal.message).toContain("inside a wiki root");
    expect(discoveredRootRefusal.message).toContain(
      "AGENT_WIKI_CORE_STATE_DIR",
    );
  });

  test("refuses when override folder, state, or item-store resolves inside a wiki root through a symlink", () => {
    const wikiRoot = createWikiRoot("wcore-wiki-symlink-");
    const outsideBase = createTempFolder("wcore-outside-symlink-");

    const linkedOverride = join(outsideBase, "linked-override");
    symlinkSync(wikiRoot, linkedOverride);
    const linkedOverrideResult = wikiStateFolders(
      "agent-wiki-core",
      { AGENT_WIKI_CORE_STATE_DIR: linkedOverride },
      wikiRoot,
    );
    expect(linkedOverrideResult.resolved).toBe(false);
    if (!linkedOverrideResult.resolved) {
      expect(linkedOverrideResult.message).toContain(
        "AGENT_WIKI_CORE_STATE_DIR",
      );
      expect(linkedOverrideResult.message).toContain("inside a wiki root");
    }

    const withLinkedState = join(outsideBase, "with-linked-state");
    mkdirSync(withLinkedState, { recursive: true });
    symlinkSync(join(wikiRoot, "wiki"), join(withLinkedState, "state"));
    const linkedStateResult = wikiStateFolders(
      "agent-wiki-core",
      { AGENT_WIKI_CORE_STATE_DIR: withLinkedState },
      wikiRoot,
    );
    expect(linkedStateResult.resolved).toBe(false);
    if (!linkedStateResult.resolved) {
      expect(linkedStateResult.message).toContain("AGENT_WIKI_CORE_STATE_DIR");
      expect(linkedStateResult.message).toContain("inside a wiki root");
    }

    const withLinkedItemStore = join(outsideBase, "with-linked-item-store");
    mkdirSync(withLinkedItemStore, { recursive: true });
    symlinkSync(
      join(wikiRoot, "wiki"),
      join(withLinkedItemStore, "item-store"),
    );
    const linkedItemStoreResult = wikiStateFolders(
      "agent-wiki-core",
      { AGENT_WIKI_CORE_STATE_DIR: withLinkedItemStore },
      wikiRoot,
    );
    expect(linkedItemStoreResult.resolved).toBe(false);
    if (!linkedItemStoreResult.resolved) {
      expect(linkedItemStoreResult.message).toContain(
        "AGENT_WIKI_CORE_STATE_DIR",
      );
      expect(linkedItemStoreResult.message).toContain("inside a wiki root");
    }
  });

  test("preserves byte-identical paths and messages when the override variable is absent or inherited", () => {
    const xdgHome = createTempFolder("wcore-default-xdg-");
    const resolvedDefault = wikiStateFolders("agent-wiki-core", {
      XDG_STATE_HOME: xdgHome,
    });
    expect(resolvedDefault).toEqual({
      resolved: true,
      state: join(xdgHome, "agent-wiki-core", "state"),
      itemStore: join(xdgHome, "agent-wiki-core", "item-store"),
    });

    const explicitUndefined = wikiStateFolders("agent-wiki-core", {
      XDG_STATE_HOME: xdgHome,
      AGENT_WIKI_CORE_STATE_DIR: undefined,
    });
    expect(explicitUndefined).toEqual(resolvedDefault);

    const inheritedOverride: Record<string, string | undefined> = {
      XDG_STATE_HOME: xdgHome,
    };
    Reflect.setPrototypeOf(inheritedOverride, {
      AGENT_WIKI_CORE_STATE_DIR: createTempFolder("wcore-proto-override-"),
    });
    expect(wikiStateFolders("agent-wiki-core", inheritedOverride)).toEqual(
      resolvedDefault,
    );

    const missingBase = wikiStateFolders("agent-wiki-core", {});
    expect(missingBase).toEqual({
      resolved: false,
      state: "/unresolved-wiki-state/agent-wiki-core/state",
      itemStore: "/unresolved-wiki-state/agent-wiki-core/item-store",
      message:
        "The state folder cannot be resolved: neither XDG_STATE_HOME nor HOME is an absolute path. Repair: set XDG_STATE_HOME to an absolute folder and run the command again.",
    });

    const wikiRoot = createWikiRoot("wcore-default-wiki-root-");
    const defaultInsideWiki = wikiStateFolders(
      "agent-wiki-core",
      { XDG_STATE_HOME: join(wikiRoot, "xdg") },
      wikiRoot,
    );
    expect(defaultInsideWiki).toEqual({
      resolved: false,
      state: "/unresolved-wiki-state/agent-wiki-core/state",
      itemStore: "/unresolved-wiki-state/agent-wiki-core/item-store",
      message:
        "The state folder cannot be inside a wiki root. Repair: set XDG_STATE_HOME to an absolute folder outside the wiki and run the command again.",
    });
  });

  test("property check: generated CLI names derive valid override variables and leave default paths unchanged when absent", () => {
    const xdgHome = createTempFolder("wcore-prop-xdg-");
    const overrideBase = createTempFolder("wcore-prop-override-");
    const variablePattern = /^[A-Z0-9]+(_[A-Z0-9]+)*_STATE_DIR$/;
    const names = generatedCliNames();
    expect(names.length).toBeGreaterThanOrEqual(48);

    for (const cliName of names) {
      const [overrideVariable, xdgVariable, homeVariable] =
        stateFolderEnvironmentVariables(cliName);
      expect(overrideVariable).toMatch(variablePattern);
      expect(xdgVariable).toBe("XDG_STATE_HOME");
      expect(homeVariable).toBe("HOME");

      const defaultFolders = wikiStateFolders(cliName, {
        XDG_STATE_HOME: xdgHome,
      });
      expect(defaultFolders).toEqual({
        resolved: true,
        state: join(xdgHome, cliName, "state"),
        itemStore: join(xdgHome, cliName, "item-store"),
      });

      const overriddenFolders = wikiStateFolders(cliName, {
        XDG_STATE_HOME: xdgHome,
        [overrideVariable]: overrideBase,
      });
      expect(overriddenFolders).toEqual({
        resolved: true,
        state: join(overrideBase, "state"),
        itemStore: join(overrideBase, "item-store"),
      });
    }
  });
});

describe("real CLI state report with AGENT_WIKI_CORE_STATE_DIR", () => {
  test(
    "refuses a relative AGENT_WIKI_CORE_STATE_DIR and reads state from an absolute override instead of XDG_STATE_HOME",
    () => {
      const xdgHome = createTempFolder("wcore-cli-xdg-");
      const overrideFolder = createTempFolder("wcore-cli-override-");

      const xdgStoreDir = join(xdgHome, "agent-wiki-core", "item-store");
      mkdirSync(xdgStoreDir, { recursive: true });
      writeFileSync(join(xdgStoreDir, "xdg-only-store.sqlite"), "not-sqlite\n");

      const overrideStoreDir = join(overrideFolder, "item-store");
      mkdirSync(overrideStoreDir, { recursive: true });
      writeFileSync(
        join(overrideStoreDir, "override-only-store.sqlite"),
        "not-sqlite\n",
      );

      const relativeRefusal = runCoreStateReport({
        XDG_STATE_HOME: xdgHome,
        AGENT_WIKI_CORE_STATE_DIR: "relative/state-folder",
      });
      expect(relativeRefusal.exitCode, relativeRefusal.output).not.toBe(0);
      expect(String(relativeRefusal.envelope["message"])).toContain(
        "AGENT_WIKI_CORE_STATE_DIR",
      );
      const refusalResult = readObject(
        relativeRefusal.envelope["result"],
        "refusal.result",
        (r) => r,
      );
      expect(refusalResult["causeCode"]).toBe("DOMAIN_PRECONDITION_UNMET");

      const positiveControl = runCoreStateReport({
        XDG_STATE_HOME: xdgHome,
      });
      expect(positiveControl.exitCode, positiveControl.output).toBe(0);
      expect(readStoreConditionIds(positiveControl.envelope)).toEqual([
        "xdg-only-store",
      ]);

      const overridden = runCoreStateReport({
        XDG_STATE_HOME: xdgHome,
        AGENT_WIKI_CORE_STATE_DIR: overrideFolder,
      });
      expect(overridden.exitCode, overridden.output).toBe(0);
      expect(readStoreConditionIds(overridden.envelope)).toEqual([
        "override-only-store",
      ]);
    },
    testTimeoutForCommands(3),
  );
});
