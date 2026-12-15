import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildPatternRules,
  emptyPatternLists,
} from "./support/pattern-list-rules.ts";
import {
  matchingLinesForRule,
  type PatternRule,
  type PatternScanContext,
} from "./support/pattern-lists.ts";
import {
  coverTemplateOwnedHits,
  missingEntryProblems,
  scopeFolderProblems,
} from "./support/pattern-scopes.ts";
import { testFolder } from "./support/test-folder.ts";
import { root as repositoryRoot } from "./support/wiki.ts";

const allRules = buildPatternRules(emptyPatternLists);
const noContext: PatternScanContext = {
  commandRoutes: new Set<string>(),
  routeOptions: new Map<string, ReadonlySet<string>>(),
  declaredCodes: new Set<string>(),
  declaredExitCodes: new Set<number>(),
  testsTree: new Map<string, string>(),
};

function ruleOf(id: string): PatternRule {
  const rule = allRules.find((item) => item.id === id);
  if (rule === undefined) throw new Error(`No pattern rule "${id}".`);
  return rule;
}

function hitsOf(
  id: string,
  file: string,
  source: string,
  context: PatternScanContext = noContext,
): readonly number[] {
  return matchingLinesForRule(ruleOf(id), file, source, context);
}

const reachedMembers: readonly {
  readonly ruleId: string;
  readonly object: string;
  readonly members: readonly string[];
}[] = [
  {
    ruleId: "process-exit",
    object: "process",
    members: ["exit", "reallyExit"],
  },
  { ruleId: "bun-sleep", object: "Bun", members: ["sleep", "sleepSync"] },
  { ruleId: "processes", object: "Bun", members: ["spawn", "spawnSync", "$"] },
  { ruleId: "mock-module", object: "mock", members: ["module"] },
  { ruleId: "mock-module", object: "vi", members: ["mock"] },
  { ruleId: "promise-race", object: "Promise", members: ["race"] },
  { ruleId: "committed-only", object: "test", members: ["only"] },
  { ruleId: "committed-only", object: "describe", members: ["only"] },
  { ruleId: "skip-reason", object: "it", members: ["skip", "todo", "if"] },
  { ruleId: "skip-reason", object: "test", members: ["skipIf", "todoIf"] },
];

const memberShapes: readonly ((object: string, member: string) => string)[] = [
  (object, member) => `${object}.${member}(input);`,
  (object, member) => `${object}["${member}"](input);`,
  (object, member) => `(${object}).${member}(input);`,
  (object, member) => `(${object} as typeof ${object}).${member}(input);`,
  (object, member) => `globalThis.${object}.${member}(input);`,
  (object, member) => `globalThis["${object}"].${member}(input);`,
  (object, member) => `const { ${member}: picked } = ${object};`,
  (object, member) => `const { "${member}": picked } = ${object};`,
  (object, member) => `Reflect.get(${object}, "${member}");`,
  (object, member) => `spyOn(${object}, "${member}");`,
  (object, member) => `import picked = ${object}.${member};`,
  (object, member) => `import picked = globalThis.${object}.${member};`,
];

const escapeShapes: readonly ((object: string) => string)[] = [
  (object) => `const alias = ${object};`,
  (object) => `const { ...rest } = ${object};`,
  (object) => `const picked = ${object}[name];`,
  (object) => `Reflect.get(${object}, name);`,
  (_object) => `const picked = globalThis[name];`,
  (object) => `register(${object});`,
  (object) => `const holder = { ${object} };`,
  (object) => `import alias = ${object};`,
  (_object) => `import alias = globalThis;`,
];

