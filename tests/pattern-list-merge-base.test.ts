import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildPatternRules,
  emptyPatternLists,
} from "./support/pattern-list-rules.ts";
import { gitTimeoutMilliseconds } from "./support/git-command.ts";
import { git, gitFixture } from "./support/git-fixture.ts";
import {
  currentEntryLines,
  listGrowthProblems,
  patternListsFile,
  readBasePatternLists,
} from "./support/pattern-lists.ts";
import type { PatternRule } from "./support/pattern-lists.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const allRules = buildPatternRules(emptyPatternLists);

describe("pattern list gate rules", () => {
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
        expect(parsedBase.ok ? parsedBase.lists : null).toBeInstanceOf(Map);
        if (!parsedBase.ok || parsedBase.lists === null) {
          expect.unreachable(
            "readBasePatternLists gave no lists for a base that holds the pattern lists file",
          );
        }
        expect(
          parsedBase.lists.get("clockPatternList")?.map((e) => e.value),
        ).toEqual(["src/a.ts"]);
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
        expect(baseOutcome.ok ? baseOutcome.lists : null).toBeInstanceOf(Map);
        if (!baseOutcome.ok || baseOutcome.lists === null) {
          expect.unreachable(
            "readBasePatternLists gave no lists for a base that holds the pattern lists file",
          );
        }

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
