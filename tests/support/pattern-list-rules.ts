import {
  findCalendarBrandAssertionLines,
  findCalendarClockReadLines,
  findCalendarTimeZoneCheckLines,
} from "./pattern-list-calendar-checks.ts";
import {
  findDirectProcessLines,
  findUnknownDocCommandLines,
} from "./pattern-list-checks.ts";
import {
  findUndeclaredDocCodeHits,
  findUnknownDocFlagHits,
} from "./pattern-list-doc-claims.ts";
import { findNonIndependentOracleLines } from "./pattern-list-expected-checks.ts";
import {
  buildFailurePatternRules,
  type FailurePatternListSet,
} from "./pattern-list-failure-checks.ts";
import {
  buildCodePatternRules,
  type CodePatternListSet,
} from "./pattern-list-code-checks.ts";
import {
  buildReadPatternRules,
  type ReadPatternListSet,
} from "./pattern-list-read-checks.ts";
import {
  findDualBlockOrderLines,
  findMarkdownReaderLines,
  findRefusalWithoutRepairLines,
  findUnboundCatchLines,
  findUnrootedWriteLines,
  findZoneFreeDateLines,
} from "./pattern-list-source-checks.ts";
import type { PatternRule } from "./pattern-lists.ts";
import {
  buildTestPatternRules,
  type TestPatternListSet,
} from "./pattern-list-test-checks.ts";
import { coveredTextReaderFiles } from "./text-reader-inputs.ts";

export const emptyPatternLists = {
  realClockOwnerEntries: [],
  clockPatternList: [],
  storeSetupPatternList: [],
  processOwnerEntries: [],
  processPatternList: [],
  stationWordsOwnerEntries: [],
  stationWordsPatternList: [],
  textParserPatternList: [],
  testHooksPatternList: [],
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
  docFlagsPatternList: [],
  docCodesPatternList: [],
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
  repairCommandRunsPatternList: [],
  boundedFileReadsPatternList: [],
  codeUnitCompareOwnerEntries: [],
  codeUnitComparePatternList: [],
  programsInspectTruncationPatternList: [],
  processExitOwnerEntries: [],
  processExitPatternList: [],
  bunSleepPatternList: [],
  testApiOwnerEntries: [],
  mockModulePatternList: [],
  promiseRaceOwnerEntries: [],
  promiseRacePatternList: [],
  committedOnlyPatternList: [],
  skipReasonPatternList: [],
  builtModuleLoadsPatternList: [],
  awaitedAsyncExpectsPatternList: [],
  exitCodeMessagesPatternList: [],
  collapsedBooleansPatternList: [],
} as const;

