import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { calendarPatternRuleSamples } from "./support/pattern-list-calendar-checks.ts";
import { readPatternRuleSamples } from "./support/pattern-list-read-samples.ts";
import { collectCommandRoutes } from "./support/pattern-list-checks.ts";
import { buildPatternRules } from "./support/pattern-list-rules.ts";
import {
  codePatternRuleSamples,
  corePatternRuleSamples,
  extraPatternRuleSamples,
  testBodyClaimClassCases,
} from "./support/pattern-list-samples.ts";
import {
  git,
  gitFixture,
  gitTimeoutMilliseconds,
} from "./support/git-fixture.ts";
import {
  currentEntryLines,
  listGrowthProblems,
  matchingLinesForRule,
  parsePatternListsFile,
  patternListsFile,
  patternRuleProblems,
  readBasePatternLists,
} from "./support/pattern-lists.ts";
import type {
  PatternRule,
  PatternScanContext,
} from "./support/pattern-lists.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const emptyLists = {
  realClockOwnerEntries: [],
  clockPatternList: [],
  storeSetupPatternList: [],
  processPatternList: [],
  stationWordsOwnerEntries: [],
  stationWordsPatternList: [],
  textParserPatternList: [],
  markdownReadersOwnerEntries: [],
  markdownReadersPatternList: [],
  catchBindingPatternList: [],
  refusalRepairPatternList: [],
  zoneFreeDatesPatternList: [],
  oneBlockOrderOwnerEntries: [],
  oneBlockOrderPatternList: [],
  rootedWritesOwnerEntries: [],
  rootedWritesPatternList: [],
  independentOraclePatternList: [],
  scriptProcessesOwnerEntries: [],
  scriptProcessesPatternList: [],
  docCommandsPatternList: [],
  calendarClockOwnerEntries: [],
  calendarClockPatternList: [],
  calendarBrandPatternList: [],
  calendarTimeZoneOwnerEntries: [],
  calendarTimeZonePatternList: [],
  sqliteFinallyCloseOwnerEntries: [],
  sqliteFinallyClosePatternList: [],
  positionalParamClumpsPatternList: [],
  noProxyPlainTestsPatternList: [],
  testBodyClaimsPatternList: [],
  outcomeRefusalRepairPatternList: [],
  boundedFileReadsPatternList: [],
  codeUnitCompareOwnerEntries: [],
  codeUnitComparePatternList: [],
  programsInspectTruncationPatternList: [],
} as const;

const allRules = buildPatternRules(emptyLists);
const allSamples = [
  ...corePatternRuleSamples,
  ...extraPatternRuleSamples,
  ...calendarPatternRuleSamples,
  ...codePatternRuleSamples,
  ...readPatternRuleSamples,
];

const sampleContext: PatternScanContext = {
  commandRoutes: new Set<string>([
    "chapter apply",
    "chapter plan",
    "family check",
    "note check",
    "status",
  ]),
};

