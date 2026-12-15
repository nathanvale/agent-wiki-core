import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collectCommandRoutes } from "./support/pattern-list-checks.ts";
import {
  collectDeclaredCodes,
  collectSurfaceClaims,
} from "./support/pattern-list-doc-claims.ts";
import {
  buildPatternRules,
  emptyPatternLists,
} from "./support/pattern-list-rules.ts";
import {
  matchingLinesForRule,
  patternRuleProblems,
  type PatternRule,
  type PatternScanContext,
} from "./support/pattern-lists.ts";
import { readScopeContents } from "./support/pattern-scopes.ts";
import { root as repositoryRoot } from "./support/wiki.ts";

const allRules = buildPatternRules(emptyPatternLists);
const srcContents = readScopeContents(repositoryRoot, "src");
const surfaceClaims = collectSurfaceClaims(
  readFileSync(join(repositoryRoot, "recorded-surface.json"), "utf8"),
);
const repoContext: PatternScanContext = {
  commandRoutes: collectCommandRoutes(srcContents),
  routeOptions: surfaceClaims.routeOptions,
  declaredCodes: collectDeclaredCodes(srcContents),
  declaredExitCodes: surfaceClaims.exitCodes,
  testsTree: new Map<string, string>(),
};

function ruleOf(id: string): PatternRule {
  const rule = allRules.find((item) => item.id === id);
  if (rule === undefined) throw new Error(`No pattern rule "${id}".`);
  return rule;
}

