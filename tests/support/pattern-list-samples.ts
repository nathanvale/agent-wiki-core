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
    sampleFile: "tests/support/sample-process.ts",
    mustMatch: [
      `const child = ${["Bun", "spawn"].join(".")}(["git", "status"]);`,
      `const run = ${["Bun", "spawnSync"].join(".")}(["git", "status"]);`,
      `import { execSync } from "${["node", "child_process"].join(":")}";`,
      `import { spawnSync } from "${["node", "child_process"].join(":")}";`,
      `const { spawn } = await import("${["node", "child_process"].join(":")}");`,
      `await ${["Bun", "$"].join(".")}\`git status\`;`,
      'import { spawn } from "bun";',
      'import { spawnSync as run } from "bun";',
      'import * as bun from "bun";',
      'const child = Bun["spawn"](["git", "status"]);',
      "const { spawnSync } = Bun;",
      'import BunDefault from "bun";',
      `const { spawn } = require("${["node", "child_process"].join(":")}");`,
      `const child = globalThis.${["Bun", "spawn"].join(".")}(["git", "status"]);`,
      'import { startChild } from "../../scripts/process-runner.ts";',
      'import { runChildAndWait as run } from "../scripts/process-runner.ts";',
      'import * as runner from "../../scripts/process-runner.ts";',
      'import { startChildSession } from "../../scripts/process-runner.ts";',
      'import { runWithOwnTools } from "../../scripts/process-runner.ts";',
    ],
    mustAllow: [
      'import { stopLiveGroups } from "../../scripts/process-runner.ts";',
      'import type { Finished } from "../../scripts/process-runner.ts";',
      'import { type Finished, streamErrorMessage } from "../../scripts/process-runner.ts";',
      'import { type startChild } from "../../scripts/process-runner.ts";',
      'import { startChild } from "./child-starter.ts";',
      'import { version } from "bun";',
      'const name = Bun["version"];',
      "const { version } = Bun;",
      'runFixtureProcess(["status"]);',
      'captureProcess({ command: ["git", "status"], label: "git", env });',
      'const doc = "never call Bun.spawn directly";',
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
  {
    ruleId: "test-hooks",
    sampleFile: "src/sample/surface.ts",
    mustMatch: [
      "  readonly shouldFailAt?: (stage: Stage) => boolean;",
      'if (hooks?.shouldFailAt?.("after-rename") === true) {',
      "const loaded = loadFiledRecords(mount, hooks?.onWikiWalk);",
      "export function upgradeItemStore(selection: ItemStoreSelection) {",
    ],
    mustAllow: [
      "readonly beforeRename: () => Promise<StagedWriteDecision>;",
      "const loaded = loadFiledRecords(mount, seam.readRecords);",
      "runStoreFormatSteps(opened, selection, storeUpgradeSteps, floor);",
      "const failsAtRename = shouldFail(stage);",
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
      "Run `note edit bogus` to fail.",
    ],
    mustAllow: [
      "Run `note check` and `family check`.",
      "Run `note edit plan --wiki .` to preview edits.",
      "Run `bun check` or `git status`.",
      "```bash\nnote-name plan\n```",
    ],
  },
  {
    ruleId: "doc-flags",
    sampleFile: "docs/sample-guide.md",
    mustMatch: [
      "Run `note edit plan --wiki . --record-id <id>` first.",
      "Run `chapter plan --wiki .`, then `--repairs` it.",
      "Run `agent-wiki-core family check --strict`.",
      "Pass `--bogus-lone-flag` when no route is named.",
    ],
    mustAllow: [
      "Run `note edit plan --wiki . --note <path> --json`.",
      "Run `chapter plan --draft` with `--revise`.",
      "Run `family check` after a `--edit-file` change.",
      "Run with `--no-env-file` so stray env files stay ignored.",
      "```bash\nnote check --bogus\n```",
    ],
  },
  {
    ruleId: "doc-codes",
    sampleFile: "skills/wiki/sample.md",
    mustMatch: [
      "Refused on `DOMAIN_OWNER_NEEDED`.",
      "The finding `tag-limit-exceeded` names the note.",
      "Keep retrying until `note check` exits 9.",
      "The command returns exit code `7`.",
    ],
    mustAllow: [
      "Refused on `DOMAIN_OWNER_REQUIRED`.",
      "The finding `too-many-tags` names the note.",
      "Run `note check` until `note check` exits 0.",
      "Run `note check` first.",
      "```bash\nexit 99\n```",
    ],
  },
];

function repeatedExpects(count: number): string {
  return Array.from(
    { length: count },
    (_, index) => `expect(value).toBe(${String(index)});`,
  ).join("\n  ");
}

