import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  git,
  gitFixture,
  gitTimeoutMilliseconds,
} from "./support/git-fixture.ts";
import {
  currentEntryLines,
  listGrowthProblems,
  matchingLineNumbers,
  parsePatternListsFile,
  patternListsFile,
  patternRuleProblems,
  readBasePatternLists,
  readScopeContents,
} from "./support/pattern-lists.ts";
import type { PatternRule } from "./support/pattern-lists.ts";
import {
  root as repositoryRoot,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const realClockOwnerEntries: readonly string[] = ["src/shared/clock/rules.ts"];

const clockPatternList: readonly string[] = [
  "src/note-section/section-commit.ts",
];

const storeSetupPatternList: readonly string[] = [];

const processPatternList: readonly string[] = [
  "tests/agent-guard-pre-commit.test.ts",
  "tests/agent-guard.test.ts",
  "tests/cli.test.ts",
  "tests/eval-person-note.test.ts",
  "tests/note-check-owned-files.test.ts",
  "tests/note-check-runtime.test.ts",
  "tests/note-check.test.ts",
  "tests/obsidian-publish-saved-name.test.ts",
  "tests/obsidian-records-and-default.test.ts",
  "tests/obsidian-wiki.test.ts",
  "tests/relationship-option-and-shape.test.ts",
];

const stationWordsOwnerEntries: readonly string[] = [
  "src/shared/wiki-command.ts",
];

const stationWordsPatternList: readonly string[] = [
  "src/family/example.ts",
  "src/ingestion/push.ts",
  "src/ingestion/state-report.ts",
  "src/note/check.ts",
  "src/relationship/chapter-apply/stations.ts",
];

const patternRules: readonly PatternRule[] = [
  {
    id: "clock",
    listName: "clockPatternList",
    scope: "src",
    pattern: /new Date\(\)|Date\.now\(\)/,
    permanentEntries: realClockOwnerEntries,
    allowedEntries: clockPatternList,
    rule: "Source reads the time only through an injected clock (readClock), never new Date() or Date.now().",
    repair:
      "pass a clock from consumer settings and read it with readClock in src/shared/clock/rules.ts.",
  },
  {
    id: "store-setup",
    listName: "storeSetupPatternList",
    scope: "tests",
    pattern:
      /\bPRAGMA\s+user_version\s*=|\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?meta\b/i,
    permanentEntries: [],
    allowedEntries: storeSetupPatternList,
    rule: "Test files plant item stores through helpers instead of raw user_version pragma writes or meta table creation.",
    repair:
      "use writeEmptyItemStore, writeWrongIdentityStore, or writeNewerFormatStore in tests/support/ingestion-store-faults.ts (or readPragmaUserVersion in tests/support/ingestion-wiki.ts).",
  },
  {
    id: "processes",
    listName: "processPatternList",
    scope: "tests",
    pattern: /\bBun\.spawn(?:Sync)?\b|node[:]child_process/,
    permanentEntries: [],
    allowedEntries: processPatternList,
    rule: "Test files start a child process only through a helper in tests/support/, never by spawning directly or importing child_process.",
    repair:
      "use runFixtureProcess in tests/support/ingestion-wiki.ts or git in tests/support/git-fixture.ts.",
  },
  {
    id: "station-words",
    listName: "stationWordsPatternList",
    scope: "src",
    pattern: /\bretryDelayPolicy\b/,
    permanentEntries: stationWordsOwnerEntries,
    allowedEntries: stationWordsPatternList,
    rule: "Station retry policy words live once, in src/shared/wiki-command.ts.",
    repair:
      "use wikiStations or wikiReadCommand in src/shared/wiki-command.ts instead of repeating retryDelayPolicy.",
  },
];

const listNames = patternRules.map((rule) => rule.listName);
const repoEntryLines = currentEntryLines(repositoryRoot, listNames);
const srcContents = readScopeContents(repositoryRoot, "src");
const testContents = readScopeContents(repositoryRoot, "tests");
const gitTestTimeout = testTimeoutForCommands(6, gitTimeoutMilliseconds);

for (const rule of patternRules) {
  test(`${rule.id} pattern list holds only real hits in ${rule.scope === "src" ? "src/**/*.ts" : "tests/*.test.ts"}`, () => {
    const contents = rule.scope === "src" ? srcContents : testContents;
    expect(
      patternRuleProblems(
        rule,
        contents,
        repoEntryLines.get(rule.listName) ?? new Map<string, number>(),
      ),
    ).toEqual([]);
  });
}

test(
  "pattern lists do not grow past the merge base with BASE or origin/main",
  () => {
    const baseRef =
      process.env.BASE !== undefined && process.env.BASE !== ""
        ? process.env.BASE
        : "origin/main";
    const baseOutcome = readBasePatternLists(
      repositoryRoot,
      baseRef,
      listNames,
    );
    expect(baseOutcome.ok ? [] : [baseOutcome.message]).toEqual([]);
    if (!baseOutcome.ok || baseOutcome.lists === null) return;
    expect(
      listGrowthProblems(
        patternRules,
        baseOutcome.lists,
        repoEntryLines,
        baseOutcome.mergeBase,
      ),
    ).toEqual([]);
  },
  gitTestTimeout,
);

const patternCases: readonly {
  readonly ruleId: string;
  readonly mustMatch: readonly string[];
  readonly mustAllow: readonly string[];
}[] = [
  {
    ruleId: "clock",
    mustMatch: [
      "const now = new Date();",
      "const stamp = Date.now();",
      "writtenAt: new Date().toISOString(),",
    ],
    mustAllow: [
      'const d = new Date("2026-12-06T00:00:00Z");',
      "const ms = new Date(1_700_000_000_000);",
      "const t = performance.now();",
    ],
  },
  {
    ruleId: "store-setup",
    mustMatch: [
      `db.run("${["PRAGMA", "user_version = 4"].join(" ")}");`,
      `db.run("${["pragma", "user_version=1"].join(" ")}");`,
      `db.run("${["CREATE", "TABLE", "meta (key TEXT)"].join(" ")}");`,
      `db.run("${["create", "table", "if not exists meta (key text)"].join(" ")}");`,
    ],
    mustAllow: [
      'db.query("PRAGMA user_version").get();',
      'db.run("PRAGMA busy_timeout = 50");',
      'db.run("CREATE TABLE receipts (id TEXT)");',
      'db.run("CREATE TABLE metadata (key TEXT)");',
    ],
  },
  {
    ruleId: "processes",
    mustMatch: [
      `const child = ${["Bun", "spawn"].join(".")}(["git", "status"]);`,
      `const run = ${["Bun", "spawnSync"].join(".")}(["git", "status"]);`,
      `import { execSync } from "${["node", "child_process"].join(":")}";`,
    ],
    mustAllow: [
      'runFixtureProcess(["status"]);',
      'git(root, "status");',
      "spawnWorker();",
    ],
  },
  {
    ruleId: "station-words",
    mustMatch: [
      'retryDelayPolicy: { kind: "none" },',
      "const policy = { retryDelayPolicy: custom };",
    ],
    mustAllow: [
      'stations: wikiStations("wiki.check"),',
      "const words = stationWords;",
    ],
  },
];

describe("pattern list rules class checks", () => {
  test("each pattern matches every forbidden form and allows safe forms", () => {
    for (const sample of patternCases) {
      const rule = patternRules.find((item) => item.id === sample.ruleId);
      expect(rule).toBeDefined();
      if (rule === undefined) continue;
      for (const forbidden of sample.mustMatch) {
        expect(matchingLineNumbers(forbidden, rule.pattern)).toEqual([1]);
      }
      for (const allowed of sample.mustAllow) {
        expect(matchingLineNumbers(allowed, rule.pattern)).toEqual([]);
      }
    }
  });

  test("generated shrink-only evaluations catch unlisted breaks, stale entries, growth, duplicates and bad order", () => {
    for (const rule of patternRules) {
      const sample = patternCases.find((item) => item.ruleId === rule.id);
      if (sample === undefined) continue;
      const [forbiddenLine = "", safeLine = ""] = [
        sample.mustMatch[0],
        sample.mustAllow[0],
      ];
      const [firstFile, secondFile] =
        rule.scope === "src"
          ? ["src/sample/a.ts", "src/sample/b.ts"]
          : ["tests/sample-a.test.ts", "tests/sample-b.test.ts"];
      const emptyRule: PatternRule = {
        ...rule,
        permanentEntries: [],
        allowedEntries: [],
      };
      const singleRule: PatternRule = {
        ...emptyRule,
        allowedEntries: [firstFile],
      };

      const unlisted = patternRuleProblems(
        emptyRule,
        new Map([[firstFile, `${safeLine}\n${forbiddenLine}\n`]]),
        new Map(),
      );
      expect(unlisted).toHaveLength(1);
      expect(unlisted[0]).toContain(`${firstFile}:2`);
      expect(unlisted[0]).toContain(rule.rule);
      expect(unlisted[0]).toContain(rule.repair);

      const stale = patternRuleProblems(
        singleRule,
        new Map([[firstFile, `${safeLine}\n`]]),
        new Map([[firstFile, 12]]),
      );
      expect(stale).toHaveLength(1);
      expect(stale[0]).toContain(`${patternListsFile}:12`);
      expect(stale[0]).toContain(`delete "${firstFile}"`);

      expect(
        patternRuleProblems(
          { ...emptyRule, allowedEntries: [secondFile, firstFile, firstFile] },
          new Map([
            [firstFile, forbiddenLine],
            [secondFile, forbiddenLine],
          ]),
          new Map([
            [secondFile, 10],
            [firstFile, 11],
          ]),
        ),
      ).toHaveLength(2);

      const grown = listGrowthProblems(
        [singleRule],
        new Map([[rule.listName, []]]),
        new Map([[rule.listName, new Map([[firstFile, 12]])]]),
        "abc1234",
      );
      expect(grown).toHaveLength(1);
      expect(grown[0]).toContain(`${patternListsFile}:12`);
      expect(grown[0]).toContain("abc1234");
      expect(grown[0]).toContain(rule.repair);
      expect(
        listGrowthProblems(
          [emptyRule],
          new Map([[rule.listName, [{ value: firstFile, line: 10 }]]]),
          new Map([[rule.listName, new Map()]]),
          "abc1234",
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
    gitTestTimeout,
  );

  test(
    "permanent owner lists cannot grow past the merge base",
    () => {
      const fixture = gitFixture("pattern-lists-");
      try {
        mkdirSync(join(fixture, "tests"), { recursive: true });
        const baseListsSource = [
          'const realClockOwnerEntries: readonly string[] = ["src/shared/clock/rules.ts"];',
          "const clockPatternList: readonly string[] = [];",
          "const storeSetupPatternList: readonly string[] = [];",
          "const processPatternList: readonly string[] = [];",
          'const stationWordsOwnerEntries: readonly string[] = ["src/shared/wiki-command.ts"];',
          "const stationWordsPatternList: readonly string[] = [];",
          "",
        ].join("\n");
        writeFileSync(join(fixture, patternListsFile), baseListsSource);
        git(fixture, "add", "--", patternListsFile);
        git(fixture, "commit", "--quiet", "-m", "seed permanent lists");
        const baseCommit = git(fixture, "rev-parse", "HEAD");
        const checkedListNames = [
          ...new Set([
            ...listNames,
            "realClockOwnerEntries",
            "stationWordsOwnerEntries",
          ]),
        ];
        const baseOutcome = readBasePatternLists(
          fixture,
          baseCommit,
          checkedListNames,
        );
        expect(baseOutcome.ok).toBe(true);
        if (!baseOutcome.ok || baseOutcome.lists === null) return;

        const cases: readonly {
          readonly ruleId: string;
          readonly listName: string;
          readonly addedEntry: string;
          readonly grownSource: string;
          readonly addedLine: number;
        }[] = [
          {
            ruleId: "clock",
            listName: "realClockOwnerEntries",
            addedEntry: "src/sample-clock.ts",
            grownSource: [
              "const realClockOwnerEntries: readonly string[] = [",
              '  "src/sample-clock.ts",',
              '  "src/shared/clock/rules.ts",',
              "];",
              "const clockPatternList: readonly string[] = [];",
              "const storeSetupPatternList: readonly string[] = [];",
              "const processPatternList: readonly string[] = [];",
              'const stationWordsOwnerEntries: readonly string[] = ["src/shared/wiki-command.ts"];',
              "const stationWordsPatternList: readonly string[] = [];",
              "",
            ].join("\n"),
            addedLine: 2,
          },
          {
            ruleId: "station-words",
            listName: "stationWordsOwnerEntries",
            addedEntry: "src/sample-stations.ts",
            grownSource: [
              'const realClockOwnerEntries: readonly string[] = ["src/shared/clock/rules.ts"];',
              "const clockPatternList: readonly string[] = [];",
              "const storeSetupPatternList: readonly string[] = [];",
              "const processPatternList: readonly string[] = [];",
              "const stationWordsOwnerEntries: readonly string[] = [",
              '  "src/sample-stations.ts",',
              '  "src/shared/wiki-command.ts",',
              "];",
              "const stationWordsPatternList: readonly string[] = [];",
              "",
            ].join("\n"),
            addedLine: 6,
          },
        ];

        for (const item of cases) {
          const rule = patternRules.find((entry) => entry.id === item.ruleId);
          expect(rule).toBeDefined();
          if (rule === undefined) continue;
          writeFileSync(join(fixture, patternListsFile), item.grownSource);
          const lines = currentEntryLines(fixture, checkedListNames);
          const grownRules = patternRules.map((entry) =>
            entry.id === item.ruleId
              ? {
                  ...entry,
                  allowedEntries: [],
                  permanentEntries: [
                    ...entry.permanentEntries,
                    item.addedEntry,
                  ],
                }
              : { ...entry, allowedEntries: [] },
          );
          const problems = listGrowthProblems(
            grownRules,
            baseOutcome.lists,
            lines,
            baseOutcome.mergeBase,
          );
          expect(problems).toHaveLength(1);
          expect(problems[0]).toContain(
            `${patternListsFile}:${String(item.addedLine)} adds "${item.addedEntry}" to ${item.listName}`,
          );
          expect(problems[0]).toContain(baseCommit);
          expect(problems[0]).toContain(
            `remove "${item.addedEntry}" from ${item.listName} in ${patternListsFile}`,
          );
          expect(problems[0]).toContain(rule.repair);

          const shrunkRules = patternRules.map((entry) =>
            entry.id === item.ruleId
              ? { ...entry, allowedEntries: [], permanentEntries: [] }
              : { ...entry, allowedEntries: [] },
          );
          expect(
            listGrowthProblems(
              shrunkRules,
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
