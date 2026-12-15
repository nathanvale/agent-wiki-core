import { describe, expect, test } from "bun:test";
import { readRepoJson } from "./support/cli-docs-conformance.ts";
import { readList, readRecord } from "./support/json.ts";
import { calendarPatternRuleSamples } from "./support/pattern-list-calendar-checks.ts";
import { failurePatternRuleSamples } from "./support/pattern-list-failure-samples.ts";
import {
  readPatternRuleSamples,
  repairCommandSeededCases,
} from "./support/pattern-list-read-samples.ts";
import { testPatternRuleSamples } from "./support/pattern-list-test-samples.ts";
import { collectCommandRoutes } from "./support/pattern-list-checks.ts";
import {
  buildPatternRules,
  emptyPatternLists,
} from "./support/pattern-list-rules.ts";
import {
  codePatternRuleSamples,
  corePatternRuleSamples,
  extraPatternRuleSamples,
  testBodyClaimClassCases,
} from "./support/pattern-list-samples.ts";
import {
  listGrowthProblems,
  matchingLinesForRule,
  parsePatternListsFile,
  patternListsFile,
  patternRuleProblems,
} from "./support/pattern-lists.ts";
import type {
  PatternRule,
  PatternScanContext,
} from "./support/pattern-lists.ts";

const allRules = buildPatternRules(emptyPatternLists);
const allSamples = [
  ...corePatternRuleSamples,
  ...extraPatternRuleSamples,
  ...calendarPatternRuleSamples,
  ...codePatternRuleSamples,
  ...readPatternRuleSamples,
  ...testPatternRuleSamples,
  ...failurePatternRuleSamples,
];

const sampleContext: PatternScanContext = {
  commandRoutes: new Set<string>([
    "chapter apply",
    "chapter plan",
    "family check",
    "note check",
    "note edit plan",
    "status",
  ]),
  routeOptions: new Map<string, ReadonlySet<string>>([
    ["chapter apply", new Set(["--wiki", "--draft", "--revise"])],
    ["chapter plan", new Set(["--wiki", "--draft", "--revise"])],
    ["family check", new Set(["--wiki"])],
    ["note check", new Set(["--wiki"])],
    ["note edit plan", new Set(["--wiki", "--note", "--edit-file"])],
  ]),
  declaredCodes: new Set<string>(["DOMAIN_OWNER_REQUIRED", "too-many-tags"]),
  declaredExitCodes: new Set<number>([0, 1, 2, 3, 4]),
  testsTree: new Map<string, string>(),
};

type RecordedMountedRoute = {
  readonly route: string;
  readonly required: readonly string[];
  readonly all: readonly string[];
};

function recordedMountedRoutes(): readonly RecordedMountedRoute[] {
  const surface = readRepoJson("recorded-surface.json");
  const routes: RecordedMountedRoute[] = [];
  for (const key of ["discovery", "fixtureDiscovery"] as const) {
    const discovery = readRecord(surface[key], key);
    const result = readRecord(discovery["result"], `${key}.result`);
    const data = readRecord(result["data"], `${key}.result.data`);
    for (const entry of readList(data["commands"], `${key}.commands`)) {
      const item = readRecord(entry, `${key}.commands[]`);
      const command = readRecord(item["command"], `${key}.command`);
      const route = readList(command["route"], `${key}.route`).join(" ");
      if (route.length === 0 || route.startsWith("--")) continue;
      const input = readRecord(item["input"], `${key}.input`);
      const options = readList(input["options"], `${key}.options`).map(
        (option) => readRecord(option, `${key}.option`),
      );
      routes.push({
        route,
        required: options
          .filter((option) => option["required"] === true)
          .map((option) => String(option["name"])),
        all: options.map((option) => String(option["name"])),
      });
    }
  }
  return routes;
}

function repairLineFor(route: string, options: readonly string[]): string {
  const flags = options.map((option) => `${option} <value>`).join(" ");
  return `const msg = "Problem. Repair: run ${route}${flags.length > 0 ? ` ${flags}` : ""}.";`;
}

