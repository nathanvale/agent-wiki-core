import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collectCommandRoutes } from "./support/pattern-list-checks.ts";
import {
  collectDeclaredCodes,
  collectSurfaceClaims,
} from "./support/pattern-list-doc-claims.ts";
import { buildPatternRules } from "./support/pattern-list-rules.ts";
import { gitTimeoutMilliseconds } from "./support/git-command.ts";
import {
  currentEntryLines,
  listGrowthProblems,
  patternRuleProblems,
  readBasePatternLists,
  trackedListNames,
} from "./support/pattern-lists.ts";
import type {
  PatternRule,
  PatternScanContext,
} from "./support/pattern-lists.ts";
import {
  coverTemplateOwnedHits,
  missingEntryProblems,
  type PatternScope,
  readScopeContents,
  readTemplateOwnedPaths,
  readTemplatePaths,
  scopeFolderProblems,
} from "./support/pattern-scopes.ts";
import {
  root as repositoryRoot,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const realClockOwnerEntries: readonly string[] = ["src/shared/clock/rules.ts"];

const clockPatternList: readonly string[] = [];

const storeSetupPatternList: readonly string[] = [];

const processOwnerEntries: readonly string[] = [
  "tests/support/fixture-process.ts",
];

const processPatternList: readonly string[] = [];

const stationWordsOwnerEntries: readonly string[] = [
  "src/shared/wiki-command.ts",
];

const stationWordsPatternList: readonly string[] = [];

const textParserPatternList: readonly string[] = [];

const testHooksPatternList: readonly string[] = [];

const markdownReadersOwnerEntries: readonly string[] = [
  "src/block-marker/rules.ts",
  "src/shared/rules.ts",
];

const markdownReadersPatternList: readonly string[] = [
  "src/note-surface/obsidian-callout.ts",
  "src/note-surface/rules.ts",
  "src/relationship/draft-audit/parse/rules.ts",
  "src/relationship/section/body/rules.ts",
];

const catchBindingPatternList: readonly string[] = [
  "src/agent-guard/index.ts",
  "src/consumer-guard/index.ts",
  "src/family-table/fields/rules.ts",
  "src/family/template/rules.ts",
  "src/ingestion/prepare.ts",
  "src/note-surface-kit/memory-publish.ts",
  "src/note-surface/obsidian-file.ts",
  "src/note/rules.ts",
  "src/shared/item-store/identity.ts",
  "src/shared/local-day/rules.ts",
  "src/shared/markdown-files.ts",
  "src/shared/section-settle.ts",
  "src/shared/state-folders.ts",
  "src/shared/wiki-read.ts",
  "src/shared/wiki-write-paths.ts",
];

const refusalRepairPatternList: readonly string[] = [];

const zoneFreeDatesPatternList: readonly string[] = [
  "src/shared/rules.ts",
  "src/shared/values.ts",
];

const oneBlockOrderOwnerEntries: readonly string[] = [
  "src/relationship/section/rules.ts",
];

const oneBlockOrderPatternList: readonly string[] = [
  "src/relationship/chapter-apply/prepare.ts",
  "src/relationship/chapter-apply/rules.ts",
  "src/relationship/draft-audit/rules.ts",
  "src/relationship/draft-audit/section/rules.ts",
];

const rootedWritesOwnerEntries: readonly string[] = [
  "src/shared/wiki-write-move.ts",
  "src/shared/wiki-write-paths.ts",
  "src/shared/wiki-write.ts",
];

const rootedWritesPatternList: readonly string[] = [
  "src/shared/item-store/database.ts",
];

const independentOraclePatternList: readonly string[] = [
  "tests/ingestion-unfiled-batch.test.ts",
  "tests/note-name-record-id.test.ts",
];

const scriptProcessesOwnerEntries: readonly string[] = [];

const scriptProcessesPatternList: readonly string[] = [
  "scripts/eval-person-note.ts",
  "scripts/record-public-surface.ts",
  "scripts/write-formatted-json.ts",
];

const docCommandsPatternList: readonly string[] = [
  "docs/adr/0005-relative-markdown-links-only.md",
  "docs/adr/0013-only-commands-write-notes.md",
];

const docFlagsPatternList: readonly string[] = [];

const docCodesPatternList: readonly string[] = [];

const calendarClockOwnerEntries: readonly string[] = [
  "src/commands/mount.ts",
  "src/shared/calendar/rules.ts",
];

const calendarClockPatternList: readonly string[] = [];

const calendarBrandPatternList: readonly string[] = [];

const calendarTimeZoneOwnerEntries: readonly string[] = [
  "src/shared/local-day/rules.ts",
];

const calendarTimeZonePatternList: readonly string[] = [];

const sqliteFinallyCloseOwnerEntries: readonly string[] = [
  "src/shared/item-store/database.ts",
  "tests/fixtures/crash-consumer-cli.ts",
];

const sqliteFinallyClosePatternList: readonly string[] = [];

const positionalParamClumpsPatternList: readonly string[] = [
  "src/family/orphan-check.ts",
  "src/family/surface-check.ts",
  "src/note-contract/header-write/rules.ts",
  "src/note-surface-kit/memory-publish.ts",
  "src/note-surface/obsidian-edit-plan.ts",
  "src/note-surface/obsidian-file.ts",
  "src/note-surface/obsidian-section-edit.ts",
  "src/note/create.ts",
  "src/note/file.ts",
  "src/note/file/rules.ts",
  "src/relationship/chapter-apply/prepare.ts",
  "src/relationship/chapter-apply/read-back.ts",
  "src/relationship/chapter-apply/rules.ts",
  "src/relationship/chapter-plan/evidence-basis.ts",
  "src/relationship/pattern/rules.ts",
  "src/relationship/section/body/rules.ts",
  "src/relationship/section/rules.ts",
  "src/relationship/summary-match/window/rules.ts",
  "src/shared/item-store/push.ts",
  "src/shared/wiki-command.ts",
  "src/shared/wiki-write-paths.ts",
  "src/shared/wiki-write.ts",
];

const noProxyPlainTestsPatternList: readonly string[] = [
  "tests/chapter-apply-plain-refusals.test.ts",
  "tests/chapter-apply-plain.test.ts",
  "tests/chapter-plan-plain-output.test.ts",
];

const testBodyClaimsPatternList: readonly string[] = [
  "tests/chapter-apply-plain.test.ts",
  "tests/chapter-apply-repair.test.ts",
  "tests/chapter-apply-seal-check.test.ts",
  "tests/chapter-apply-write.test.ts",
  "tests/ingestion-store-epoch.test.ts",
  "tests/item-store-record-marks-read.test.ts",
  "tests/item-store-summary.test.ts",
  "tests/note-file-refusals.test.ts",
  "tests/note-surface-profile.test.ts",
  "tests/note-surface-seal-check.test.ts",
  "tests/note-surface-upgrade-and-compat.test.ts",
  "tests/note-surface-write.test.ts",
  "tests/wiki-skill.test.ts",
];

const outcomeRefusalRepairPatternList: readonly string[] = [];

const repairCommandRunsPatternList: readonly string[] = [];

const boundedFileReadsPatternList: readonly string[] = [];

const codeUnitCompareOwnerEntries: readonly string[] = [
  "src/shared/text/rules.ts",
];

const codeUnitComparePatternList: readonly string[] = [];

const programsInspectTruncationPatternList: readonly string[] = [];

const processExitOwnerEntries: readonly string[] = [];

const processExitPatternList: readonly string[] = [
  "tests/support/evidence-show.ts",
];

const bunSleepPatternList: readonly string[] = [];

const testApiOwnerEntries: readonly string[] = [
  "tests/support/quiet-test-output.ts",
];

const mockModulePatternList: readonly string[] = [];

const promiseRaceOwnerEntries: readonly string[] = [];

const promiseRacePatternList: readonly string[] = [
  "src/relationship/generated-blocks/birthdays.ts",
  "src/relationship/link-guard/rules.ts",
];

const committedOnlyPatternList: readonly string[] = [];

const skipReasonPatternList: readonly string[] = [];

const builtModuleLoadsPatternList: readonly string[] = [
  "tests/public-surface.test.ts",
  "tests/support/cli-entry-probe.ts",
];

const awaitedAsyncExpectsPatternList: readonly string[] = [];

const exitCodeMessagesPatternList: readonly string[] = [];

const collapsedBooleansPatternList: readonly string[] = [];

const scopeContents: Readonly<
  Record<PatternScope, ReadonlyMap<string, string>>
> = {
  src: readScopeContents(repositoryRoot, "src"),
  tests: readScopeContents(repositoryRoot, "tests"),
  "tests-tree": readScopeContents(repositoryRoot, "tests-tree"),
  "tests-and-oracles": readScopeContents(repositoryRoot, "tests-and-oracles"),
  code: readScopeContents(repositoryRoot, "code"),
  scripts: readScopeContents(repositoryRoot, "scripts"),
  docs: readScopeContents(repositoryRoot, "docs"),
};
const surfaceClaims = collectSurfaceClaims(
  readFileSync(join(repositoryRoot, "recorded-surface.json"), "utf8"),
);
const repoScanContext: PatternScanContext = {
  commandRoutes: collectCommandRoutes(scopeContents.src),
  routeOptions: surfaceClaims.routeOptions,
  declaredCodes: collectDeclaredCodes(scopeContents.src),
  declaredExitCodes: surfaceClaims.exitCodes,
  testsTree: scopeContents["tests-tree"],
};

const templatePaths = readTemplatePaths(repositoryRoot);
const templateOwnedPaths = readTemplateOwnedPaths(repositoryRoot);

const listedRules = buildPatternRules({
  realClockOwnerEntries,
  clockPatternList,
  storeSetupPatternList,
  processOwnerEntries,
  processPatternList,
  stationWordsOwnerEntries,
  stationWordsPatternList,
  textParserPatternList,
  testHooksPatternList,
  markdownReadersOwnerEntries,
  markdownReadersPatternList,
  catchBindingPatternList,
  refusalRepairPatternList,
  zoneFreeDatesPatternList,
  oneBlockOrderOwnerEntries,
  oneBlockOrderPatternList,
  rootedWritesOwnerEntries,
  rootedWritesPatternList,
  independentOraclePatternList,
  scriptProcessesOwnerEntries,
  scriptProcessesPatternList,
  docCommandsPatternList,
  docFlagsPatternList,
  docCodesPatternList,
  calendarClockOwnerEntries,
  calendarClockPatternList,
  calendarBrandPatternList,
  calendarTimeZoneOwnerEntries,
  calendarTimeZonePatternList,
  sqliteFinallyCloseOwnerEntries,
  sqliteFinallyClosePatternList,
  positionalParamClumpsPatternList,
  noProxyPlainTestsPatternList,
  testBodyClaimsPatternList,
  outcomeRefusalRepairPatternList,
  repairCommandRunsPatternList,
  boundedFileReadsPatternList,
  codeUnitCompareOwnerEntries,
  codeUnitComparePatternList,
  programsInspectTruncationPatternList,
  processExitOwnerEntries,
  processExitPatternList,
  bunSleepPatternList,
  testApiOwnerEntries,
  mockModulePatternList,
  promiseRaceOwnerEntries,
  promiseRacePatternList,
  committedOnlyPatternList,
  skipReasonPatternList,
  builtModuleLoadsPatternList,
  awaitedAsyncExpectsPatternList,
  exitCodeMessagesPatternList,
  collapsedBooleansPatternList,
});

function coverForRepository(
  rule: PatternRule,
  fileContents: ReadonlyMap<string, string>,
): PatternRule {
  return coverTemplateOwnedHits(rule, {
    fileContents,
    templateOwnedPaths,
    context: repoScanContext,
  });
}

const patternRules = listedRules.map((rule) =>
  coverForRepository(rule, scopeContents[rule.scope]),
);

const listNames = trackedListNames(patternRules);
const repoEntryLines = currentEntryLines(repositoryRoot, listNames);
const scopeLabels: Readonly<Record<PatternScope, string>> = {
  src: "src/**/*.ts",
  tests: "tests/*.test.ts",
  "tests-tree": "tests/**/*.ts",
  "tests-and-oracles": "tests/*.test.ts and tests/**/*oracle*.ts",
  code: "src/**/*.ts and tests/**/*.ts",
  scripts: "scripts/**/*.ts",
  docs: "skills/, docs/, examples/ and root guides",
};

test("tests-and-oracles scope holds every tests/*.test.ts file and the tests/support oracle file", () => {
  const scanned = scopeContents["tests-and-oracles"];
  expect(
    [...scopeContents.tests.keys()].filter((file) => !scanned.has(file)),
  ).toEqual([]);
  expect(scanned.has("tests/support/pattern-oracle.ts")).toBe(true);
  expect(scanned.has("tests/support/pattern-lists.ts")).toBe(false);
});

test("every pattern-list scope folder holds at least one file, so no rule passes on an empty scan", () => {
  expect(scopeFolderProblems(repositoryRoot)).toEqual([]);
});

test("every permanent and covered pattern-list entry names a file that exists", () => {
  expect(missingEntryProblems(patternRules, repositoryRoot)).toEqual([]);
});

test("each test API owner entry is a template-owned file, so it stays exempt only while the template owns it", () => {
  expect(
    testApiOwnerEntries.filter((entry) => !templatePaths.has(entry)),
    "Repair: move this file's test API rebuild into the template, or drop its owner entry and fix its mock.module, .only or .skip reach.",
  ).toEqual([]);
});

test("a template-owned file a pattern rule hits is the template's to fix, so it is covered here and named per rule", () => {
  expect(processOwnerEntries).toEqual(["tests/support/fixture-process.ts"]);
  expect(promiseRaceOwnerEntries).toEqual([]);
  expect(
    Object.fromEntries(
      patternRules
        .filter((rule) => rule.coveredSource === "public-surface.json")
        .map((rule) => [rule.id, rule.coveredEntries]),
    ),
    "Repair: only a file in public-surface.json templateOwnedPaths is covered, so a repository file never lands here: fix its hit as the rule's own Repair says. If a file here is new, it is template-owned: fix the hit in the template, and name it here until that upgrade lands.",
  ).toEqual({
    processes: ["tests/entry-files.test.ts", "tests/support/git-fixture.ts"],
    "promise-race": [
      "tests/support/bounded-wait.ts",
      "tests/support/test-run-report.ts",
    ],
    "committed-only": ["tests/support/test-run-report.ts"],
    "skip-reason": ["tests/support/test-run-report.ts"],
  });
});

test("a hit seeded in a template path this repository edits is refused by the rule's own check, never covered as the template's", () => {
  const seeds = [
    {
      ruleId: "clock",
      file: "src/commands.ts",
      line: "export const seededNow = Date.now();\n",
    },
    {
      ruleId: "processes",
      file: "tests/cli.test.ts",
      line: 'Bun.spawn(["true"]);\n',
    },
  ] as const;
  const outcomes = seeds.map(({ ruleId, file, line }) => {
    const listed = listedRules.find((rule) => rule.id === ruleId);
    if (listed === undefined) throw new Error(`No pattern rule "${ruleId}".`);
    const seeded = new Map(scopeContents[listed.scope]);
    seeded.set(file, `${seeded.get(file) ?? ""}${line}`);
    const covered = coverForRepository(listed, seeded);
    const problems = patternRuleProblems(
      covered,
      seeded,
      repoEntryLines.get(covered.listName) ?? new Map<string, number>(),
      repoScanContext,
    );
    return {
      ruleId,
      file,
      coveredAsTemplateOwned: (covered.coveredEntries ?? []).includes(file),
      refusedWithItsRepair: problems.some(
        (problem) =>
          problem.startsWith(`${file}:`) && problem.includes(listed.repair),
      ),
    };
  });
  expect(outcomes).toEqual(
    seeds.map(({ ruleId, file }) => ({
      ruleId,
      file,
      coveredAsTemplateOwned: false,
      refusedWithItsRepair: true,
    })),
  );
});

for (const rule of patternRules) {
  test(`${rule.id} pattern list holds only real hits in ${scopeLabels[rule.scope]}`, () => {
    expect(
      patternRuleProblems(
        rule,
        scopeContents[rule.scope],
        repoEntryLines.get(rule.listName) ?? new Map<string, number>(),
        repoScanContext,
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
  testTimeoutForCommands(4, gitTimeoutMilliseconds),
);
