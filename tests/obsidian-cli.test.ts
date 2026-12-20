import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { readStringArray } from "./support/json.ts";
import { openObsidianDoor } from "./support/obsidian-cli.ts";
import type { ObsidianDoorFailureKind } from "./support/obsidian-cli.ts";
import { testFolder } from "./support/test-folder.ts";

type FakeObsidianFixture = {
  readonly env: Readonly<Record<string, string>>;
  readonly readCalls: () => readonly (readonly string[])[];
};

function fakeObsidianProgram(scriptBody: string): FakeObsidianFixture {
  const binFolder = testFolder("obsidian-fake-bin-");
  const logPath = join(binFolder, "calls.jsonl");
  const scriptPath = join(binFolder, "obsidian");
  const source = [
    `#!${process.execPath}`,
    'import { appendFileSync } from "node:fs";',
    `appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(process.argv.slice(2)) + "\\n");`,
    scriptBody,
  ].join("\n");
  writeFileSync(scriptPath, `${source}\n`, "utf8");
  chmodSync(scriptPath, 0o755);

  const existingPath = process.env["PATH"] ?? "";
  return {
    env: {
      ...process.env,
      PATH: `${binFolder}:${existingPath}`,
    },
    readCalls: () => {
      try {
        const text = readFileSync(logPath, "utf8").trim();
        if (text === "") return [];
        return text
          .split("\n")
          .map((line) => readStringArray(JSON.parse(line), "fake call log"));
      } catch {
        return [];
      }
    },
  };
}