describe("pattern list gate rules", () => {
  test("each rule matches every forbidden form and allows safe forms", () => {
    expect(allSamples).toHaveLength(25);
    expect(allSamples.map((sample) => sample.ruleId)).toEqual(
      allRules.map((rule) => rule.id),
    );
    for (const sample of allSamples) {
      const rule = allRules.find((item) => item.id === sample.ruleId);
      expect(rule).toBeDefined();
      if (rule === undefined) continue;
      for (const forbidden of sample.mustMatch) {
        expect(
          matchingLinesForRule(
            rule,
            sample.sampleFile,
            forbidden,
            sampleContext,
          ).length,
        ).toBeGreaterThan(0);
      }
      for (const allowed of sample.mustAllow) {
        expect(
          matchingLinesForRule(rule, sample.sampleFile, allowed, sampleContext),
        ).toEqual([]);
      }
    }
  });

  test("zone-free-dates skips src/shared/local-day/ and one-block-order skips note-surface folders", () => {
    const zoneRule = allRules.find((item) => item.id === "zone-free-dates");
    const blockRule = allRules.find((item) => item.id === "one-block-order");
    expect(zoneRule).toBeDefined();
    expect(blockRule).toBeDefined();
    if (zoneRule === undefined || blockRule === undefined) return;

    expect(
      matchingLinesForRule(
        zoneRule,
        "src/shared/local-day/rules.ts",
        "const y = instant.getFullYear();",
        sampleContext,
      ),
    ).toEqual([]);

    for (const exemptFile of [
      "src/note-surface/obsidian-records.ts",
      "src/note-surface-kit/memory-read.ts",
    ]) {
      expect(
        matchingLinesForRule(
          blockRule,
          exemptFile,
          "const n = section.blocks.length + section.unmarkedBlocks.length;",
          sampleContext,
        ),
      ).toEqual([]);
    }
  });

  test("independent-oracle refuses every src/ value import, re-export and dynamic import in a tests/support oracle file", () => {
    const oracleRule = allRules.find(
      (item) => item.id === "independent-oracle",
    );
    expect(oracleRule).toBeDefined();
    if (oracleRule === undefined) return;
    const srcReaches = [
      'import { isoWeekOfLocalDay } from "../../src/shared/local-day/rules.ts";',
      'import * as contact from "../../src/contact-values/rules.ts";',
      'import rules from "../../src/shared/local-day/rules.ts";',
      'import { type LocalDay, addLocalDays } from "../../src/shared/local-day/rules.ts";',
      'import { noteNameFromTitle } from "agent-wiki-core/note-name";',
      'export { addLocalDays } from "../../src/shared/local-day/rules.ts";',
      'export * from "../../src/shared/local-day/rules.ts";',
      'const rules = await import("../../src/shared/local-day/rules.ts");',
    ];
    for (const srcReach of srcReaches) {
      expect(
        matchingLinesForRule(
          oracleRule,
          "tests/support/sample-oracle.ts",
          `const kept = 1;\n${srcReach}`,
          sampleContext,
        ),
        srcReach,
      ).toEqual([2]);
    }
  });

  test("independent-oracle allows type-only src/ imports and re-exports in a tests/support oracle file", () => {
    const oracleRule = allRules.find(
      (item) => item.id === "independent-oracle",
    );
    expect(oracleRule).toBeDefined();
    if (oracleRule === undefined) return;
    expect(
      matchingLinesForRule(
        oracleRule,
        "tests/support/sample-oracle.ts",
        [
          'import type { PrivacyLevel } from "../../src/note-surface/rules.ts";',
          'import { type LocalDay } from "../../src/shared/local-day/rules.ts";',
          'export type { LocalDay } from "../../src/shared/local-day/rules.ts";',
          'import { sortedUnique } from "./pattern-list-source-checks.ts";',
          'const local = await import("./pattern-lists.ts");',
        ].join("\n"),
        sampleContext,
      ),
    ).toEqual([]);
  });

  test("independent-oracle holds a tests/support file without oracle in its name only to the expected-value check", () => {
    const oracleRule = allRules.find(
      (item) => item.id === "independent-oracle",
    );
    expect(oracleRule).toBeDefined();
    if (oracleRule === undefined) return;
    expect(
      matchingLinesForRule(
        oracleRule,
        "tests/support/sample-fixture.ts",
        'import { addLocalDays } from "../../src/shared/local-day/rules.ts";\nexport { addLocalDays };',
        sampleContext,
      ),
    ).toEqual([]);
  });

  test("positional-param-clumps allowlists only intentKeyFor in src/note-section/section.ts and catches any arity >= 5", () => {
    const clumpRule = allRules.find(
      (item) => item.id === "positional-param-clumps",
    );
    expect(clumpRule).toBeDefined();
    if (clumpRule === undefined) return;

    expect(
      matchingLinesForRule(
        clumpRule,
        "src/note-section/section.ts",
        "export function intentKeyFor(a: string, b: string, c: string, d: string, e: string, f: string): string { return a; }",
        sampleContext,
      ),
    ).toEqual([]);

    for (const arity of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const params = Array.from(
        { length: arity },
        (_, index) => `p${String(index)}: string`,
      ).join(", ");
      const source = `export function candidate(${params}): void {}`;
      const hits = matchingLinesForRule(
        clumpRule,
        "src/note-section/section.ts",
        source,
        sampleContext,
      );
      expect(hits).toEqual(arity >= 5 ? [1] : []);
    }
  });

  test("test-body-claims catches every Bun modifier and 3-arg options form above 20 expects", () => {
    const claimsRule = allRules.find((item) => item.id === "test-body-claims");
    expect(claimsRule).toBeDefined();
    if (claimsRule === undefined) return;
    for (const item of testBodyClaimClassCases) {
      expect(
        matchingLinesForRule(
          claimsRule,
          "tests/s.test.ts",
          item.source,
          sampleContext,
        ),
      ).toEqual([...item.expectedLines]);
    }
  });

  test("bounded-file-reads flags aliased fs reader calls and allows non-fs readFile imports", () => {
    const readRule = allRules.find((item) => item.id === "bounded-file-reads");
    expect(readRule).toBeDefined();
    if (readRule === undefined) return;
    const hits = (source: string): readonly number[] =>
      matchingLinesForRule(
        readRule,
        "src/sample/reads.ts",
        source,
        sampleContext,
      );
    expect(
      hits('import { readFileSync as readRaw } from "node:fs";\nreadRaw(p);'),
    ).toEqual([1, 2]);
    expect(
      hits('import { readFile } from "./local.ts";\nreadFile("ok");'),
    ).toEqual([]);
  });

  test("collectCommandRoutes extracts literal route arrays from src files", () => {
    const routes = collectCommandRoutes(
      new Map([
        [
          "src/sample/cmd.ts",
          'export const a = { route: ["note", "check"] };\nexport const b = { route: ["status"] };\nexport const c = { route: dynamicRoute };\n',
        ],
      ]),
    );
    expect([...routes].toSorted()).toEqual(["note check", "status"]);
  });

  test("generated shrink-only checks catch unlisted breaks, stale entries, growth, duplicates and bad order", () => {
    for (const sample of allSamples) {
      const baseRule = allRules.find((item) => item.id === sample.ruleId);
      expect(baseRule).toBeDefined();
      if (baseRule === undefined) continue;

      const forbidden = sample.mustMatch[0] ?? "";
      const allowed = sample.mustAllow[0] ?? "";
      const firstFile = sample.sampleFile.replace(/(\.[^.]+)$/, "-a$1");
      const secondFile = sample.sampleFile.replace(/(\.[^.]+)$/, "-b$1");

      const emptyRule: PatternRule = {
        ...baseRule,
        permanentEntries: [],
        coveredEntries: [],
        allowedEntries: [],
      };
      const singleRule: PatternRule = {
        ...emptyRule,
        allowedEntries: [firstFile],
      };

      const unlisted = patternRuleProblems(
        emptyRule,
        new Map([[firstFile, `${allowed}\n${forbidden}\n`]]),
        new Map(),
        sampleContext,
      );
      expect(unlisted.length).toBeGreaterThan(0);
      expect(unlisted[0]).toContain(`${firstFile}:`);
      expect(unlisted[0]).toContain(baseRule.rule);
      expect(unlisted[0]).toContain(baseRule.repair);

      const stale = patternRuleProblems(
        singleRule,
        new Map([[firstFile, `${allowed}\n`]]),
        new Map([[firstFile, 14]]),
        sampleContext,
      );
      expect(stale).toHaveLength(1);
      expect(stale[0]).toContain(`${patternListsFile}:14`);
      expect(stale[0]).toContain(`delete "${firstFile}"`);

      const dupAndOrder = patternRuleProblems(
        { ...emptyRule, allowedEntries: [secondFile, firstFile, firstFile] },
        new Map([
          [firstFile, forbidden],
          [secondFile, forbidden],
        ]),
        new Map([
          [secondFile, 10],
          [firstFile, 11],
        ]),
        sampleContext,
      );
      expect(dupAndOrder).toHaveLength(2);

      const grown = listGrowthProblems(
        [singleRule],
        new Map([[baseRule.listName, []]]),
        new Map([[baseRule.listName, new Map([[firstFile, 14]])]]),
        "226f657",
      );
      expect(grown).toHaveLength(1);
      expect(grown[0]).toContain(`${patternListsFile}:14`);
      expect(grown[0]).toContain("226f657");
      expect(grown[0]).toContain(baseRule.repair);

      expect(
        listGrowthProblems(
          [emptyRule],
          new Map([[baseRule.listName, [{ value: firstFile, line: 10 }]]]),
          new Map([[baseRule.listName, new Map()]]),
          "226f657",
        ),
      ).toEqual([]);
    }
  });

  test("AST list reader refuses non-literal and missing list declarations", () => {
    expect(
      parsePatternListsFile(
        'const a: readonly string[] = ["one.ts"]; const b = ["two.ts"] as const;',
        ["a", "b"],
        "fixture.ts",
      ).ok,
    ).toBe(true);
    for (const source of [
      "const a = [dynamicPath];",
      "const a = [...otherList];",
      "const a = [`${prefix}.ts`];",
      'const a = "not-an-array.ts";',
      'const other = ["one.ts"];',
    ]) {
      expect(parsePatternListsFile(source, ["a"], "fixture.ts").ok).toBe(false);
    }
  });

  test(
    "base reader fails loudly when origin/main is missing and reads lists from a real git base",
    () => {
      const fixture = gitFixture("pattern-lists-");
      try {
        writeFileSync(join(fixture, "README.md"), "seed\n");
        git(fixture, "add", "--", "README.md");
        git(fixture, "commit", "--quiet", "-m", "seed");
        const missingBase = readBasePatternLists(fixture, "origin/main", [
          "clockPatternList",
        ]);
        expect(missingBase.ok).toBe(false);
        if (!missingBase.ok) {
          expect(missingBase.message).toContain("git fetch origin main");
        }

        const beforeFileCommit = git(fixture, "rev-parse", "HEAD");
        expect(
          readBasePatternLists(fixture, beforeFileCommit, ["clockPatternList"]),
        ).toEqual({
          ok: true,
          mergeBase: beforeFileCommit,
          lists: null,
        });

        mkdirSync(join(fixture, "tests"), { recursive: true });
        writeFileSync(
          join(fixture, patternListsFile),
          'const clockPatternList: readonly string[] = ["src/a.ts"];\n',
        );
        git(fixture, "add", "--", patternListsFile);
        git(fixture, "commit", "--quiet", "-m", "add pattern lists");
        const parsedBase = readBasePatternLists(
          fixture,
          git(fixture, "rev-parse", "HEAD"),
          ["clockPatternList"],
        );
        expect(parsedBase.ok).toBe(true);
        if (parsedBase.ok && parsedBase.lists !== null) {
          expect(
            parsedBase.lists.get("clockPatternList")?.map((e) => e.value),
          ).toEqual(["src/a.ts"]);
        }
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
    },
    testTimeoutForCommands(15, gitTimeoutMilliseconds),
  );

  test(
    "permanent owner lists cannot grow past the merge base",
    () => {
      const formatFixtureLists = (
        clockOwners: readonly string[],
        markdownOwners: readonly string[],
        scriptOwners: readonly string[],
      ): string =>
        [
          `const realClockOwnerEntries: readonly string[] = [${clockOwners.map((entry) => `\n  "${entry}",`).join("")}\n];`,
          `const markdownReadersOwnerEntries: readonly string[] = [${markdownOwners.map((entry) => `\n  "${entry}",`).join("")}\n];`,
          `const scriptProcessesOwnerEntries: readonly string[] = [${scriptOwners.map((entry) => `\n  "${entry}",`).join("")}\n];`,
          "",
        ].join("\n");
      const fixture = gitFixture("pattern-lists-");
      const checkedNames = [
        "realClockOwnerEntries",
        "markdownReadersOwnerEntries",
        "scriptProcessesOwnerEntries",
      ];
      try {
        mkdirSync(join(fixture, "tests"), { recursive: true });
        writeFileSync(
          join(fixture, patternListsFile),
          formatFixtureLists(
            ["src/shared/clock/rules.ts"],
            ["src/block-marker/rules.ts", "src/shared/rules.ts"],
            ["scripts/process-runner.ts"],
          ),
        );
        git(fixture, "add", "--", patternListsFile);
        git(fixture, "commit", "--quiet", "-m", "seed permanent lists");
        const baseCommit = git(fixture, "rev-parse", "HEAD");
        const baseOutcome = readBasePatternLists(
          fixture,
          baseCommit,
          checkedNames,
        );
        expect(baseOutcome.ok).toBe(true);
        if (!baseOutcome.ok || baseOutcome.lists === null) return;

        const cases = [
          {
            ruleId: "clock",
            listName: "realClockOwnerEntries",
            baseEntries: ["src/shared/clock/rules.ts"],
            addedEntry: "src/sample-clock.ts",
            grownSource: formatFixtureLists(
              ["src/sample-clock.ts", "src/shared/clock/rules.ts"],
              ["src/block-marker/rules.ts", "src/shared/rules.ts"],
              ["scripts/process-runner.ts"],
            ),
            addedLine: 2,
          },
          {
            ruleId: "markdown-readers",
            listName: "markdownReadersOwnerEntries",
            baseEntries: ["src/block-marker/rules.ts", "src/shared/rules.ts"],
            addedEntry: "src/sample-markdown.ts",
            grownSource: formatFixtureLists(
              ["src/shared/clock/rules.ts"],
              [
                "src/block-marker/rules.ts",
                "src/sample-markdown.ts",
                "src/shared/rules.ts",
              ],
              ["scripts/process-runner.ts"],
            ),
            addedLine: 6,
          },
          {
            ruleId: "script-processes",
            listName: "scriptProcessesOwnerEntries",
            baseEntries: ["scripts/process-runner.ts"],
            addedEntry: "scripts/sample-runner.ts",
            grownSource: formatFixtureLists(
              ["src/shared/clock/rules.ts"],
              ["src/block-marker/rules.ts", "src/shared/rules.ts"],
              ["scripts/process-runner.ts", "scripts/sample-runner.ts"],
            ),
            addedLine: 10,
          },
        ] as const;

        for (const item of cases) {
          const rule = allRules.find((entry) => entry.id === item.ruleId);
          expect(rule).toBeDefined();
          if (rule === undefined) continue;
          writeFileSync(join(fixture, patternListsFile), item.grownSource);
          const lines = currentEntryLines(fixture, checkedNames);
          const targetRule: PatternRule = {
            ...rule,
            allowedEntries: [],
            permanentEntries: [...item.baseEntries, item.addedEntry],
          };
          const problems = listGrowthProblems(
            [targetRule],
            baseOutcome.lists,
            lines,
            baseOutcome.mergeBase,
          );
          expect(problems).toHaveLength(1);
          expect(problems[0]).toContain(
            `${patternListsFile}:${String(item.addedLine)} adds "${item.addedEntry}" to ${item.listName}`,
          );
          expect(problems[0]).toContain(baseCommit);
          expect(problems[0]).toContain(rule.repair);
          expect(
            listGrowthProblems(
              [{ ...targetRule, permanentEntries: [] }],
              baseOutcome.lists,
              lines,
              baseOutcome.mergeBase,
            ),
          ).toEqual([]);
        }
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
    },
    testTimeoutForCommands(8, gitTimeoutMilliseconds),
  );
});
