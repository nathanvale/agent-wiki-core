import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wikiCoreFor, wikiStateFolders } from "agent-wiki-core/commands";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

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

function generatedValidSuites(): readonly string[] {
  const heads = ["a", "Z", "0", "9", "suite", "example", "org2"] as const;
  const tails = ["", "1", ".com", "-cli", "_v2", ".a-b_0"] as const;
  const suites: string[] = [];
  for (let index = 0; index < 42; index += 1) {
    const head = heads[index % heads.length] ?? "suite";
    const firstTail = tails[index % tails.length] ?? "";
    const secondTail = tails[(index * 3 + 1) % tails.length] ?? "";
    suites.push(`${head}${firstTail}${secondTail}`);
  }
  return suites;
}

function generatedInvalidSuites(): readonly string[] {
  return [
    "",
    ".",
    "..",
    ".hidden",
    "-leading-dash",
    "_leading-underscore",
    "a/b",
    "/leading-slash",
    "trailing-slash/",
    "a\\b",
    "has space",
    " leading-space",
    "trailing-space ",
    "colon:char",
    "null\0byte",
    "café",
    "a".repeat(129),
  ];
}

afterEach(() => {
  while (createdFolders.length > 0) {
    const folder = createdFolders.pop();
    if (folder !== undefined) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
});

describe("wikiStateFolders suite option", () => {
  test("places state and itemStore under <XDG_STATE_HOME>/<suite>/<cli> when suite is given", () => {
    const xdgHome = createTempFolder("wcore-505-xdg-");

    const exampleSuite = wikiStateFolders(
      "example-cli",
      { XDG_STATE_HOME: xdgHome },
      { suite: "example-suite" },
    );
    expect(exampleSuite).toEqual({
      resolved: true,
      state: join(xdgHome, "example-suite", "example-cli", "state"),
      itemStore: join(xdgHome, "example-suite", "example-cli", "item-store"),
    });

    const domainSuite = wikiStateFolders(
      "agent-wiki-cli",
      { XDG_STATE_HOME: xdgHome },
      { suite: "nathanvale.com" },
    );
    expect(domainSuite).toEqual({
      resolved: true,
      state: join(xdgHome, "nathanvale.com", "agent-wiki-cli", "state"),
      itemStore: join(
        xdgHome,
        "nathanvale.com",
        "agent-wiki-cli",
        "item-store",
      ),
    });

    const oneChar = wikiStateFolders(
      "example-cli",
      { XDG_STATE_HOME: xdgHome },
      { suite: "a" },
    );
    expect(oneChar).toEqual({
      resolved: true,
      state: join(xdgHome, "a", "example-cli", "state"),
      itemStore: join(xdgHome, "a", "example-cli", "item-store"),
    });

    const maxLenSuite = "a".repeat(128);
    const maxLen = wikiStateFolders(
      "example-cli",
      { XDG_STATE_HOME: xdgHome },
      { suite: maxLenSuite },
    );
    expect(maxLen).toEqual({
      resolved: true,
      state: join(xdgHome, maxLenSuite, "example-cli", "state"),
      itemStore: join(xdgHome, maxLenSuite, "example-cli", "item-store"),
    });
  });

  test("keeps default paths when options object omits suite", () => {
    const xdgHome = createTempFolder("wcore-505-nosuite-");
    const wikiRoot = createWikiRoot("wcore-505-wiki-");

    const viaOptions = wikiStateFolders(
      "example-cli",
      { XDG_STATE_HOME: xdgHome },
      { wikiRoot },
    );
    expect(viaOptions).toEqual({
      resolved: true,
      state: join(xdgHome, "example-cli", "state"),
      itemStore: join(xdgHome, "example-cli", "item-store"),
    });
  });

  test("<CLI>_STATE_DIR wins over suite and without suite", () => {
    const xdgHome = createTempFolder("wcore-505-xdg-");
    const overrideFolder = createTempFolder("wcore-505-override-");

    const withoutSuite = wikiStateFolders("example-cli", {
      XDG_STATE_HOME: xdgHome,
      EXAMPLE_CLI_STATE_DIR: overrideFolder,
    });
    expect(withoutSuite).toEqual({
      resolved: true,
      state: join(overrideFolder, "state"),
      itemStore: join(overrideFolder, "item-store"),
    });

    const withSuite = wikiStateFolders(
      "example-cli",
      {
        XDG_STATE_HOME: xdgHome,
        EXAMPLE_CLI_STATE_DIR: overrideFolder,
      },
      { suite: "example-suite" },
    );
    expect(withSuite).toEqual({
      resolved: true,
      state: join(overrideFolder, "state"),
      itemStore: join(overrideFolder, "item-store"),
    });
  });

  test("refuses a suite path that lands inside the wiki root", () => {
    const wikiRoot = createWikiRoot("wcore-505-inside-");
    const result = wikiStateFolders(
      "example-cli",
      { XDG_STATE_HOME: join(wikiRoot, "xdg") },
      { wikiRoot, suite: "example-suite" },
    );
    expect(result.resolved).toBe(false);
    if (result.resolved) return;
    expect(result.message).toContain("inside a wiki root");
    expect(result.message).toContain("Repair:");
  });

  test("refuses every invalid suite case alone, even when <CLI>_STATE_DIR is set", () => {
    const xdgHome = createTempFolder("wcore-505-bad-xdg-");
    const overrideFolder = createTempFolder("wcore-505-bad-override-");

    for (const badSuite of generatedInvalidSuites()) {
      const result = wikiStateFolders(
        "example-cli",
        {
          XDG_STATE_HOME: xdgHome,
          EXAMPLE_CLI_STATE_DIR: overrideFolder,
        },
        { suite: badSuite },
      );
      expect(
        result.resolved,
        `expected suite "${badSuite}" to be refused`,
      ).toBe(false);
      if (result.resolved) continue;
      expect(result.message).toContain("suite");
      expect(result.message).toContain("Repair:");
    }
  });

  test("property check: generated valid suites nest under XDG_STATE_HOME and respect <CLI>_STATE_DIR", () => {
    const xdgHome = createTempFolder("wcore-505-prop-xdg-");
    const overrideFolder = createTempFolder("wcore-505-prop-override-");
    const validSuites = generatedValidSuites();
    expect(validSuites.length).toBeGreaterThanOrEqual(42);

    for (const suite of validSuites) {
      const nested = wikiStateFolders(
        "example-cli",
        { XDG_STATE_HOME: xdgHome },
        { suite },
      );
      expect(nested).toEqual({
        resolved: true,
        state: join(xdgHome, suite, "example-cli", "state"),
        itemStore: join(xdgHome, suite, "example-cli", "item-store"),
      });

      const overridden = wikiStateFolders(
        "example-cli",
        {
          XDG_STATE_HOME: xdgHome,
          EXAMPLE_CLI_STATE_DIR: overrideFolder,
        },
        { suite },
      );
      expect(overridden).toEqual({
        resolved: true,
        state: join(overrideFolder, "state"),
        itemStore: join(overrideFolder, "item-store"),
      });
    }
  });
});

describe("wikiCoreFor suite validation at mount", () => {
  test("refuses invalid suite values at mount naming the problem and repair", () => {
    for (const badSuite of generatedInvalidSuites()) {
      let thrown: unknown = null;
      try {
        wikiCoreFor("example-cli", {
          repoRoot: root,
          environment: {},
          suite: badSuite,
        });
      } catch (error) {
        thrown = error;
      }
      expect(
        thrown,
        `expected wikiCoreFor to throw for suite "${badSuite}"`,
      ).toBeInstanceOf(Error);
      if (!(thrown instanceof Error)) continue;
      expect(thrown.message).toContain("suite");
      expect(thrown.message).toContain("Repair:");
    }
  });
});