describe("obsidian command-line door", () => {
  test("verifies the vault path via realpathSync (including symlinks) and names the vault first on every later call", () => {
    const parent = testFolder("obsidian-door-symlink-");
    const realFixture = join(parent, "real-fixture");
    const linkFixture = join(parent, "linked-fixture");
    mkdirSync(realFixture);
    symlinkSync(realFixture, linkFixture);

    const fake = fakeObsidianProgram(`
const args = process.argv.slice(2);
if (args[1] === "vault" && args[2] === "info=path") {
  process.stdout.write(${JSON.stringify(`${realFixture}\n`)});
} else if (args[1] === "version") {
  process.stdout.write("1.15.1\\n");
} else if (args[1] === "base:query") {
  process.stdout.write('[{"file.path":"wiki/projects/sample-project.md"}]\\n');
} else {
  process.stderr.write("unexpected args: " + args.join(" "));
  process.exitCode = 1;
}
`);

    const opened = openObsidianDoor({
      vaultId: "fixture-vault",
      fixtureFolder: linkFixture,
      env: fake.env,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    expect(opened.door.fixtureFolder).toBe(realpathSync(realFixture));
    expect(opened.door.vaultPath).toBe(realpathSync(realFixture));

    const version = opened.door.version();
    expect(version).toEqual({ ok: true, answer: "1.15.1" });

    const queried = opened.door.readSavedView({
      savedViewPath: "saved-views/projects.base",
      viewName: "Projects board",
    });
    expect(queried).toEqual({
      ok: true,
      answer: '[{"file.path":"wiki/projects/sample-project.md"}]',
    });

    expect(fake.readCalls()).toEqual([
      ["vault=fixture-vault", "vault", "info=path"],
      ["vault=fixture-vault", "version"],
      [
        "vault=fixture-vault",
        "base:query",
        "path=saved-views/projects.base",
        "view=Projects board",
        "format=json",
      ],
    ]);
  });

  test("refuses when Obsidian reports a different vault path and makes no later call", () => {
    const fixtureFolder = testFolder("obsidian-door-expected-");
    const otherVaultFolder = testFolder("obsidian-door-other-");
    const fake = fakeObsidianProgram(
      `process.stdout.write(${JSON.stringify(`${otherVaultFolder}\n`)});`,
    );

    const opened = openObsidianDoor({
      vaultId: "personal-vault",
      fixtureFolder,
      env: fake.env,
    });
    expect(opened.ok).toBe(false);
    if (opened.ok) return;

    expect(opened.kind).toBe("vault-path-mismatch");
    expect(opened.message).toContain(realpathSync(fixtureFolder));
    expect(opened.message).toContain(realpathSync(otherVaultFolder));
    expect(opened.repair).toContain("Open the fixture folder");
    expect(fake.readCalls()).toEqual([
      ["vault=personal-vault", "vault", "info=path"],
    ]);
  });

  test("refuses missing fixture folder and blank inputs before calling obsidian", () => {
    const missingFolder = join(testFolder("obsidian-door-missing-"), "absent");
    const fake = fakeObsidianProgram('process.stdout.write("should not run");');

    const blankVault = openObsidianDoor({
      vaultId: "   ",
      fixtureFolder: missingFolder,
      env: fake.env,
    });
    expect(blankVault.ok).toBe(false);
    if (!blankVault.ok) {
      expect(blankVault.kind).toBe("invalid-input");
      expect(blankVault.repair.length).toBeGreaterThan(0);
    }

    const missing = openObsidianDoor({
      vaultId: "fixture-vault",
      fixtureFolder: missingFolder,
      env: fake.env,
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.kind).toBe("fixture-folder-missing");
      expect(missing.repair).toContain("tests/support/obsidian-wiki.ts");
    }

    expect(fake.readCalls()).toEqual([]);
  });

  test("refuses when the obsidian binary is not on PATH", () => {
    const fixtureFolder = testFolder("obsidian-door-no-bin-");
    const emptyBin = testFolder("obsidian-empty-path-");

    const opened = openObsidianDoor({
      vaultId: "fixture-vault",
      fixtureFolder,
      env: { ...process.env, PATH: emptyBin },
    });
    expect(opened.ok).toBe(false);
    if (opened.ok) return;

    expect(opened.kind).toBe("obsidian-not-found");
    expect(opened.repair).toContain("Obsidian");
  });

  test("refuses known Obsidian refusal texts across exit codes, streams, and casings", () => {
    const fixtureFolder = testFolder("obsidian-door-refusals-");
    const refusalCases: readonly {
      readonly text: string;
      readonly expectedKind: ObsidianDoorFailureKind;
    }[] = [
      {
        text: "CLI is not enabled in Obsidian settings.",
        expectedKind: "cli-not-enabled",
      },
      {
        text: "Command-line interface NOT ENABLED.",
        expectedKind: "cli-not-enabled",
      },
      {
        text: "Unable to find Obsidian installation.",
        expectedKind: "obsidian-not-found",
      },
      {
        text: "error: unable to find obsidian",
        expectedKind: "obsidian-not-found",
      },
    ];
    const exitCodes = [0, 1] as const;
    const streams = ["stdout", "stderr"] as const;

    for (const refusalCase of refusalCases) {
      for (const exitCode of exitCodes) {
        for (const stream of streams) {
          const fake = fakeObsidianProgram(
            `process.${stream}.write(${JSON.stringify(`${refusalCase.text}\n`)}); process.exitCode = ${String(exitCode)};`,
          );
          const opened = openObsidianDoor({
            vaultId: "fixture-vault",
            fixtureFolder,
            env: fake.env,
          });
          expect(
            opened.ok,
            `${refusalCase.text} exit=${String(exitCode)} ${stream}`,
          ).toBe(false);
          if (!opened.ok) {
            expect(
              opened.kind,
              `${refusalCase.text} exit=${String(exitCode)} ${stream}`,
            ).toBe(refusalCase.expectedKind);
            expect(opened.repair.length).toBeGreaterThan(0);
          }
        }
      }
    }
  });

  test("refuses non-zero exit codes and refusal text on later calls through the opened door", () => {
    const fixtureFolder = testFolder("obsidian-door-later-failure-");
    const fake = fakeObsidianProgram(`
const args = process.argv.slice(2);
if (args[1] === "vault" && args[2] === "info=path") {
  process.stdout.write(${JSON.stringify(`${fixtureFolder}\n`)});
} else if (args[1] === "version") {
  process.stdout.write("CLI not enabled\\n");
  process.exitCode = 0;
} else {
  process.stderr.write("unknown view\\n");
  process.exitCode = 1;
}
`);

    const opened = openObsidianDoor({
      vaultId: "fixture-vault",
      fixtureFolder,
      env: fake.env,
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    const version = opened.door.version();
    expect(version.ok).toBe(false);
    if (!version.ok) {
      expect(version.kind).toBe("cli-not-enabled");
      expect(version.repair).toContain("settings");
    }

    const view = opened.door.readSavedView({
      savedViewPath: "saved-views/research.base",
      viewName: "Missing",
    });
    expect(view.ok).toBe(false);
    if (!view.ok) {
      expect(view.kind).toBe("command-failed");
      expect(view.stderr).toContain("unknown view");
      expect(view.repair.length).toBeGreaterThan(0);
    }
  });
});
