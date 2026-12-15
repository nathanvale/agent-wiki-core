import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { byCodeUnit, matchingLinesForRule } from "./pattern-lists.ts";
import type { PatternRule, PatternScanContext } from "./pattern-lists.ts";

export type PatternScope =
  | "src"
  | "tests"
  | "tests-tree"
  | "tests-and-oracles"
  | "code"
  | "scripts"
  | "docs";

const patternScopes: readonly PatternScope[] = [
  "src",
  "tests",
  "tests-tree",
  "tests-and-oracles",
  "code",
  "scripts",
  "docs",
];

type ScopeFilter =
  | { readonly kind: "every-file" }
  | { readonly kind: "oracle-files" }
  | { readonly kind: "outside-template" };

type ScopeFolder = {
  readonly folder: string;
  readonly recursive: boolean;
  readonly suffix: string;
  readonly filter: ScopeFilter;
};

const everyFile: ScopeFilter = { kind: "every-file" };

const srcFolder: ScopeFolder = {
  folder: "src",
  recursive: true,
  suffix: ".ts",
  filter: everyFile,
};

const testFilesFolder: ScopeFolder = {
  folder: "tests",
  recursive: false,
  suffix: ".test.ts",
  filter: everyFile,
};

const testsTreeFolder: ScopeFolder = {
  folder: "tests",
  recursive: true,
  suffix: ".ts",
  filter: everyFile,
};

const scopeFolders: Readonly<Record<PatternScope, readonly ScopeFolder[]>> = {
  src: [srcFolder],
  tests: [testFilesFolder],
  "tests-tree": [testsTreeFolder],
  "tests-and-oracles": [
    testFilesFolder,
    {
      folder: "tests",
      recursive: true,
      suffix: ".ts",
      filter: { kind: "oracle-files" },
    },
  ],
  code: [srcFolder, testsTreeFolder],
  scripts: [
    {
      folder: "scripts",
      recursive: true,
      suffix: ".ts",
      filter: { kind: "outside-template" },
    },
  ],
  docs: [
    { folder: "", recursive: false, suffix: ".md", filter: everyFile },
    { folder: "skills", recursive: true, suffix: ".md", filter: everyFile },
    { folder: "docs", recursive: true, suffix: ".md", filter: everyFile },
    { folder: "examples", recursive: true, suffix: ".md", filter: everyFile },
  ],
};

const oracleFilePattern = /^tests\/(?:[^/]+\/)*[^/]*oracle[^/]*\.ts$/;