describe("member reach rules match the syntax tree, not the spelling", () => {
  test("every reach shape of a refused member is refused, for every rule and member", () => {
    for (const { ruleId, object, members } of reachedMembers) {
      for (const member of members) {
        for (const shape of memberShapes) {
          const source = `const kept = 1;\n${shape(object, member)}`;
          expect(
            hitsOf(ruleId, "tests/sample.test.ts", source),
            `${ruleId}: ${source}`,
          ).toEqual([2]);
        }
      }
    }
  });

  test("the same reach shapes of an unrefused member stay allowed, so the rule is not refusing the object itself", () => {
    for (const { ruleId, object } of reachedMembers) {
      for (const shape of memberShapes) {
        const source = shape(object, "harmless");
        expect(
          hitsOf(ruleId, "tests/sample.test.ts", source),
          `${ruleId}: ${source}`,
        ).toEqual([]);
      }
    }
  });

  test("every escape of the object into a value the rule cannot follow is refused", () => {
    for (const { ruleId, object } of reachedMembers) {
      for (const shape of escapeShapes) {
        const source = `const kept = 1;\n${shape(object)}`;
        expect(
          hitsOf(ruleId, "tests/sample.test.ts", source),
          `${ruleId}: ${source}`,
        ).toEqual([2]);
      }
    }
  });

  test("a string, a comment or a type that names the member is not a reach", () => {
    for (const { ruleId, object, members } of reachedMembers) {
      for (const member of members) {
        const source = [
          `const doc = "${object}.${member}(input)";`,
          `type Reached = typeof ${object}.${member};`,
          `const note = \`${object}["${member}"]\`;`,
          `// ${object}.${member}(input);`,
          `/* ${object}["${member}"](input); */`,
        ].join("\n");
        expect(
          hitsOf(ruleId, "tests/sample.test.ts", source),
          `${ruleId}: ${source}`,
        ).toEqual([]);
      }
    }
  });
});

describe("processes rule closes the spawn dodges parked from #423", () => {
  test("each parked spawn dodge is refused", () => {
    const dodges = [
      'export { spawn } from "bun";',
      'export * from "bun";',
      "const B = Bun;\nB.spawnSync(['git']);",
      "(Bun).spawnSync(['git']);",
      "globalThis[\"Bun\"].spawn(['git']);",
      'const { "spawn": run } = Bun;',
      'const cp = process.getBuiltinModule("node:child_process");',
      'Reflect.get(Bun, "spawn");',
      "Bun[name](['git']);",
      'const bun = await import("bun");',
      'import cp = require("node:child_process");',
      'const cp = require("child_process");',
    ];
    for (const dodge of dodges) {
      expect(
        hitsOf("processes", "tests/support/sample.ts", dodge),
        dodge,
      ).not.toEqual([]);
    }
  });

  test("a computed module load is refused by built-module-loads, since no rule can see what it reaches", () => {
    for (const source of [
      "const loaded = await import(`../${name}`);",
      'const loaded = await import("./" + name);',
      "const cp = process.getBuiltinModule(name);",
    ]) {
      expect(
        hitsOf("built-module-loads", "tests/support/sample.ts", source),
        source,
      ).toEqual([1]);
    }
  });
});