describe("doc-commands, doc-flags and doc-codes class checks", () => {
  test("doc-flags validates every mounted route in recorded-surface.json across declared, global, unknown and lone flag classes", () => {
    const rule = ruleOf("doc-flags");
    const routes = [...surfaceClaims.routeOptions.entries()];
    expect(routes.length).toBeGreaterThan(20);
    expect([
      ...(surfaceClaims.routeOptions.get("chapter plan") ?? []),
    ]).toContain("--revise");
    expect([
      ...(surfaceClaims.routeOptions.get("note edit plan") ?? []),
    ]).toContain("--edit-file");

    const problems: string[] = [];
    const allDeclaredOptions = new Set<string>();
    for (const [route, options] of routes) {
      for (const option of options) {
        allDeclaredOptions.add(option);
        const valid = matchingLinesForRule(
          rule,
          "skills/wiki/sample.md",
          `Run \`${route} ${option} <value>\`.`,
          repoContext,
        );
        if (valid.length > 0)
          problems.push(`valid refused: ${route} ${option}`);
      }
      const globals = matchingLinesForRule(
        rule,
        "skills/wiki/sample.md",
        `Run \`${route} --json --help\`.`,
        repoContext,
      );
      if (globals.length > 0) problems.push(`global refused: ${route}`);

      const bogus = matchingLinesForRule(
        rule,
        "skills/wiki/sample.md",
        `Run \`${route} --bogus-option\`.`,
        repoContext,
      );
      if (bogus.length !== 1) problems.push(`bogus missed: ${route}`);
    }

    for (const option of allDeclaredOptions) {
      const loneValid = matchingLinesForRule(
        rule,
        "skills/wiki/sample.md",
        `Pass \`${option}\` when needed.`,
        repoContext,
      );
      if (loneValid.length > 0) problems.push(`lone valid refused: ${option}`);
    }

    expect(problems).toEqual([]);
    expect(
      matchingLinesForRule(
        rule,
        "skills/wiki/sample.md",
        "Pass `--bogus-lone-flag` when needed.",
        repoContext,
      ),
    ).toEqual([1]);
    expect(
      matchingLinesForRule(
        rule,
        "skills/wiki/sample.md",
        "Pass `--bogus=1` or `--wiki . --bogus`.",
        repoContext,
      ),
    ).toEqual([1]);
    expect(
      matchingLinesForRule(
        rule,
        "skills/wiki/sample.md",
        "Run with `--no-env-file`.",
        repoContext,
      ),
    ).toEqual([]);
  });

  test("doc-codes validates exit codes 0 through 9 across prose forms and refuses undeclared cause and finding codes", () => {
    const rule = ruleOf("doc-codes");
    expect([...surfaceClaims.exitCodes].toSorted()).toEqual([0, 1, 2, 3, 4]);

    const forms = [
      (n: number) => `Run \`note check\` until it exits ${String(n)}.`,
      (n: number) => `Command returns exit ${String(n)}.`,
      (n: number) => `Command returns exit code ${String(n)}.`,
      (n: number) => `Command returns exit code \`${String(n)}\`.`,
      (n: number) => `Command returns exit status ${String(n)}.`,
    ];
    const problems: string[] = [];
    for (let code = 0; code <= 9; code += 1) {
      const declared = surfaceClaims.exitCodes.has(code);
      for (const render of forms) {
        const line = render(code);
        const hits = matchingLinesForRule(
          rule,
          "skills/wiki/sample.md",
          line,
          repoContext,
        );
        const expected = declared ? 0 : 1;
        if (hits.length !== expected) {
          problems.push(
            `code ${String(code)} (${line}): got ${String(hits.length)}`,
          );
        }
      }
    }
    expect(problems).toEqual([]);

    for (const bad of [
      "Refused on `DOMAIN_OWNER_NEEDED`.",
      "Returned `SUCCESS_UNDECLARED_RESULT`.",
      "Finding `provenance-mismatch` stops the draft.",
      "Finding `tag-limit-exceeded` blocks filing.",
    ]) {
      expect(
        matchingLinesForRule(rule, "skills/wiki/sample.md", bad, repoContext),
        bad,
      ).toEqual([1]);
    }

    for (const good of [
      "Refused on `DOMAIN_OWNER_REQUIRED`.",
      "Finding `provenance-differs` stops the draft.",
      "Example source `meeting-notes` and ID `msg-global-4812`.",
    ]) {
      expect(
        matchingLinesForRule(rule, "skills/wiki/sample.md", good, repoContext),
        good,
      ).toEqual([]);
    }
  });

  test("positive controls: doc-commands, doc-flags and doc-codes pass known correct lines of the shipped wiki skill and name their limits", () => {
    const skillSamples: readonly {
      readonly file: string;
      readonly needle: string;
    }[] = [
      {
        file: "skills/wiki/SKILL.md",
        needle: "both pass with zero findings",
      },
      {
        file: "skills/wiki/references/relationships.md",
        needle: "provenance-differs",
      },
      {
        file: "skills/wiki/references/rhythms.md",
        needle: "DOMAIN_OWNER_REQUIRED",
      },
      {
        file: "skills/wiki/references/obsidian-and-views.md",
        needle: "No route renames or moves a filed note yet",
      },
      {
        file: "skills/wiki/references/table-settings.md",
        needle: "shared-note-name",
      },
    ];

    const rules = [
      ruleOf("doc-commands"),
      ruleOf("doc-flags"),
      ruleOf("doc-codes"),
    ];
    for (const { file, needle } of skillSamples) {
      const content = readFileSync(join(repositoryRoot, file), "utf8");
      const matchingLine = content
        .split(/\r?\n/)
        .find((line) => line.includes(needle));
      expect(matchingLine, `${file} must contain "${needle}"`).toBeDefined();
      if (matchingLine === undefined) continue;
      for (const rule of rules) {
        expect(
          matchingLinesForRule(rule, file, matchingLine, repoContext),
          `${rule.id} positive control on ${file}`,
        ).toEqual([]);
      }
    }

    for (const rule of rules) {
      expect(rule.rule).toContain("skips fenced blocks");
    }
  });

  test("doc-flags catches multi-word lone flag spans outside skills/ while allowing named external tool flags", () => {
    const rule = ruleOf("doc-flags");
    expect(
      matchingLinesForRule(
        rule,
        "docs/contributing.md",
        "Pass `--bogus <x>` to skip.",
        repoContext,
      ),
    ).toEqual([1]);
    expect(
      matchingLinesForRule(
        rule,
        "AGENTS.md",
        "Pass `--bogus <x>` to skip.",
        repoContext,
      ),
    ).toEqual([1]);
    expect(
      matchingLinesForRule(
        rule,
        "AGENTS.md",
        "Preview with `--fix-dry-run -f json`.",
        repoContext,
      ),
    ).toEqual([]);
    expect(
      matchingLinesForRule(
        rule,
        "docs/agents/issue-tracker.md",
        "Use `--remove-label <l>`.",
        repoContext,
      ),
    ).toEqual([]);
  });

  test("doc-flags and doc-codes refusals name the offending flag, code or exit status", () => {
    const flagRule = ruleOf("doc-flags");
    const codeRule = ruleOf("doc-codes");

    const routeFlagProblems = patternRuleProblems(
      flagRule,
      new Map([
        [
          "skills/wiki/references/rhythms.md",
          "Run `family check --draft <path>`.",
        ],
      ]),
      new Map(),
      repoContext,
    );
    expect(routeFlagProblems).toHaveLength(1);
    expect(routeFlagProblems[0]).toContain(
      "skills/wiki/references/rhythms.md:1",
    );
    expect(routeFlagProblems[0]).toContain("--draft");
    expect(routeFlagProblems[0]).toContain("Repair:");

    const loneFlagProblems = patternRuleProblems(
      flagRule,
      new Map([["docs/contributing.md", "Pass `--bogus <x>` to skip."]]),
      new Map(),
      repoContext,
    );
    expect(loneFlagProblems).toHaveLength(1);
    expect(loneFlagProblems[0]).toContain("docs/contributing.md:1");
    expect(loneFlagProblems[0]).toContain("--bogus");

    const causeProblems = patternRuleProblems(
      codeRule,
      new Map([
        [
          "skills/wiki/references/rhythms.md",
          "Refused on `DOMAIN_NOTE_RENAME_BLOCKED`.",
        ],
      ]),
      new Map(),
      repoContext,
    );
    expect(causeProblems).toHaveLength(1);
    expect(causeProblems[0]).toContain("DOMAIN_NOTE_RENAME_BLOCKED");

    const findingProblems = patternRuleProblems(
      codeRule,
      new Map([
        [
          "skills/wiki/references/rhythms.md",
          "Finding `tag-limit-exceeded` blocks filing.",
        ],
      ]),
      new Map(),
      repoContext,
    );
    expect(findingProblems).toHaveLength(1);
    expect(findingProblems[0]).toContain("tag-limit-exceeded");

    const exitCodeProblems = patternRuleProblems(
      codeRule,
      new Map([
        ["skills/wiki/references/rhythms.md", "Command exits 7 on error."],
      ]),
      new Map(),
      repoContext,
    );
    expect(exitCodeProblems).toHaveLength(1);
    expect(exitCodeProblems[0]).toContain("exit code 7");
  });
});
