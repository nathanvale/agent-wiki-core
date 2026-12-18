import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";
import { noteCheckEnvironmentVariables } from "../src/note/check-environment.ts";
import { baseFields } from "../src/shared/rules.ts";
import { stateFolderEnvironmentVariables } from "../src/shared/state-folders.ts";
import { unattendedEnvironmentVariable } from "../src/shared/unattended/rules.ts";
import { refusalDocsUrl, runEntry } from "./refusal-entry.ts";
import { decodeStrict, readRootedText } from "./strict-text.ts";
import { commandTimeoutMilliseconds } from "./test-timeout.ts";
import { writeFormattedJson } from "./write-formatted-json.ts";

export type ExportSymbolKind = "type" | "value";

export type PackageExportEntry = {
  readonly subpath: string;
  readonly target: string;
};

export type PublicSurface = {
  readonly discovery: Record<string, unknown>;
  readonly fixtureDiscovery: Record<string, unknown>;
  readonly exports: Readonly<
    Record<string, Readonly<Record<string, ExportSymbolKind>>>
  >;
  readonly headerFields: Readonly<Record<string, string>>;
  readonly environmentVariables: readonly string[];
  readonly skills: readonly string[];
};

export function compareCodepoints(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripRunIdentities(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripRunIdentities(item));
  }
  if (!isRecord(value)) return value;
  const cleaned: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (key === "runId") continue;
    cleaned[key] = stripRunIdentities(entryValue);
  }
  return cleaned;
}