function missingRequiredLinesFor(
  entry: RecordedMountedRoute,
): readonly { readonly omitted: string; readonly source: string }[] {
  return entry.required.map((omitted) => {
    const remaining = entry.required.filter((option) => option !== omitted);
    return { omitted, source: repairLineFor(entry.route, remaining) };
  });
}

const sampleSuffixPattern = /((?:\.test)?\.[^.]+)$/;
describe("pattern list gate rules", () => {
  test("each rule matches every forbidden form and allows safe forms", () => {
    expect(allSamples).toHaveLength(39);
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
          `${sample.ruleId} must refuse: ${forbidden}`,
        ).toBeGreaterThan(0);
      }
      for (const allowed of sample.mustAllow) {
        expect(
          matchingLinesForRule(rule, sample.sampleFile, allowed, sampleContext),
          `${sample.ruleId} must allow: ${allowed}`,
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

  test("independent-oracle allows type-only src/ imports, other oracles and node: modules in a tests/support oracle file", () => {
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
          'import { weekTable } from "./week-oracle.ts";',
          'import { createHash } from "node:crypto";',
          'const local = await import("./example-oracles.ts");',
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

  test("repair-command-runs validates every mounted route in recorded-surface.json across valid, missing-required, unknown-option and unmounted classes", () => {
    const repairRule = allRules.find(
      (item) => item.id === "repair-command-runs",
    );
    expect(repairRule).toBeDefined();
    if (repairRule === undefined) return;
    const hits = (source: string): readonly number[] =>
      matchingLinesForRule(
        repairRule,
        "src/sample/generated-repair.ts",
        source,
        sampleContext,
      );
    const mountedRoutes = recordedMountedRoutes();
    expect(mountedRoutes.length).toBeGreaterThan(20);
    for (const entry of mountedRoutes) {
      expect(
        hits(repairLineFor(entry.route, entry.required)),
        `valid repair for ${entry.route}`,
      ).toEqual([]);
      expect(
        hits(repairLineFor(entry.route, [...entry.required, "--bogus-option"])),
        `unknown option for ${entry.route}`,
      ).toEqual([1]);
      for (const missingCase of missingRequiredLinesFor(entry)) {
        expect(
          hits(missingCase.source),
          `missing ${missingCase.omitted} for ${entry.route}`,
        ).toEqual([1]);
      }
    }
    for (const unmounted of [
      "note-name plan",
      "note-name apply",
      "bogus-route --wiki <root>",
      "note bogus --wiki <root>",
    ]) {
      expect(
        hits(`const msg = "Problem. Repair: run ${unmounted}.";`),
        `unmounted route ${unmounted}`,
      ).toEqual([1]);
    }
  });

  test("repair-command-runs catches seeded faults across rerun, Run:, second-clause, bare-route, same-file const, and trailing-again shapes", () => {
    const repairRule = allRules.find(
      (item) => item.id === "repair-command-runs",
    );
    expect(repairRule).toBeDefined();
    if (repairRule === undefined) return;
    const hits = (source: string): readonly number[] =>
      matchingLinesForRule(
        repairRule,
        "src/sample/seeded-repair.ts",
        source,
        sampleContext,
      );
    for (const item of repairCommandSeededCases) {
      expect(hits(item.fault).length, `RED ${item.label}`).toBeGreaterThan(0);
      expect(hits(item.fixed), `GREEN ${item.label}`).toEqual([]);
    }
  });

  test("generated shrink-only checks catch unlisted breaks, stale entries, growth, duplicates and bad order", () => {
    for (const sample of allSamples) {
      const baseRule = allRules.find((item) => item.id === sample.ruleId);
      expect(baseRule).toBeDefined();
      if (baseRule === undefined) continue;

      const forbidden = sample.mustMatch[0] ?? "";
      const allowed = sample.mustAllow[0] ?? "";
      const firstFile = sample.sampleFile.replace(sampleSuffixPattern, "-a$1");
      const secondFile = sample.sampleFile.replace(sampleSuffixPattern, "-b$1");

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
});
