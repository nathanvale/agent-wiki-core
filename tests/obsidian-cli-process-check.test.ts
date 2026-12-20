import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collectFilesRecursively } from "./support/files.ts";
import {
  obsidianDoorPath,
  obsidianProcessCallRefusals,
  scannedRoots,
} from "./support/obsidian-process-check.ts";
import type { ObsidianProcessCallRefusal } from "./support/obsidian-process-check.ts";
import { root } from "./support/wiki.ts";

describe("obsidian command-line process check", () => {
  test("refuses planted Bun.spawnSync probe in tests/probe.test.ts and allows the same text in tests/support/obsidian-cli.ts", () => {
    const probe = 'Bun.spawnSync(["obsidian", "version"]);';

    const refused = obsidianProcessCallRefusals("tests/probe.test.ts", probe);
    expect(refused).toHaveLength(1);
    expect(refused[0]?.filePath).toBe("tests/probe.test.ts");
    expect(refused[0]?.line).toBe(1);
    expect(refused[0]?.message).toContain("tests/probe.test.ts:1");
    expect(refused[0]?.message).toContain(obsidianDoorPath);
    expect(refused[0]?.message).toContain("Repair:");

    const allowed = obsidianProcessCallRefusals(obsidianDoorPath, probe);
    expect(allowed).toEqual([]);
  });

  test("refuses one planted probe for every covered process-spawning call shape", () => {
    const probes: readonly {
      readonly label: string;
      readonly code: string;
    }[] = [
      { label: "Bun.spawn array", code: 'Bun.spawn(["obsidian", "version"]);' },
      {
        label: "Bun.spawn options object",
        code: 'Bun.spawn({ cmd: ["obsidian", "version"] });',
      },
      {
        label: "Bun.spawnSync array",
        code: 'Bun.spawnSync(["obsidian", "version"]);',
      },
      {
        label: "Bun.spawnSync options object",
        code: 'Bun.spawnSync({ cmd: ["obsidian", "version"] });',
      },
      { label: "Bun $ template", code: "$`obsidian version`;" },
      { label: "Bun.$ template", code: "Bun.$`obsidian ${arg}`;" },
      {
        label: "child_process spawn",
        code: 'spawn("obsidian", ["version"]);',
      },
      {
        label: "child_process spawnSync",
        code: 'childProcess.spawnSync("obsidian", ["version"]);',
      },
      {
        label: "child_process exec",
        code: 'exec("obsidian version");',
      },
      {
        label: "child_process execSync",
        code: 'childProcess.execSync("obsidian version");',
      },
      {
        label: "child_process execFile",
        code: 'execFile("obsidian", ["version"]);',
      },
      {
        label: "child_process execFileSync",
        code: 'childProcess.execFileSync("obsidian", ["version"]);',
      },
      {
        label: "fixture-process runProcess",
        code: 'runProcess({ command: ["obsidian", "version"], label: "probe", env: {} });',
      },
      {
        label: "fixture-process startProcess",
        code: 'startProcess({ command: ["obsidian", "version"], label: "probe", env: {} });',
      },
      {
        label: "fixture-process captureProcess",
        code: 'captureProcess({ command: ["obsidian", "version"], label: "probe", env: {} });',
      },
      {
        label: "process-runner startChild",
        code: 'startChild(["obsidian", "version"]);',
      },
      {
        label: "process-runner runChildAndWait",
        code: 'runChildAndWait(["obsidian", "version"], { limitMilliseconds: 1000, outputLimitBytes: 1024 });',
      },
      {
        label: "process-runner runWithOwnTools",
        code: 'runWithOwnTools(["obsidian", "version"], ".", {});',
      },
      {
        label: "process-runner startChildSession",
        code: 'startChildSession(["obsidian", "version"]);',
      },
      {
        label: "aliased import of child_process spawn",
        code: 'import { spawn as x } from "node:child_process";\nx("obsidian", ["version"]);',
      },
      {
        label: "aliased import of bun $",
        code: 'import { $ as sh } from "bun";\nsh`obsidian version`;',
      },
      {
        label: "renamed destructure of Bun.spawnSync",
        code: 'const { spawnSync: run } = Bun;\nrun(["obsidian", "version"]);',
      },
      {
        label: "absolute obsidian binary path",
        code: 'Bun.spawnSync(["/Applications/Obsidian.app/Contents/MacOS/obsidian", "version"]);',
      },
      {
        label: "$ template whose first word is a const string binding",
        code: 'const program = "obsidian";\n$`${program} version`;',
      },
      {
        label: "examples/nightly-run runChild command object",
        code: 'runChild({ command: ["obsidian", "version"], environment: {}, deadlineMilliseconds: 1000, stop, current });',
      },
    ];

    for (const probe of probes) {
      const refusals = obsidianProcessCallRefusals(
        "tests/probe.test.ts",
        probe.code,
      );
      expect(refusals.length, probe.label).toBe(1);
      expect(refusals[0]?.message, probe.label).toContain(obsidianDoorPath);
    }

    expect(
      obsidianProcessCallRefusals(
        "tests/probe.test.ts",
        'Bun.spawnSync(["/usr/bin/git", "status"]);',
      ),
    ).toEqual([]);
  });

  test("generated class of call shapes, constant bindings, and non-obsidian controls", () => {
    const subcommands = ["version", "vault info=path", "base:query"] as const;
    const arrayForms = [
      (expr: string) => `Bun.spawn(${expr});`,
      (expr: string) => `Bun.spawnSync(${expr});`,
      (expr: string) =>
        `runProcess({ command: ${expr}, label: "p", env: {} });`,
      (expr: string) =>
        `startProcess({ command: ${expr}, label: "p", env: {} });`,
      (expr: string) =>
        `captureProcess({ command: ${expr}, label: "p", env: {} });`,
      (expr: string) => `runChild({ command: ${expr} });`,
      (expr: string) => `startChild(${expr});`,
      (expr: string) => `runChildAndWait(${expr}, options);`,
    ] as const;

    for (const subcommand of subcommands) {
      for (const render of arrayForms) {
        const direct = render(`["obsidian", "${subcommand}"]`);
        expect(
          obsidianProcessCallRefusals("tests/generated.test.ts", direct).length,
          direct,
        ).toBe(1);

        const viaConst = `const program = "obsidian";\nconst args = [program, "${subcommand}"] as const;\n${render("args")}`;
        expect(
          obsidianProcessCallRefusals("tests/generated.test.ts", viaConst)
            .length,
          viaConst,
        ).toBe(1);

        const otherProgram = render(`["git", "${subcommand}"]`);
        expect(
          obsidianProcessCallRefusals("tests/generated.test.ts", otherProgram),
          otherProgram,
        ).toEqual([]);
      }
    }
  });

  test("scans src/, scripts/, tests/, and examples/ and refuses any obsidian call outside tests/support/obsidian-cli.ts", () => {
    expect([...scannedRoots]).toContain("examples");
    const refusals: ObsidianProcessCallRefusal[] = [];
    for (const folder of scannedRoots) {
      const files = collectFilesRecursively(join(root, folder)).filter((file) =>
        file.endsWith(".ts"),
      );
      for (const relativeFile of files) {
        const repoPath = `${folder}/${relativeFile}`;
        const text = readFileSync(join(root, repoPath), "utf8");
        refusals.push(...obsidianProcessCallRefusals(repoPath, text));
      }
    }
    expect(refusals.map((entry) => entry.message)).toEqual([]);
  });
});