describe("independent-oracle closes the dodges parked from #422", () => {
  test("an oracle file imports only other oracles and node: modules, by any load form", () => {
    const loads = [
      'const rules = require("../../src/shared/local-day/rules.ts");',
      'import rules = require("../../src/shared/local-day/rules.ts");',
      "const rules = await import(`../../src/${name}`);",
      'import { addLocalDays } from "./local-day-helpers.ts";',
      'export { addLocalDays } from "./local-day-helpers.ts";',
      'import { expect } from "bun:test";',
      'const fs = process.getBuiltinModule("node:fs");\nconst cp = process.getBuiltinModule(name);',
    ];
    for (const load of loads) {
      const source = `const kept = 1;\n${load}`;
      expect(
        hitsOf("independent-oracle", "tests/support/week-oracle.ts", source),
        load,
      ).toEqual([2 + load.split("\n").length - 1]);
    }
  });

  test("an oracle in a nested folder or at the top of tests/ is held to the oracle import rule", () => {
    const nested =
      'import { addLocalDays } from "../../../src/shared/local-day/rules.ts";';
    expect(
      hitsOf(
        "independent-oracle",
        "tests/support/oracles/week-oracle.ts",
        nested,
      ),
    ).toEqual([1]);
    const topLevel =
      'import { addLocalDays } from "../src/shared/local-day/rules.ts";';
    expect(
      hitsOf("independent-oracle", "tests/week-oracle.ts", topLevel),
    ).toEqual([1]);
  });

  test("an expected value computed by src/ through a require, an import-equals, a dynamic import, or a helper that re-exports, calls or forwards to src/ is refused, a chain past the trace depth is refused, and a self-contained helper or a module's own export behind a deep export * chain is allowed", () => {
    const testsTree = new Map<string, string>([
      [
        "tests/support/reexports.ts",
        'export { addLocalDays } from "../../src/shared/local-day/rules.ts";',
      ],
      [
        "tests/support/imports-then-exports.ts",
        'import { addLocalDays } from "../../src/shared/local-day/rules.ts";\nexport { addLocalDays };',
      ],
      [
        "tests/support/wraps.ts",
        'import { addLocalDays } from "../../src/shared/local-day/rules.ts";\nexport function nextDay(day: string): string { return addLocalDays(day, 1); }',
      ],
      ["tests/support/forwards.ts", 'export { nextDay } from "./wraps.ts";'],
      [
        "tests/support/calls-helper.ts",
        'import { nextDay } from "./wraps.ts";\nexport function twoDays(day: string): string { return nextDay(nextDay(day)); }',
      ],
      [
        "tests/support/requires.ts",
        'const rules = require("../../src/shared/local-day/rules.ts");\nexport function nextDay(day: string): string { return rules.addLocalDays(day, 1); }',
      ],
      ...[1, 2, 3, 4, 5].map((step): [string, string] => [
        `tests/support/chain-${step}.ts`,
        `export { nextDay } from "./chain-${step + 1}.ts";`,
      ]),
      [
        "tests/support/star-1.ts",
        'export * from "./star-2.ts";\nexport function nextDay(day: string): string { return `${day}+1`; }',
      ],
      ...[2, 3, 4, 5, 6].map((step): [string, string] => [
        `tests/support/star-${step}.ts`,
        `export * from "./star-${step + 1}.ts";`,
      ]),
      [
        "tests/support/chain-6.ts",
        "export function nextDay(day: string): string { return day; }",
      ],
      [
        "tests/support/own-arithmetic.ts",
        "export function nextDay(day: string): string { return `${day}+1`; }",
      ],
    ]);
    const context: PatternScanContext = {
      commandRoutes: new Set<string>(),
      routeOptions: new Map<string, ReadonlySet<string>>(),
      declaredCodes: new Set<string>(),
      declaredExitCodes: new Set<number>(),
      testsTree,
    };
    const refused = [
      'import { addLocalDays } from "./support/reexports.ts";\nconst expected = addLocalDays(day, 1);',
      'import { addLocalDays } from "./support/imports-then-exports.ts";\nexpect(actual).toBe(addLocalDays(day, 1));',
      'import { nextDay } from "./support/wraps.ts";\nconst expected = nextDay(day);',
      'import * as helpers from "./support/wraps.ts";\nexpect(actual).toBe(helpers.nextDay(day));',
      'import { nextDay } from "./support/forwards.ts";\nconst expected = nextDay(day);',
      'import { twoDays } from "./support/calls-helper.ts";\nconst expected = twoDays(day);',
      'import { nextDay } from "./support/requires.ts";\nconst expected = nextDay(day);',
      'import { nextDay } from "./support/chain-1.ts";\nconst expected = nextDay(day);',
      'const kept = 1;\nconst { addLocalDays } = require("../src/shared/local-day/rules.ts");\nconst expected = addLocalDays(day, 1);',
      'const kept = 1;\nimport rules = require("../src/shared/local-day/rules.ts");\nconst expected = rules.addLocalDays(day, 1);',
      'test("reads", async () => {\n  const rules = await import("../src/shared/local-day/rules.ts");\n  expect(actual).toBe(rules.addLocalDays(day, 1));\n});',
    ];
    for (const source of refused) {
      expect(
        hitsOf("independent-oracle", "tests/sample.test.ts", source, context),
        source,
      ).toEqual([
        source.split("\n").findLastIndex((line) => line.includes("expect")) + 1,
      ]);
    }
    const allowed =
      'import { nextDay } from "./support/own-arithmetic.ts";\nconst expected = nextDay(day);\nimport { nextDay as actualNext } from "./support/wraps.ts";\nexpect(actualNext(day)).toBe(expected);';
    expect(
      hitsOf("independent-oracle", "tests/sample.test.ts", allowed, context),
    ).toEqual([]);
    const ownExport =
      'import { nextDay } from "./support/star-1.ts";\nconst expected = nextDay(day);';
    expect(
      hitsOf("independent-oracle", "tests/sample.test.ts", ownExport, context),
      "a module's own export wins over its export * chain",
    ).toEqual([]);
  });
});