export function isOracleFile(file: string): boolean {
  return oracleFilePattern.test(file) && !file.endsWith(".test.ts");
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

export function readTemplatePaths(root: string): ReadonlySet<string> {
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
  const owned: unknown =
    typeof raw === "object" && raw !== null
      ? Reflect.get(raw, "templateOwnedPaths")
      : undefined;
  if (typeof owned === "object" && owned !== null && !Array.isArray(owned)) {
    for (const entry of Object.keys(owned)) {
      result.add(entry);
    }
  }
  return result;
}

export function readTemplateOwnedPaths(root: string): ReadonlySet<string> {
  const raw: unknown = JSON.parse(
    readFileSync(join(root, "public-surface.json"), "utf8"),
  );
  const owned: unknown =
    typeof raw === "object" && raw !== null
      ? Reflect.get(raw, "templateOwnedPaths")
      : undefined;
  if (typeof owned !== "object" || owned === null || Array.isArray(owned)) {
    throw new Error(
      "public-surface.json is missing its templateOwnedPaths record. Repair: rerun the template upgrade, which writes templateOwnedPaths; never write it by hand.",
    );
  }
  return new Set(Object.keys(owned));
}

function filesInFolder(root: string, source: ScopeFolder): string[] {
  const files = collectFiles(
    root,
    source.folder,
    source.recursive,
    source.suffix,
  );
  switch (source.filter.kind) {
    case "every-file":
      return files;
    case "oracle-files":
      return files.filter(isOracleFile);
    case "outside-template": {
      const templatePaths = readTemplatePaths(root);
      return files.filter((file) => !templatePaths.has(file));
    }
    default: {
      const unhandled: never = source.filter;
      return unhandled;
    }
  }
}

export function readScopeContents(
  root: string,
  scope: PatternScope,
): ReadonlyMap<string, string> {
  const files = [
    ...new Set(
      scopeFolders[scope].flatMap((source) => filesInFolder(root, source)),
    ),
  ].toSorted(byCodeUnit);
  return new Map(
    files.map((file) => [file, readFileSync(join(root, file), "utf8")]),
  );
}

function folderLabel(source: ScopeFolder): string {
  const folder = source.folder === "" ? "the repository root" : source.folder;
  const depth = source.recursive ? "any depth" : "top level only";
  return `${folder} (*${source.suffix}, ${depth}, ${source.filter.kind})`;
}

function emptyFolderProblem(
  root: string,
  scope: PatternScope,
  source: ScopeFolder,
): string {
  const state = existsSync(join(root, source.folder))
    ? "holds no file the scope reads"
    : "is missing";
  return `tests/support/pattern-scopes.ts:1 folder ${folderLabel(source)} ${state}, so every rule over scope "${scope}" passes on an empty scan. Rule: every pattern-list scope folder holds at least one file. Repair: point scopeFolders in tests/support/pattern-scopes.ts at the folder's new place, or delete the folder from the scope.`;
}

export function scopeFolderProblems(root: string): string[] {
  return patternScopes.flatMap((scope) =>
    scopeFolders[scope].flatMap((source) =>
      filesInFolder(root, source).length > 0
        ? []
        : [emptyFolderProblem(root, scope, source)],
    ),
  );
}

function isRepositoryFile(root: string, entry: string): boolean {
  return (
    statSync(join(root, entry), { throwIfNoEntry: false })?.isFile() === true
  );
}

export function missingEntryProblems(
  rules: readonly PatternRule[],
  root: string,
): string[] {
  const exists = (entry: string): boolean => isRepositoryFile(root, entry);
  return rules.flatMap((rule) => [
    ...rule.permanentEntries
      .filter((entry) => !exists(entry))
      .map(
        (entry) =>
          `tests/pattern-lists.test.ts:1 names permanent entry "${entry}" for ${rule.id}, and no such file exists (a folder does not count). Rule: every permanent entry names a file in the repository. Repair: update ${rule.permanentListName ?? rule.listName} in tests/pattern-lists.test.ts to the file's new path.`,
      ),
    ...(rule.coveredEntries ?? [])
      .filter((entry) => !exists(entry))
      .map(
        (entry) =>
          `${rule.coveredSource ?? "tests/pattern-lists.test.ts"}:1 names covered entry "${entry}" for ${rule.id}, and no such file exists (a folder does not count). Rule: every covered entry names a file in the repository. Repair: update the entry to the file's new path.`,
      ),
  ]);
}

export function coverTemplateOwnedHits(
  rule: PatternRule,
  input: {
    readonly fileContents: ReadonlyMap<string, string>;
    readonly templateOwnedPaths: ReadonlySet<string>;
    readonly context: PatternScanContext;
  },
): PatternRule {
  const covered = [...input.fileContents]
    .filter(
      ([file, text]) =>
        input.templateOwnedPaths.has(file) &&
        !rule.permanentEntries.includes(file) &&
        !rule.allowedEntries.includes(file) &&
        matchingLinesForRule(rule, file, text, input.context).length > 0,
    )
    .map(([file]) => file);
  if (covered.length === 0) return rule;
  if (rule.coveredSource !== undefined) {
    throw new Error(
      `${rule.id} already reads its covered entries from ${rule.coveredSource}, so the template-owned files it hits (${covered.join(", ")}) cannot be listed beside them. Repair: fix the hit in the template, or give template-owned coverage its own list for ${rule.id} in tests/support/pattern-lists.ts.`,
    );
  }
  return {
    ...rule,
    coveredEntries: [...(rule.coveredEntries ?? []), ...covered],
    coveredSource: "public-surface.json",
  };
}
