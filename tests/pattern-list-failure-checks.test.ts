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
  { run: "result.process", subject: "result.process.exitCode" },
  { run: "this.run", subject: "this.run.exitCode" },
  { run: "run", subject: 'exitCodeOf(run, "script")' },
  { run: "runs.json", subject: "exitCodeOf(runs.json, label)" },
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

const truthMatchers: readonly string[] = [
  "toBeTruthy",
  "toBeFalsy",
  "toBeTrue",
  "toBeFalse",
];

const boundExitCodes: readonly {
  readonly binding: string;
  readonly subject: string;
  readonly runText: string;
}[] = [
  {
    binding: "const { exitCode, envelope } = run;",
    subject: "exitCode",
    runText: "envelope.message",
  },
  {
    binding: "const { exitCode, stderr } = run;",
    subject: "exitCode",
    runText: "stderr",
  },
  {
    binding: "const { exitCode: status } = run;",
    subject: "status",
    runText: "run.stderr",
  },
  {
    binding: "const { code } = runs.json;",
    subject: "code",
    runText: "runs.json.stderr",
  },
  {
    binding: "const status = run.exitCode;",
    subject: "status",
    runText: "`${run.stderr}${run.stdout}`",
  },
  {
    binding: "const { exitCode, envelope } = runNoteCheck(args);",
    subject: "exitCode",
    runText: "envelope.message",
  },
];

const runTextKeys: readonly string[] = [
  "stderr",
  "stdout",
  "output",
  "text",
  "message",
];

const sameRootReceivers: readonly {
  readonly subject: string;
  readonly ownText: string;
  readonly otherText: string;
}[] = [
  {
    subject: "cli.jsonRun.exitCode",
    ownText: "cli.jsonRun.stderr",
    otherText: "cli.plainRun.stderr",
  },
  {
    subject: "result.process.exitCode",
    ownText: "result.process.stderr",
    otherText: "result.stderr",
  },
  {
    subject: "runs[0].exitCode",
    ownText: "`${runs[0].stderr}${runs[0].stdout}`",
    otherText: "runs[1].stderr",
  },
];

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

  test("an expect on a name bound to a run's exit code is refused without the run's text and allowed with it", () => {
    for (const { binding, subject, runText } of boundExitCodes) {
      for (const matcher of exitCodeMatchers) {
        const bare = `${binding}\nexpect(${subject})${matcher};`;
        expect(hitsOf("exit-code-messages", bare), bare).toEqual([2]);
        for (const message of labelMessages) {
          const labelled = `${binding}\nexpect(${subject}, ${message})${matcher};`;
          expect(hitsOf("exit-code-messages", labelled), labelled).toEqual([2]);
        }
        const cited = `${binding}\nexpect(${subject}, ${runText})${matcher};`;
        expect(hitsOf("exit-code-messages", cited), cited).toEqual([]);
      }
    }
  });

  test("an object holding an exit code is refused without a message or a run-text key beside it, written out or shorthand", () => {
    for (const exitKey of ["exitCode", "code"]) {
      for (const written of [`${exitKey}: run.${exitKey}`, exitKey]) {
        const bare = `const kept = 1;\nexpect({ label, ${written} }).toEqual(expected);`;
        expect(hitsOf("exit-code-messages", bare), bare).toEqual([2]);
        const constant = `const kept = 1;\nexpect({ label, ${written} }, "failed").toEqual(expected);`;
        expect(hitsOf("exit-code-messages", constant), constant).toEqual([2]);
        const cited = `expect({ label, ${written} }, envelope.message).toEqual(expected);`;
        expect(hitsOf("exit-code-messages", cited), cited).toEqual([]);
        for (const textKey of runTextKeys) {
          for (const sibling of [`${textKey}: run.${textKey}`, textKey]) {
            const source = `expect({ ${written}, ${sibling} }).toEqual(expected);`;
            expect(hitsOf("exit-code-messages", source), source).toEqual([]);
          }
        }
      }
    }
  });

  test("a call whose callee name holds exitCode is an exit-code subject on its first argument", () => {
    for (const callee of ["exitCodeOf", "exitCodeFor", "helpers.exitCodeOf"]) {
      const bare = `const kept = 1;\nexpect(${callee}(run, label)).toBe(0);`;
      expect(hitsOf("exit-code-messages", bare), bare).toEqual([2]);
      const other = `const kept = 1;\nexpect(${callee}(run, label), other.stderr).toBe(0);`;
      expect(hitsOf("exit-code-messages", other), other).toEqual([2]);
      const own = `expect(${callee}(run, label), \`\${run.stderr}\${run.stdout}\`).toBe(0);`;
      expect(hitsOf("exit-code-messages", own), own).toEqual([]);
    }
    const unrelated = "expect(readCode(run)).toBe(0);";
    expect(hitsOf("exit-code-messages", unrelated), unrelated).toEqual([]);
  });

  test("an exit-code message must read the same receiver path, not another run under the same root", () => {
    for (const { subject, ownText, otherText } of sameRootReceivers) {
      const own = `expect(${subject}, ${ownText}).toBe(0);`;
      expect(hitsOf("exit-code-messages", own), own).toEqual([]);
      const other = `const kept = 1;\nexpect(${subject}, ${otherText}).toBe(0);`;
      expect(hitsOf("exit-code-messages", other), other).toEqual([2]);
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
      for (const matcher of truthMatchers) {
        for (const negation of ["", ".not"]) {
          const source = `const kept = 1;\nexpect(left ${operator} right)${negation}.${matcher}();`;
          expect(hitsOf("collapsed-booleans", source), source).toEqual([2]);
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
    for (const matcher of truthMatchers) {
      const source = `expect(left).${matcher}();\nexpect(isDone(right)).${matcher}();`;
      expect(hitsOf("collapsed-booleans", source), source).toEqual([]);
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