describe("pattern-list scope coverage", () => {
  test("a scope folder that holds no file is named with its scope, and a full repository passes", () => {
    const root = testFolder("pattern-scope-coverage-");
    try {
      for (const folder of [
        "src",
        "tests/support",
        "scripts",
        "skills",
        "docs",
        "examples",
      ]) {
        mkdirSync(join(root, folder), { recursive: true });
      }
      writeFileSync(
        join(root, "public-surface.json"),
        '{"templatePaths":["scripts/template-owned.ts"]}',
      );
      writeFileSync(join(root, "README.md"), "# Root\n");
      for (const file of [
        "src/a.ts",
        "tests/a.test.ts",
        "tests/support/week-oracle.ts",
        "scripts/own.ts",
        "skills/a.md",
        "docs/a.md",
        "examples/a.md",
      ]) {
        writeFileSync(join(root, file), "export const kept = 1;\n");
      }
      expect(scopeFolderProblems(root)).toEqual([]);

      rmSync(join(root, "examples"), { recursive: true });
      rmSync(join(root, "scripts/own.ts"));
      writeFileSync(
        join(root, "scripts/template-owned.ts"),
        "export const kept = 1;\n",
      );
      const problems = scopeFolderProblems(root);
      expect(problems).toHaveLength(2);
      expect(problems[0]).toContain(
        'folder scripts (*.ts, any depth, outside-template) holds no file the scope reads, so every rule over scope "scripts"',
      );
      expect(problems[1]).toContain(
        'folder examples (*.md, any depth, every-file) is missing, so every rule over scope "docs"',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a permanent or covered entry that names no file, or names a folder, is refused with its rule and list", () => {
    const root = testFolder("pattern-entry-files-");
    try {
      mkdirSync(join(root, "src/shared"), { recursive: true });
      writeFileSync(join(root, "src/shared/reader.ts"), "export {};\n");
      const rule: PatternRule = {
        ...ruleOf("promise-race"),
        permanentEntries: ["tests/support/moved-away.ts", "src/shared"],
        coveredEntries: ["src/moved-reader.ts", "src/shared/reader.ts"],
        coveredSource: "tests/support/text-reader-inputs.ts",
      };
      const problems = missingEntryProblems([rule], root);
      expect(problems).toHaveLength(3);
      expect(problems[0]).toContain(
        'permanent entry "tests/support/moved-away.ts" for promise-race',
      );
      expect(problems[0]).toContain("promiseRaceOwnerEntries");
      expect(problems[1]).toContain(
        'permanent entry "src/shared" for promise-race, and no such file exists (a folder does not count)',
      );
      expect(problems[2]).toContain(
        'tests/support/text-reader-inputs.ts:1 names covered entry "src/moved-reader.ts"',
      );
      const filed: PatternRule = {
        ...rule,
        permanentEntries: ["src/shared/reader.ts"],
        coveredEntries: ["src/shared/reader.ts"],
      };
      expect(missingEntryProblems([filed], root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a template-owned file a rule hits is covered from public-surface.json, and a rule that already reads covered entries elsewhere refuses it rather than filing it there", () => {
    const hit = "await Promise.race([a, b]);\n";
    const input = {
      fileContents: new Map([
        ["tests/support/template-race.ts", hit],
        ["tests/support/own-race.ts", hit],
        ["tests/support/template-quiet.ts", "export {};\n"],
      ]),
      templateOwnedPaths: new Set([
        "tests/support/template-race.ts",
        "tests/support/template-quiet.ts",
      ]),
      context: noContext,
    };
    const covered = coverTemplateOwnedHits(ruleOf("promise-race"), input);
    expect({
      coveredEntries: covered.coveredEntries,
      coveredSource: covered.coveredSource,
    }).toEqual({
      coveredEntries: ["tests/support/template-race.ts"],
      coveredSource: "public-surface.json",
    });
    expect(() =>
      coverTemplateOwnedHits(
        {
          ...ruleOf("promise-race"),
          coveredSource: "tests/support/elsewhere.ts",
        },
        input,
      ),
    ).toThrow(
      "promise-race already reads its covered entries from tests/support/elsewhere.ts, so the template-owned files it hits (tests/support/template-race.ts) cannot be listed beside them. Repair:",
    );
  });

  test("the promise-race and bun-sleep rules name tests/support/bounded-wait.ts, the bounded-wait owner that exists, and no other owner", () => {
    const named = ["promise-race", "bun-sleep"].map((id) => {
      const { rule, repair } = ruleOf(id);
      return {
        id,
        namesBoundedWait: `${rule} ${repair}`.includes(
          "tests/support/bounded-wait.ts",
        ),
        namesFixtureProcess: `${rule} ${repair}`.includes(
          "tests/support/fixture-process.ts",
        ),
      };
    });
    expect({
      named,
      ownerExists: existsSync(
        join(repositoryRoot, "tests/support/bounded-wait.ts"),
      ),
    }).toEqual({
      named: [
        {
          id: "promise-race",
          namesBoundedWait: true,
          namesFixtureProcess: false,
        },
        { id: "bun-sleep", namesBoundedWait: true, namesFixtureProcess: false },
      ],
      ownerExists: true,
    });
  });
});