function runCliDiscovery(
  repoRoot: string,
  cliFile = "src/cli.ts",
  extraEnvironment: Readonly<Record<string, string>> = {},
): Record<string, unknown> {
  const cliPath = join(repoRoot, cliFile);
  const command = [
    process.execPath,
    "run",
    cliPath,
    "--discover-all",
    "--json",
  ];
  const run = Bun.spawnSync(command, {
    cwd: repoRoot,
    env: { ...process.env, ...extraEnvironment },
    stdout: "pipe",
    stderr: "pipe",
    timeout: commandTimeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  if (run.exitedDueToTimeout) {
    throw new Error(
      `CLI discovery (${command.join(" ")}) timed out after ${String(commandTimeoutMilliseconds)} ms.`,
    );
  }
  if (run.exitCode !== 0) {
    const decodedStderr = decodeStrict(run.stderr);
    const stderrText =
      decodedStderr.kind === "ok"
        ? decodedStderr.text.trim()
        : "<non-UTF-8 stderr>";
    throw new Error(
      `CLI discovery exited ${String(run.exitCode)}: ${stderrText}`,
    );
  }
  const decodedStdout = decodeStrict(run.stdout);
  if (decodedStdout.kind === "not-utf8") {
    throw new Error("CLI discovery stdout was not valid UTF-8.", {
      cause: decodedStdout.cause,
    });
  }
  const parsed: unknown = JSON.parse(decodedStdout.text);
  const cleaned = stripRunIdentities(parsed);
  if (!isRecord(cleaned)) {
    throw new Error("CLI discovery output was not a JSON object.");
  }
  return cleaned;
}

export function readPackageExports(repoRoot: string): {
  readonly packageName: string;
  readonly entries: readonly PackageExportEntry[];
} {
  const manifestRead = readRootedText(repoRoot, "package.json", 1024 * 1024);
  if (manifestRead.kind !== "read") {
    throw new Error(
      manifestRead.kind === "missing"
        ? "package.json is missing."
        : manifestRead.message,
    );
  }
  const parsed: unknown = JSON.parse(manifestRead.text);
  if (!isRecord(parsed)) {
    throw new Error("package.json is not a JSON object.");
  }
  const packageName = parsed["name"];
  const rawExports = parsed["exports"];
  if (typeof packageName !== "string" || !isRecord(rawExports)) {
    throw new Error("package.json must declare string name and exports map.");
  }
  const entries = Object.entries(rawExports)
    .map(([subpath, target]): PackageExportEntry => {
      if (typeof target !== "string") {
        throw new Error(
          `package.json exports[${JSON.stringify(subpath)}] must be a string path.`,
        );
      }
      return { subpath, target };
    })
    .toSorted((left, right) => compareCodepoints(left.subpath, right.subpath));
  return { packageName, entries };
}

function isTypeOnlyDeclaration(declaration: ts.Declaration): boolean {
  if (ts.isExportSpecifier(declaration)) {
    if (declaration.isTypeOnly) return true;
    const namedExports = declaration.parent;
    if (
      ts.isNamedExports(namedExports) &&
      ts.isExportDeclaration(namedExports.parent)
    ) {
      return namedExports.parent.isTypeOnly;
    }
    return false;
  }
  return (
    ts.isTypeAliasDeclaration(declaration) ||
    ts.isInterfaceDeclaration(declaration)
  );
}

function classifyExportedSymbol(
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
): ExportSymbolKind {
  const resolved =
    (symbol.flags & ts.SymbolFlags.Alias) !== 0
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  const hasValue = (resolved.flags & ts.SymbolFlags.Value) !== 0;
  const declarations = symbol.getDeclarations() ?? [];
  const allTypeOnly =
    declarations.length > 0 &&
    declarations.every((declaration) => isTypeOnlyDeclaration(declaration));
  return !hasValue || allTypeOnly ? "type" : "value";
}

function readCompilerOptions(repoRoot: string): ts.CompilerOptions {
  const configPath = ts.findConfigFile(
    repoRoot,
    (path) => ts.sys.fileExists(path),
    "tsconfig.json",
  );
  if (configPath === undefined) {
    throw new Error("tsconfig.json not found.");
  }
  const configFile = ts.readConfigFile(configPath, (path) =>
    ts.sys.readFile(path),
  );
  if (configFile.error !== undefined) {
    throw new Error(
      `Unable to read tsconfig.json: ${ts.flattenDiagnosticMessageText(configFile.error.messageText, "\n")}`,
    );
  }
  const parsed = ts.parseJsonConfigFileContent(
    configFile.config,
    ts.sys,
    repoRoot,
  );
  return parsed.options;
}

function collectExportedSymbols(
  repoRoot: string,
  entries: readonly PackageExportEntry[],
): Readonly<Record<string, Readonly<Record<string, ExportSymbolKind>>>> {
  const entryPaths = entries.map((entry) => resolve(repoRoot, entry.target));
  const program = ts.createProgram(entryPaths, readCompilerOptions(repoRoot));
  const checker = program.getTypeChecker();
  const recordedExports: Record<string, Record<string, ExportSymbolKind>> = {};
  for (const entry of entries) {
    const sourceFile = program.getSourceFile(resolve(repoRoot, entry.target));
    if (sourceFile === undefined) {
      throw new Error(`Export target not found by compiler: ${entry.target}`);
    }
    const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
    if (moduleSymbol === undefined) {
      throw new Error(`Export target is not a module: ${entry.target}`);
    }
    const symbols = checker
      .getExportsOfModule(moduleSymbol)
      .map((symbol) => ({
        name: symbol.getName(),
        kind: classifyExportedSymbol(checker, symbol),
      }))
      .toSorted((left, right) => compareCodepoints(left.name, right.name));
    const entryMap: Record<string, ExportSymbolKind> = {};
    for (const symbol of symbols) {
      entryMap[symbol.name] = symbol.kind;
    }
    recordedExports[entry.subpath] = entryMap;
  }
  return recordedExports;
}

function readHeaderFields(): Readonly<Record<string, string>> {
  const sorted: Record<string, string> = {};
  const entries = Object.entries(baseFields).toSorted(([left], [right]) =>
    compareCodepoints(left, right),
  );
  for (const [name, kind] of entries) {
    sorted[name] = kind;
  }
  return sorted;
}

const coreMountedFixtureIdentities = new Set([
  "fixture-wiki.brief.refresh",
  "fixture-wiki.chapter.apply",
  "fixture-wiki.chapter.plan",
  "fixture-wiki.chapter.reopen",
  "fixture-wiki.chapter.show",
  "fixture-wiki.evidence.show",
  "fixture-wiki.family.check",
  "fixture-wiki.family.drift",
  "fixture-wiki.family.example",
  "fixture-wiki.family.list",
  "fixture-wiki.family.render",
  "fixture-wiki.ingestion-batch.plan",
  "fixture-wiki.ingestion-batch.push",
  "fixture-wiki.item-store.summary",
  "fixture-wiki.note.check",
  "fixture-wiki.reflection.add",
  "fixture-wiki.rhythm.status",
  "fixture-wiki.state.report",
  "fixture-wiki.weekly-log.apply",
  "fixture-wiki.weekly-log.plan",
]);

function filterDiscoveryToCoreMounted(
  discovery: Record<string, unknown>,
): Record<string, unknown> {
  const availablePaths = Array.isArray(discovery["availablePaths"])
    ? discovery["availablePaths"].filter(
        (entry): boolean =>
          typeof entry === "string" && coreMountedFixtureIdentities.has(entry),
      )
    : [];
  const result = isRecord(discovery["result"]) ? discovery["result"] : {};
  const data = isRecord(result["data"]) ? result["data"] : {};
  const commands = Array.isArray(data["commands"])
    ? data["commands"].filter((entry): boolean => {
        if (!isRecord(entry) || !isRecord(entry["command"])) return false;
        const id = entry["command"]["commandIdentity"];
        return typeof id === "string" && coreMountedFixtureIdentities.has(id);
      })
    : [];
  return {
    ...discovery,
    availablePaths,
    result: {
      ...result,
      data: {
        ...data,
        commands,
      },
    },
  };
}

function readEnvironmentVariables(): readonly string[] {
  return [
    ...Object.values(noteCheckEnvironmentVariables),
    ...stateFolderEnvironmentVariables("agent-wiki-core"),
    unattendedEnvironmentVariable,
  ].toSorted(compareCodepoints);
}

function walkSkillFiles(
  directory: string,
  relativePrefix: string,
): readonly string[] {
  const entries = readdirSync(directory, { withFileTypes: true }).toSorted(
    (left, right) => compareCodepoints(left.name, right.name),
  );
  const files: string[] = [];
  for (const entry of entries) {
    const relativePath = `${relativePrefix}/${entry.name}`;
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkSkillFiles(fullPath, relativePath));
    } else {
      files.push(relativePath);
    }
  }
  return files;
}

export function buildPublicSurface(repoRoot: string): PublicSurface {
  const { entries } = readPackageExports(repoRoot);
  return {
    discovery: runCliDiscovery(repoRoot),
    fixtureDiscovery: filterDiscoveryToCoreMounted(
      runCliDiscovery(repoRoot, "tests/fixtures/consumer-cli.ts", {
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
      }),
    ),
    exports: collectExportedSymbols(repoRoot, entries),
    headerFields: readHeaderFields(),
    environmentVariables: readEnvironmentVariables(),
    skills: walkSkillFiles(join(repoRoot, "skills"), "skills"),
  };
}

export const publicSurfaceFile = "recorded-surface.json";

function writePublicSurface(repoRoot: string): void {
  writeFormattedJson(repoRoot, publicSurfaceFile, buildPublicSurface(repoRoot));
}

if (import.meta.main)
  await runEntry(
    {
      check: "surface:record",
      repair: "run bun run surface:record again from the repository root.",
      docs: refusalDocsUrl({ page: "entry-refusal" }),
    },
    () => {
      writePublicSurface(resolve(import.meta.dir, ".."));
      return 0;
    },
  );