export const codePatternRuleSamples: readonly PatternSampleCase[] = [
  {
    ruleId: "sqlite-finally-close",
    sampleFile: "tests/sample-sqlite.test.ts",
    mustMatch: [
      'const db = new Database(path);\ndb.run("SELECT 1");\ndb.close();',
      'const db = new Database(path);\ntry { db.run("SELECT 1"); } catch (e) { db.close(); }',
      'new Database(path).run("SELECT 1");',
      'const db = new Database(path);\nconst other = new Database(otherPath);\ntry { other.run("SELECT 1"); } finally { other.close(); }',
      "try { const db = new Database(path); } finally { const cleanup = () => db.close(); }",
      "let db: Database | null = null;\nafterEach(() => { const cleanup = () => db?.close(); });\ndb = new Database(path);",
      "try { work(); } finally { const db = new Database(path); db.close(); }",
      "let db: Database | null = null;\ntry { work(); } catch (error) { db = new Database(path); } finally { db?.close(); }",
      'import { Database as SqliteDatabase } from "bun:sqlite";\nconst db = new SqliteDatabase(path);\ndb.run("SELECT 1");\ndb.close();',
      'import * as sqlite from "bun:sqlite";\nconst db = new sqlite.Database(path);\ndb.run("SELECT 1");\ndb.close();',
    ],
    mustAllow: [
      'const db = new Database(path);\ntry { db.run("SELECT 1"); } finally { db.close(); }',
      "let db: Database | null = null;\ntry { db = new Database(path); } finally { if (db !== null) { db.close(); } }",
      "let db: Database | null = null;\ntry { db = new Database(path); } finally { if (db !== null) { const handle: Database = db; handle.close(); } }",
      "let db: Database | null = null;\nafterEach(() => { db?.close(); });\ndb = new Database(path);",
      'import { Database as SqliteDatabase } from "bun:sqlite";\nconst db = new SqliteDatabase(path);\ntry { db.run("SELECT 1"); } finally { db.close(); }',
      'import * as sqlite from "bun:sqlite";\nconst db = new sqlite.Database(path);\ntry { db.run("SELECT 1"); } finally { db.close(); }',
    ],
  },
  {
    ruleId: "positional-param-clumps",
    sampleFile: "src/sample/clumps.ts",
    mustMatch: [
      "export function tooMany(a: string, b: string, c: string, d: string, e: string): void {}",
      "function internalTooMany(a: number, b: number, c: number, d: number, e: number, f: number): void {}",
      "const arrowTooMany = (a: string, b: string, c: string, d: string, e: string): string => a;",
    ],
    mustAllow: [
      "export function fine(a: string, b: string, c: string, d: string): void {}",
      "export function optionsObject(input: { readonly a: string; readonly b: string; readonly c: string; readonly d: string; readonly e: string }): void {}",
    ],
  },
  {
    ruleId: "no-proxy-plain-tests",
    sampleFile: "tests/sample-plain.test.ts",
    mustMatch: [
      'import { stateReportPlainLines } from "../src/ingestion/plain.ts";',
      'import { chapterPlanPlainLines } from "../src/relationship/chapter-plan/plain/rules.ts";',
      'import { findingsRefusalText } from "../src/relationship/chapter-apply/helpers.ts";',
      'import { stateReportRefusalMessage } from "../src/ingestion/messages.ts";',
      'import * as plain from "../src/relationship/chapter-apply/plain/rules.ts";',
      'import * as helpers from "../src/relationship/chapter-apply/helpers.ts";\nhelpers.findingsRefusalText([]);',
    ],
    mustAllow: [
      'import type { ChapterPlanWindow } from "../src/relationship/chapter-plan/rules.ts";',
      'import { readItemStore } from "../src/shared/item-store/read.ts";',
      'import * as read from "../src/shared/item-store/read.ts";\nread.readItemStore(db);',
      'import { runStateReportPlain } from "./support/chapter-apply-settle.ts";',
    ],
  },
  {
    ruleId: "test-body-claims",
    sampleFile: "tests/sample-claims.test.ts",
    mustMatch: [
      `test("too many expects", () => {\n  ${repeatedExpects(21)}\n});`,
      `test.each([1, 2])("table too many", () => {\n  ${repeatedExpects(21)}\n});`,
      `test("options too many", { timeout: 5000 }, () => {\n  ${repeatedExpects(21)}\n});`,
      `test.skipIf(flag)("skipIf too many", () => {\n  ${repeatedExpects(21)}\n});`,
      `test.if(flag)("if too many", () => {\n  ${repeatedExpects(21)}\n});`,
      `test.failing("failing too many", () => {\n  ${repeatedExpects(21)}\n});`,
      `test.serial("serial too many", () => {\n  ${repeatedExpects(21)}\n});`,
    ],
    mustAllow: [
      `test("at boundary", () => {\n  ${repeatedExpects(20)}\n});`,
      `test("options at boundary", { timeout: 5000 }, () => {\n  ${repeatedExpects(20)}\n});`,
      `test.skipIf(flag)("skipIf at boundary", () => {\n  ${repeatedExpects(20)}\n});`,
      `test("first", () => {\n  ${repeatedExpects(12)}\n});\ntest("second", () => {\n  ${repeatedExpects(12)}\n});`,
    ],
  },
];

export const testBodyClaimClassCases: readonly {
  readonly source: string;
  readonly expectedLines: readonly number[];
}[] = ["test", "it"].flatMap((base) =>
  [
    "",
    ".only",
    ".skip",
    ".concurrent",
    ".failing",
    ".serial",
    ".skipIf(c)",
    ".if(c)",
    ".each([1])",
  ].flatMap((mod) =>
    ['"t", ', '"t", { timeout: 5000 }, '].flatMap((args) =>
      [20, 21].map((count) => ({
        source: `${base}${mod}(${args}() => {\n  ${repeatedExpects(count)}\n});`,
        expectedLines: count > 20 ? [1] : [],
      })),
    ),
  ),
);
