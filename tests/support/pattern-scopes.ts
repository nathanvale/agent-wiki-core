import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { byCodeUnit } from "./pattern-lists.ts";

export type PatternScope =
  | "src"
  | "tests"
  | "tests-tree"
  | "tests-and-oracles"
  | "code"
  | "scripts"
  | "docs";

const supportOracleFilePattern = /^tests\/support\/[^/]*oracle[^/]*\.ts$/;

export function isSupportOracleFile(file: string): boolean {
  return supportOracleFilePattern.test(file);
}

function collectFiles(
  root: string,
  folder: string,
  recursive: boolean,
  suffix: string,
): string[] {
  const fullFolder = folder === "" ? root : join(root, folder);
  if (!existsSync(fullFolder)) return [];
  const found: string[] = [];
  for (const entry of readdirSync(fullFolder, {
    withFileTypes: true,
  })) {
    const child = folder === "" ? entry.name : posix.join(folder, entry.name);
    if (recursive && entry.isDirectory()) {
      found.push(...collectFiles(root, child, true, suffix));
    } else if (entry.isFile() && entry.name.endsWith(suffix)) {
      found.push(child);
    }
  }
  return found.toSorted(byCodeUnit);
}

function readTemplateScriptPaths(root: string): ReadonlySet<string> {
  const raw: unknown = JSON.parse(
    readFileSync(join(root, "public-surface.json"), "utf8"),
  );
  const paths: unknown =
    typeof raw === "object" && raw !== null
      ? Reflect.get(raw, "templatePaths")
      : undefined;
  if (!Array.isArray(paths)) {
    throw new Error(
      "public-surface.json is missing a string[] templatePaths list. Repair: restore templatePaths in public-surface.json.",
    );
  }
  const result = new Set<string>();
  for (const entry of paths) {
    if (typeof entry !== "string") {
      throw new Error(
        "public-surface.json templatePaths must hold strings only. Repair: restore templatePaths in public-surface.json.",
      );
    }
    result.add(entry);
  }
  return result;
}

function filesForScope(root: string, scope: PatternScope): string[] {
  switch (scope) {
    case "src":
      return collectFiles(root, "src", true, ".ts");
    case "tests":
      return collectFiles(root, "tests", false, ".test.ts");
    case "tests-tree":
      return collectFiles(root, "tests", true, ".ts");
    case "tests-and-oracles":
      return [
        ...collectFiles(root, "tests", false, ".test.ts"),
        ...collectFiles(root, "tests/support", false, ".ts").filter(
          isSupportOracleFile,
        ),
      ].toSorted(byCodeUnit);
    case "code":
      return [
        ...collectFiles(root, "src", true, ".ts"),
        ...collectFiles(root, "tests", true, ".ts"),
      ].toSorted(byCodeUnit);
    case "scripts": {
      const templatePaths = readTemplateScriptPaths(root);
      return collectFiles(root, "scripts", true, ".ts").filter(
        (file) => !templatePaths.has(file),
      );
    }
    case "docs":
      return [
        ...collectFiles(root, "", false, ".md"),
        ...collectFiles(root, "skills", true, ".md"),
        ...collectFiles(root, "docs", true, ".md"),
        ...collectFiles(root, "examples", true, ".md"),
      ].toSorted(byCodeUnit);
    default: {
      const unhandled: never = scope;
      return unhandled;
    }
  }
}

export function readScopeContents(
  root: string,
  scope: PatternScope,
): ReadonlyMap<string, string> {
  const files = filesForScope(root, scope);
  return new Map(
    files.map((file) => [file, readFileSync(join(root, file), "utf8")]),
  );
}