type PatternListSet = {
  readonly realClockOwnerEntries: readonly string[];
  readonly clockPatternList: readonly string[];
  readonly storeSetupPatternList: readonly string[];
  readonly processOwnerEntries: readonly string[];
  readonly processPatternList: readonly string[];
  readonly stationWordsOwnerEntries: readonly string[];
  readonly stationWordsPatternList: readonly string[];
  readonly textParserPatternList: readonly string[];
  readonly testHooksPatternList: readonly string[];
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
  readonly docFlagsPatternList: readonly string[];
  readonly docCodesPatternList: readonly string[];
  readonly calendarClockOwnerEntries: readonly string[];
  readonly calendarClockPatternList: readonly string[];
  readonly calendarBrandPatternList: readonly string[];
  readonly calendarTimeZoneOwnerEntries: readonly string[];
  readonly calendarTimeZonePatternList: readonly string[];
} & CodePatternListSet &
  ReadPatternListSet &
  TestPatternListSet &
  FailurePatternListSet;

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
      permanentListName: "processOwnerEntries",
      scope: "tests-tree",
      match: { kind: "file", findLines: findDirectProcessLines },
      permanentEntries: lists.processOwnerEntries,
      allowedEntries: lists.processPatternList,
      rule: "Files in tests/ start a child process only through tests/support/fixture-process.ts, never by Bun.spawn, Bun.spawnSync, Bun Shell, node:child_process or the Process runner's startChild and runChildAndWait.",
      repair:
        "call captureProcess, runProcess or startProcess in tests/support/fixture-process.ts (or a helper built on them, such as spawnCliPlain in tests/support/wiki.ts), which start the child on the Process runner as its own process group, bound every wait and stop the whole group.",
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
      id: "test-hooks",
      listName: "testHooksPatternList",
      scope: "src",
      match: {
        kind: "line",
        pattern: /\b(?:shouldFailAt|onWikiWalk|upgradeItemStore)\b/,
      },
      permanentEntries: [],
      allowedEntries: lists.testHooksPatternList,
      rule: "Source carries no hook that only tests call: shouldFailAt, onWikiWalk and upgradeItemStore stay deleted.",
      repair:
        "drive the fault through a volatile seam the production path runs, such as WikiWriteSeam in src/shared/wiki-write-paths.ts or ObsidianSurfaceSeam in src/note-surface/obsidian.ts, from the test's wiring point.",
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
      repair: "use the rooted helpers that src/shared/wiki-write.ts exports.",
    },
    {
      id: "independent-oracle",
      listName: "independentOraclePatternList",
      scope: "tests-and-oracles",
      match: { kind: "file", findLines: findNonIndependentOracleLines },
      permanentEntries: [],
      allowedEntries: lists.independentOraclePatternList,
      rule: "No expect(...) value or const expected in a test is computed by a function imported from src/, and no tests/support/*oracle*.ts file imports a value from src/.",
      repair:
        "write the expected value as a literal or build it from test-owned data; an oracle keeps its own arithmetic, tables and literals.",
    },
    {
      id: "script-processes",
      listName: "scriptProcessesPatternList",
      permanentListName: "scriptProcessesOwnerEntries",
      scope: "scripts",
      match: { kind: "file", findLines: findDirectProcessLines },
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
      rule: "Backticked command phrases in skills/, docs/, examples/ and the root guides resolve to a route in src/ (skips fenced blocks and two-word phrases with no known route subject or verb).",
      repair: "fix the command name in the guide or mount the route in src/.",
    },
    {
      id: "doc-flags",
      listName: "docFlagsPatternList",
      scope: "docs",
      match: { kind: "file-hits", findHits: findUnknownDocFlagHits },
      permanentEntries: [],
      allowedEntries: lists.docFlagsPatternList,
      rule: "A --flag inside a backticked route is an option of that route in recorded-surface.json; a lone backticked --flag is an option of some mounted route (skips fenced blocks, external tool flags, and omitted required options).",
      repair:
        "write the option the route declares (run <route> --help), or add the option in src/ and rerun bun run surface:record.",
    },
    {
      id: "doc-codes",
      listName: "docCodesPatternList",
      scope: "docs",
      match: { kind: "file-hits", findHits: findUndeclaredDocCodeHits },
      permanentEntries: [],
      allowedEntries: lists.docCodesPatternList,
      rule: "A backticked DOMAIN_ or SUCCESS_ cause in scope, and a prose exit code or backticked kebab-case finding code in skills/, is declared in recorded-surface.json or src/ (skips fenced blocks, named example values, prose JSON fields, and swaps between two declared codes).",
      repair:
        "write the code or exit status exactly as src/ and recorded-surface.json declare it, or reword plain prose without backticks.",
    },
    {
      id: "calendar-clock-reads",
      listName: "calendarClockPatternList",
      permanentListName: "calendarClockOwnerEntries",
      scope: "src",
      match: { kind: "file", findLines: findCalendarClockReadLines },
      permanentEntries: lists.calendarClockOwnerEntries,
      allowedEntries: lists.calendarClockPatternList,
      rule: "readClock( and reads of family.clock, ingestion.clock, relationship.clock or relationship.timeZone belong only in src/shared/calendar/rules.ts and src/commands/mount.ts.",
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
      rule: "isTimeZoneName( is called only in src/shared/local-day/rules.ts, and no source declares or calls timeZoneFault(.",
      repair:
        "check time zone settings only through assertCalendars in src/shared/calendar/rules.ts.",
    },
    ...buildCodePatternRules(lists),
    ...buildReadPatternRules(lists),
    ...buildTestPatternRules(lists),
    ...buildFailurePatternRules(lists),
  ];
}
