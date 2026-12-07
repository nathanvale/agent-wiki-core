import {
  findCalendarBrandAssertionLines,
  findCalendarClockReadLines,
  findCalendarTimeZoneCheckLines,
} from "./pattern-list-calendar-checks.ts";
import {
  findDirectScriptProcessLines,
  findNonIndependentOracleLines,
  findUnknownDocCommandLines,
} from "./pattern-list-checks.ts";
import {
  findDualBlockOrderLines,
  findMarkdownReaderLines,
  findRefusalWithoutRepairLines,
  findUnboundCatchLines,
  findUnrootedWriteLines,
  findZoneFreeDateLines,
} from "./pattern-list-source-checks.ts";
import type { PatternRule } from "./pattern-lists.ts";
import { coveredTextReaderFiles } from "./text-reader-inputs.ts";

type PatternListSet = {
  readonly realClockOwnerEntries: readonly string[];
  readonly clockPatternList: readonly string[];
  readonly storeSetupPatternList: readonly string[];
  readonly processPatternList: readonly string[];
  readonly stationWordsOwnerEntries: readonly string[];
  readonly stationWordsPatternList: readonly string[];
  readonly textParserPatternList: readonly string[];
  readonly markdownReadersOwnerEntries: readonly string[];
  readonly markdownReadersPatternList: readonly string[];
  readonly catchBindingPatternList: readonly string[];
  readonly refusalRepairPatternList: readonly string[];
  readonly zoneFreeDatesPatternList: readonly string[];
  readonly oneBlockOrderOwnerEntries: readonly string[];
  readonly oneBlockOrderPatternList: readonly string[];
  readonly rootedWritesOwnerEntries: readonly string[];
  readonly rootedWritesPatternList: readonly string[];
  readonly independentOraclePatternList: readonly string[];
  readonly scriptProcessesOwnerEntries: readonly string[];
  readonly scriptProcessesPatternList: readonly string[];
  readonly docCommandsPatternList: readonly string[];
  readonly calendarClockOwnerEntries: readonly string[];
  readonly calendarClockPatternList: readonly string[];
  readonly calendarBrandPatternList: readonly string[];
  readonly calendarTimeZoneOwnerEntries: readonly string[];
  readonly calendarTimeZonePatternList: readonly string[];
};

