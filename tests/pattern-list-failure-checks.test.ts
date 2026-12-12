import { describe, expect, test } from "bun:test";
import { buildFailurePatternRules } from "./support/pattern-list-failure-checks.ts";
import { failurePatternRuleSamples } from "./support/pattern-list-failure-samples.ts";
import {
  matchingLinesForRule,
  type PatternRule,
  patternRuleProblems,
} from "./support/pattern-lists.ts";

const failureRules = buildFailurePatternRules({
  exitCodeMessagesPatternList: [],
  collapsedBooleansPatternList: [],
});

function ruleOf(id: string): PatternRule {
  const rule = failureRules.find((item) => item.id === id);
  if (rule === undefined) throw new Error(`No pattern rule "${id}".`);
  return rule;
}

function hitsOf(id: string, source: string): readonly number[] {
  return matchingLinesForRule(ruleOf(id), "tests/sample.test.ts", source);
}

const exitCodeSubjects: readonly {
  readonly run: string;
  readonly subject: string;
}[] = [
  { run: "run", subject: "run.exitCode" },
  { run: "run", subject: "run.code" },
  { run: "run", subject: "run?.exitCode" },
  { run: "run", subject: 'run["exitCode"]' },
  { run: "run", subject: "(run.exitCode)" },
  { run: "run", subject: "run.exitCode as number" },
  { run: "run", subject: "run.exitCode!" },
  { run: "result", subject: "result.process.exitCode" },
  { run: "this", subject: "this.run.exitCode" },
];

const exitCodeMatchers: readonly string[] = [
  ".toBe(0)",
  ".not.toBe(0)",
  ".toEqual(2)",
  ".toBeGreaterThan(0)",
];

const runTextMessages: readonly ((run: string) => string)[] = [
  (run) => `${run}.stderr`,
  (run) => `${run}.envelope.message`,
  (run) => `\`\${label}: \${${run}.stderr}\``,
  (run) => `describe(${run})`,
];

const labelMessages: readonly string[] = [
  '"the run failed"',
  "`the run failed`",
  "undefined",
  "entry.label",
  "`attempt ${String(attempt)}`",
  "other.stderr",
  "entry.run",
];

const collapsingOperators: readonly string[] = [
  "&&",
  "||",
  "??",
  "===",
  "!==",
  "==",
  "!=",
  "<",
  ">",
  "<=",
  ">=",
];

const booleanMatchers: readonly string[] = ["toBe", "toEqual", "toStrictEqual"];

describe("exit-code-messages and collapsed-booleans rules", () => {
  test("each rule refuses every planted form and allows every safe form", () => {
    const sampleIds: readonly string[] = failurePatternRuleSamples.map(
      (sample) => sample.ruleId,
    );
    expect(sampleIds).toEqual(failureRules.map((rule) => rule.id));
    for (const sample of failurePatternRuleSamples) {
      const rule = ruleOf(sample.ruleId);
      for (const forbidden of sample.mustMatch) {
        expect(
          matchingLinesForRule(rule, sample.sampleFile, forbidden),
          `${sample.ruleId} must refuse: ${forbidden}`,
        ).toHaveLength(1);
      }
      for (const allowed of sample.mustAllow) {
        expect(
          matchingLinesForRule(rule, sample.sampleFile, allowed),
          `${sample.ruleId} must allow: ${allowed}`,
        ).toEqual([]);
      }
    }
  });

  test("an exit-code expect is refused without a message or with a message that does not read the run, for every subject and matcher", () => {
    for (const { subject } of exitCodeSubjects) {
      for (const matcher of exitCodeMatchers) {
        const bare = `const kept = 1;\nexpect(${subject})${matcher};`;
        expect(hitsOf("exit-code-messages", bare), bare).toEqual([2]);
        for (const message of labelMessages) {
          const labelled = `const kept = 1;\nexpect(${subject}, ${message})${matcher};`;
          expect(hitsOf("exit-code-messages", labelled), labelled).toEqual([2]);
        }
      }
    }
  });

  test("the same exit-code expect is allowed once its message reads the run, so the rule refuses the missing text and not the subject", () => {
    for (const { run, subject } of exitCodeSubjects) {
      for (const matcher of exitCodeMatchers) {
        for (const message of runTextMessages) {
          const source = `expect(${subject}, ${message(run)})${matcher};`;
          expect(hitsOf("exit-code-messages", source), source).toEqual([]);
        }
      }
    }
  });

  test("a logical or comparison subject matched against true or false is refused, for every operator, matcher, boolean and negation", () => {
    for (const operator of collapsingOperators) {
      for (const matcher of booleanMatchers) {
        for (const value of ["true", "false"]) {
          for (const negation of ["", ".not"]) {
            const source = `const kept = 1;\nexpect(left ${operator} right)${negation}.${matcher}(${value});`;
            expect(hitsOf("collapsed-booleans", source), source).toEqual([2]);
          }
        }
      }
    }
  });

  test("the same operators are allowed against a value that is not a boolean literal, and each side asserted alone is allowed", () => {
    for (const operator of collapsingOperators) {
      for (const matcher of booleanMatchers) {
        const source = `expect(left ${operator} right).${matcher}(expected);`;
        expect(hitsOf("collapsed-booleans", source), source).toEqual([]);
      }
    }
    expect(
      hitsOf(
        "collapsed-booleans",
        "expect(left).toBe(true);\nexpect(right).toBe(true);",
      ),
    ).toEqual([]);
  });

  test("an unlisted planted hit is reported with its file, line, rule and repair, and a clean file reports nothing", () => {
    for (const sample of failurePatternRuleSamples) {
      const rule = ruleOf(sample.ruleId);
      const planted = `const kept = 1;\n${sample.mustMatch[0]}\n`;
      const problems = patternRuleProblems(
        rule,
        new Map([[sample.sampleFile, planted]]),
        new Map(),
      );
      expect(problems).toEqual([
        `${sample.sampleFile}:2 breaks the ${rule.id} rule: ${rule.rule} Repair: ${rule.repair}`,
      ]);
      const clean = sample.mustAllow.join("\n");
      expect(
        patternRuleProblems(
          rule,
          new Map([[sample.sampleFile, clean]]),
          new Map(),
        ),
      ).toEqual([]);
    }
  });

  test("each rule names the template rule that supersedes it and a repair", () => {
    for (const rule of failureRules) {
      expect(rule.rule).toContain("agent-repo-template #426 supersede");
      expect(rule.repair.length).toBeGreaterThan(0);
    }
    expect(ruleOf("exit-code-messages").repair).toContain(
      "expect(run.exitCode, run.stderr)",
    );
  });
});