export function buildPatternRules(
  lists: PatternListSet,
): readonly PatternRule[] {
  return [
    {
      id: "clock",
      listName: "clockPatternList",
      permanentListName: "realClockOwnerEntries",
      scope: "src",
      match: { kind: "line", pattern: /new Date\(\)|Date\.now\(\)/ },
      permanentEntries: lists.realClockOwnerEntries,
      allowedEntries: lists.clockPatternList,
      rule: "Source reads the time only through its subject's wiki calendar, never new Date() or Date.now().",
      repair:
        "take a WikiCalendar or DeclaredCalendar from assertCalendars in src/shared/calendar/rules.ts and call calendar.read().",
    },
    {
      id: "store-setup",
      listName: "storeSetupPatternList",
      scope: "tests",
      match: {
        kind: "line",
        pattern:
          /\bPRAGMA\s+user_version\s*=|\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?meta\b/i,
      },
      permanentEntries: [],
      allowedEntries: lists.storeSetupPatternList,
      rule: "Test files plant item stores through helpers instead of raw user_version pragma writes or meta table creation.",
      repair:
        "use writeEmptyItemStore, writeWrongIdentityStore, or writeNewerFormatStore in tests/support/ingestion-store-faults.ts (or readPragmaUserVersion in tests/support/ingestion-wiki.ts).",
    },
    {
      id: "processes",
      listName: "processPatternList",
      scope: "tests",
      match: {
        kind: "line",
        pattern: /\bBun\.spawn(?:Sync)?\b|node[:]child_process/,
      },
      permanentEntries: [],
      allowedEntries: lists.processPatternList,
      rule: "Test files start a child process only through a helper in tests/support/, never by spawning directly or importing child_process.",
      repair:
        "use spawnCliPlain, spawnCliJson, runBunScriptAsync or runBunEvalAsync in tests/support/wiki.ts, runFixtureProcess in tests/support/ingestion-wiki.ts, or git in tests/support/git-fixture.ts.",
    },
    {
      id: "station-words",
      listName: "stationWordsPatternList",
      permanentListName: "stationWordsOwnerEntries",
      scope: "src",
      match: { kind: "line", pattern: /\bretryDelayPolicy\b/ },
      permanentEntries: lists.stationWordsOwnerEntries,
      allowedEntries: lists.stationWordsPatternList,
      rule: "Station retry policy words live once, in src/shared/wiki-command.ts.",
      repair:
        "use wikiStations or wikiReadCommand in src/shared/wiki-command.ts instead of repeating retryDelayPolicy.",
    },
    {
      id: "text-parsers",
      listName: "textParserPatternList",
      scope: "src",
      match: { kind: "line", pattern: /JSON\.parse\(|Bun\.YAML\.parse\(/ },
      permanentEntries: [],
      coveredEntries: coveredTextReaderFiles,
      coveredSource: "tests/support/text-reader-inputs.ts",
      allowedEntries: lists.textParserPatternList,
      rule: "Every src/ file that parses text with JSON.parse or Bun.YAML.parse is proven against the hostile input table in tests/text-readers.test.ts.",
      repair:
        "add the reader through its public seam to tests/text-readers.test.ts and list its file in coveredTextReaderFiles in tests/support/text-reader-inputs.ts.",
    },
    {
      id: "markdown-readers",
      listName: "markdownReadersPatternList",
      permanentListName: "markdownReadersOwnerEntries",
      scope: "src",
      match: { kind: "file", findLines: findMarkdownReaderLines },
      permanentEntries: lists.markdownReadersOwnerEntries,
      allowedEntries: lists.markdownReadersPatternList,
      rule: "Heading, fence, front matter and callout patterns live only in their owners (src/shared/rules.ts and src/block-marker/rules.ts).",
      repair:
        "use the shared reader in src/shared/rules.ts or src/block-marker/rules.ts.",
    },
    {
      id: "catch-binding",
      listName: "catchBindingPatternList",
      scope: "src",
      match: { kind: "file", findLines: findUnboundCatchLines },
      permanentEntries: [],
      allowedEntries: lists.catchBindingPatternList,
      rule: "No catch { without a binding in src/.",
      repair:
        "use catch (error), handle the codes named through errorCode(error) in src/shared/rumdl-config.ts, and rethrow the rest.",
    },
    {
      id: "refusal-repair",
      listName: "refusalRepairPatternList",
      scope: "src",
      match: { kind: "file", findLines: findRefusalWithoutRepairLines },
      permanentEntries: [],
      allowedEntries: lists.refusalRepairPatternList,
      rule: "Every new <Name>Refusal( message in src/ contains Repair:.",
      repair: "add the Repair: sentence to the refusal message.",
    },
    {
      id: "zone-free-dates",
      listName: "zoneFreeDatesPatternList",
      scope: "src",
      match: { kind: "file", findLines: findZoneFreeDateLines },
      permanentEntries: [],
      allowedEntries: lists.zoneFreeDatesPatternList,
      rule: "No .getFullYear(, .getMonth(, .getDate(, .getDay(, .getHours(, .getMinutes(, .getTimezoneOffset( or .toISOString().slice( outside src/shared/local-day/.",
      repair:
        "use the local-day helpers in src/shared/local-day/rules.ts with an explicit zone.",
    },
    {
      id: "one-block-order",
      listName: "oneBlockOrderPatternList",
      permanentListName: "oneBlockOrderOwnerEntries",
      scope: "src",
      match: { kind: "file", findLines: findDualBlockOrderLines },
      permanentEntries: lists.oneBlockOrderOwnerEntries,
      allowedEntries: lists.oneBlockOrderPatternList,
      rule: "Outside src/note-surface/ and src/note-surface-kit/, no file reads both .blocks and .unmarkedBlocks.",
      repair: "take the ordered list from src/relationship/section/rules.ts.",
    },
    {
      id: "rooted-writes",
      listName: "rootedWritesPatternList",
      permanentListName: "rootedWritesOwnerEntries",
      scope: "src",
      match: { kind: "file", findLines: findUnrootedWriteLines },
      permanentEntries: lists.rootedWritesOwnerEntries,
      allowedEntries: lists.rootedWritesPatternList,
      rule: "No write-capable node:fs or node:fs/promises import, or Bun.write, outside the rooted write owners.",
      repair:
        "use the rooted helpers in src/shared/wiki-write.ts, src/shared/wiki-write-move.ts or src/shared/wiki-write-paths.ts.",
    },
    {
      id: "independent-oracle",
      listName: "independentOraclePatternList",
      scope: "tests",
      match: { kind: "file", findLines: findNonIndependentOracleLines },
      permanentEntries: [],
      allowedEntries: lists.independentOraclePatternList,
      rule: "No expect(...) value or const expected in a test is computed by a function imported from src/.",
      repair:
        "write the expected value as a literal or build it from test-owned data.",
    },
    {
      id: "script-processes",
      listName: "scriptProcessesPatternList",
      permanentListName: "scriptProcessesOwnerEntries",
      scope: "scripts",
      match: { kind: "file", findLines: findDirectScriptProcessLines },
      permanentEntries: lists.scriptProcessesOwnerEntries,
      allowedEntries: lists.scriptProcessesPatternList,
      rule: "Files in scripts/ start processes only through scripts/process-runner.ts.",
      repair:
        "use scripts/process-runner.ts, which stops the process group on exit or timeout.",
    },
    {
      id: "doc-commands",
      listName: "docCommandsPatternList",
      scope: "docs",
      match: { kind: "file", findLines: findUnknownDocCommandLines },
      permanentEntries: [],
      allowedEntries: lists.docCommandsPatternList,
      rule: "Backticked command phrases in skills/, docs/, examples/ and the root guides resolve to a route in src/.",
      repair: "fix the command name in the guide or mount the route in src/.",
    },
    {
      id: "calendar-clock-reads",
      listName: "calendarClockPatternList",
      permanentListName: "calendarClockOwnerEntries",
      scope: "src",
      match: { kind: "file", findLines: findCalendarClockReadLines },
      permanentEntries: lists.calendarClockOwnerEntries,
      allowedEntries: lists.calendarClockPatternList,
      rule: "readClock( and reads of family.clock, ingestion.clock, relationship.clock or relationship.timeZone belong only in src/shared/calendar/ and src/commands/mount.ts.",
      repair:
        "take a WikiCalendar or DeclaredCalendar from assertCalendars in src/shared/calendar/rules.ts and call calendar.read().",
    },
    {
      id: "calendar-brand-assertions",
      listName: "calendarBrandPatternList",
      scope: "src",
      match: { kind: "file", findLines: findCalendarBrandAssertionLines },
      permanentEntries: [],
      allowedEntries: lists.calendarBrandPatternList,
      rule: "TimeZoneName and LocalDay brands come only from parseTimeZoneName, parseLocalDay, or localDayOf, never from as assertions.",
      repair:
        "parse with parseTimeZoneName (for TimeZoneName) or parseLocalDay (for LocalDay) in src/shared/local-day/rules.ts instead of asserting.",
    },
    {
      id: "calendar-time-zone-checks",
      listName: "calendarTimeZonePatternList",
      permanentListName: "calendarTimeZoneOwnerEntries",
      scope: "src",
      match: { kind: "file", findLines: findCalendarTimeZoneCheckLines },
      permanentEntries: lists.calendarTimeZoneOwnerEntries,
      allowedEntries: lists.calendarTimeZonePatternList,
      rule: "isTimeZoneName( and timeZoneFault( live only in src/shared/local-day/rules.ts.",
      repair:
        "check time zone settings only through assertCalendars in src/shared/calendar/rules.ts.",
    },
  ];
}

type PatternSampleCase = {
  readonly ruleId: string;
  readonly sampleFile: string;
  readonly mustMatch: readonly string[];
  readonly mustAllow: readonly string[];
};

export const corePatternRuleSamples: readonly PatternSampleCase[] = [
  {
    ruleId: "clock",
    sampleFile: "src/sample/clock.ts",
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
    sampleFile: "tests/sample-store.test.ts",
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
    sampleFile: "tests/sample-process.test.ts",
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
    sampleFile: "src/sample/stations.ts",
    mustMatch: [
      'retryDelayPolicy: { kind: "none" },',
      "const policy = { retryDelayPolicy: custom };",
    ],
    mustAllow: [
      'stations: wikiStations("wiki.check"),',
      "const words = stationWords;",
    ],
  },
  {
    ruleId: "text-parsers",
    sampleFile: "src/sample/parser.ts",
    mustMatch: [
      `const parsed = ${["JSON", "parse"].join(".")}(raw);`,
      `const yaml = ${["Bun", "YAML", "parse"].join(".")}(block);`,
    ],
    mustAllow: [
      "const encoded = JSON.stringify(value);",
      "const header = parseHeaderOutcome(text);",
    ],
  },
];

export const extraPatternRuleSamples: readonly PatternSampleCase[] = [
  {
    ruleId: "markdown-readers",
    sampleFile: "src/sample/markdown.ts",
    mustMatch: [
      "const heading = /^##[ \\t]+(.+)$/;",
      "const capturedHeading = /^(#{1,6})\\s+(.*)$/;",
      "const indentedHeading = /^\\s{0,3}#{1,6} /;",
      "const fence = /^ {0,3}(`{3,}|~{3,})/;",
      "const frontMatter = /^---\\n([\\s\\S]*?)\\n---/;",
      "const capturedFrontMatter = /^(---)\\s*$/;",
      "const callout = /^>[ \\t]*\\[!([a-z]+)\\]/;",
      "const spacedCallout = /^> \\[!(\\w+)\\]/;",
      "const optionalSpaceCallout = /^>\\s?\\[!/;",
      'const dynamicHeading = new RegExp("^#{1,6} ");',
    ],
    mustAllow: [
      'const label = "## Heading in a string";',
      "const commit = /#([0-9a-f]{40})$/;",
      "const date = /^(\\d{4})-(\\d{2})-(\\d{2})$/;",
    ],
  },
  {
    ruleId: "catch-binding",
    sampleFile: "src/sample/catch.ts",
    mustMatch: [
      "try { run(); } catch { fallback(); }",
      "try {\n  run();\n} catch {\n  return null;\n}",
    ],
    mustAllow: [
      "try { run(); } catch (error) { throw error; }",
      'const msg = "avoid catch { without a binding";',
    ],
  },
  {
    ruleId: "refusal-repair",
    sampleFile: "src/sample/refusal.ts",
    mustMatch: [
      'throw new WikiReadRefusal(path, "not-utf8", "File is invalid.");',
      'throw new WikiReadRefusal(folder, "parent-step");',
      "throw new CustomRefusal(`Missing ${name}.`);",
    ],
    mustAllow: [
      'throw new WikiReadRefusal(path, "not-utf8", "File is invalid. Repair: rewrite as UTF-8.");',
      "throw new WikiWriteRefusal(path, reason, `Failed ${path}. Repair: retry.`);",
      "throw new WikiWriteRefusal(readBack.path, readBack.reason, readBack.message);",
    ],
  },
  {
    ruleId: "zone-free-dates",
    sampleFile: "src/sample/dates.ts",
    mustMatch: [
      "const y = instant.getFullYear();",
      "const m = instant.getMonth();",
      "const d = instant.getDate();",
      "const w = instant.getDay();",
      "const h = instant.getHours();",
      "const min = instant.getMinutes();",
      "const off = instant.getTimezoneOffset();",
      "const isoDay = instant.toISOString().slice(0, 10);",
    ],
    mustAllow: [
      "const day = localDayOf(instant, timeZone);",
      "const utcYear = instant.getUTCFullYear();",
      "const fullIso = instant.toISOString();",
    ],
  },
  {
    ruleId: "one-block-order",
    sampleFile: "src/relationship/sample/rules.ts",
    mustMatch: [
      "const a = section.blocks; const b = section.unmarkedBlocks;",
      "const count = read.blocks.length + read.unmarkedBlocks.length;",
    ],
    mustAllow: [
      "const ordered = section.blocks;",
      "const plain = section.unmarkedBlocks;",
    ],
  },
  {
    ruleId: "rooted-writes",
    sampleFile: "src/sample/write.ts",
    mustMatch: [
      'import { writeFileSync } from "node:fs";',
      'import { mkdir } from "node:fs/promises";',
      'import * as fs from "node:fs";',
      'await Bun.write(target, "hello");',
      'import { openSync, constants } from "node:fs";\nopenSync(path, constants.O_WRONLY);',
    ],
    mustAllow: [
      'import { readFileSync, lstatSync } from "node:fs";',
      'import type { Stats } from "node:fs";',
      'import { openSync, constants } from "node:fs";\nopenSync(path, constants.O_RDONLY);',
    ],
  },
  {
    ruleId: "independent-oracle",
    sampleFile: "tests/sample-oracle.test.ts",
    mustMatch: [
      'import { computeHash } from "../src/shared/hash.ts";\nexpect(actual).toBe(computeHash(input));',
      'import { computeHash } from "../src/shared/hash.ts";\nconst expected = computeHash(input);',
      'import * as hashMod from "../src/shared/hash.ts";\nexpect(actual).toEqual([hashMod.computeHash(input)]);',
      'import { noteNameFromTitle } from "agent-wiki-core/note-name";\nconst expected = noteNameFromTitle("A b");',
      'import { noteNameFromTitle } from "agent-wiki-core";\nexpect(actual).toBe(noteNameFromTitle("A b"));',
    ],
    mustAllow: [
      'import { computeHash } from "../src/shared/hash.ts";\nexpect(computeHash(input)).toBe("abc123");',
      'import { noteNameFromTitle } from "agent-wiki-core/note-name";\nexpect(noteNameFromTitle("A b")).toBe("a-b");',
      'import { helperHash } from "./support/hash.ts";\nconst expected = helperHash(input);\nexpect(actual).toBe(expected);',
    ],
  },
  {
    ruleId: "script-processes",
    sampleFile: "scripts/sample-task.ts",
    mustMatch: [
      `const child = ${["Bun", "spawn"].join(".")}(["git", "status"]);`,
      `const run = ${["Bun", "spawnSync"].join(".")}(["git", "status"]);`,
      `import { spawnSync } from "${["node", "child_process"].join(":")}";`,
      'import { $ } from "bun";\nawait $`git status`;',
      `await ${["Bun", "$"].join(".")}\`git status\`;`,
      `await import("${["node", "child_process"].join(":")}");`,
      `export { spawn } from "${["node", "child_process"].join(":")}";`,
    ],
    mustAllow: [
      'import { runProcess } from "./process-runner.ts";\nrunProcess(["git", "status"]);',
      'const doc = "never call Bun.spawn directly";',
      'import { version } from "bun";',
    ],
  },
  {
    ruleId: "doc-commands",
    sampleFile: "docs/sample-guide.md",
    mustMatch: [
      "Run `note-name plan` to preview renames.",
      "Use `wiki check --wiki .` before pushing.",
      "Run `ingestion-batch plan` first.",
    ],
    mustAllow: [
      "Run `note check` and `family check`.",
      "Run `bun check` or `git status`.",
      "```bash\nnote-name plan\n```",
    ],
  },
];
