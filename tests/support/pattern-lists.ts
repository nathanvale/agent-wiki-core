import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { runGit } from "./git-command.ts";
import type { PatternScope } from "./pattern-scopes.ts";

export const patternListsFile = "tests/pattern-lists.test.ts";

export type PatternScanContext = {
  readonly commandRoutes: ReadonlySet<string>;
  readonly routeOptions: ReadonlyMap<string, ReadonlySet<string>>;
  readonly declaredCodes: ReadonlySet<string>;
  readonly declaredExitCodes: ReadonlySet<number>;
  readonly testsTree: ReadonlyMap<string, string>;
};

const emptyScanContext: PatternScanContext = {
  commandRoutes: new Set<string>(),
  routeOptions: new Map<string, ReadonlySet<string>>(),
  declaredCodes: new Set<string>(),
  declaredExitCodes: new Set<number>(),
  testsTree: new Map<string, string>(),
};

export type PatternHit = { readonly line: number; readonly detail?: string };

type PatternMatch =
  | { readonly kind: "line"; readonly pattern: RegExp }
  | {
      readonly kind: "file";
      readonly findLines: (
        file: string,
        text: string,
        context: PatternScanContext,
      ) => readonly number[];
    }
  | {
      readonly kind: "file-hits";
      readonly findHits: (
        file: string,
        text: string,
        context: PatternScanContext,
      ) => readonly PatternHit[];
    };

export type PatternRule = {
  readonly id: string;
  readonly listName: string;
  readonly permanentListName?: string;
  readonly scope: PatternScope;
  readonly match: PatternMatch;
  readonly permanentEntries: readonly string[];
  readonly coveredEntries?: readonly string[];
  readonly coveredSource?: string;
  readonly allowedEntries: readonly string[];
  readonly rule: string;
  readonly repair: string;
};

type ParsedEntry = {
  readonly value: string;
  readonly line: number;
};

type ParsedListsMap = ReadonlyMap<string, readonly ParsedEntry[]>;

type ParsedListsOutcome =
  | { readonly ok: true; readonly lists: ParsedListsMap }
  | { readonly ok: false; readonly message: string };

type BaseListsOutcome =
  | {
      readonly ok: true;
      readonly mergeBase: string;
      readonly lists: ParsedListsMap | null;
    }
  | { readonly ok: false; readonly message: string };

export const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

function matchingLineNumbers(text: string, pattern: RegExp): number[] {
  return text
    .split(/\r?\n/)
    .flatMap((line, index) => (pattern.test(line) ? [index + 1] : []));
}

const toLineHit = (line: number): PatternHit => ({ line });

function matchingHitsForRule(
  rule: PatternRule,
  file: string,
  text: string,
  context: PatternScanContext,
): readonly PatternHit[] {
  switch (rule.match.kind) {
    case "line":
      return matchingLineNumbers(text, rule.match.pattern).map(toLineHit);
    case "file":
      return rule.match.findLines(file, text, context).map(toLineHit);
    case "file-hits":
      return rule.match.findHits(file, text, context);
    default: {
      const unhandled: never = rule.match;
      return unhandled;
    }
  }
}

export function matchingLinesForRule(
  rule: PatternRule,
  file: string,
  text: string,
  context: PatternScanContext = emptyScanContext,
): readonly number[] {
  return [
    ...new Set(
      matchingHitsForRule(rule, file, text, context).map((hit) => hit.line),
    ),
  ].toSorted((left, right) => left - right);
}

function listOrderProblems(
  rule: PatternRule,
  entryLines: ReadonlyMap<string, number>,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  let previous: string | undefined;
  for (const entry of rule.allowedEntries) {
    const line = entryLines.get(entry) ?? 1;
    if (seen.has(entry)) {
      problems.push(
        `${patternListsFile}:${line} duplicates "${entry}" in ${rule.listName}. Rule: each shrink-only pattern list holds one entry per file. Repair: delete the duplicate "${entry}" from ${rule.listName} in ${patternListsFile}.`,
      );
    }
    if (previous !== undefined && byCodeUnit(previous, entry) > 0) {
      problems.push(
        `${patternListsFile}:${line} places "${entry}" after "${previous}" in ${rule.listName}. Rule: each shrink-only pattern list stays sorted. Repair: sort ${rule.listName} in ${patternListsFile}.`,
      );
    }
    seen.add(entry);
    previous = entry;
  }
  return problems;
}

function scanRuleMatches(
  rule: PatternRule,
  fileContents: ReadonlyMap<string, string>,
  context: PatternScanContext,
): {
  readonly matchedFiles: ReadonlySet<string>;
  readonly unlistedProblems: readonly string[];
} {
  const allowed = new Set([
    ...rule.permanentEntries,
    ...(rule.coveredEntries ?? []),
    ...rule.allowedEntries,
  ]);
  const matchedFiles = new Set<string>();
  const unlistedProblems: string[] = [];
  for (const file of [...fileContents.keys()].toSorted(byCodeUnit)) {
    const text = fileContents.get(file) ?? "";
    const hits = matchingHitsForRule(rule, file, text, context);
    if (hits.length === 0) continue;
    matchedFiles.add(file);
    if (allowed.has(file)) continue;
    for (const hit of hits) {
      const detailPart = hit.detail === undefined ? "" : ` (${hit.detail})`;
      unlistedProblems.push(
        `${file}:${hit.line}${detailPart} breaks the ${rule.id} rule: ${rule.rule} Repair: ${rule.repair}`,
      );
    }
  }
  return { matchedFiles, unlistedProblems };
}

function staleEntryProblems(
  rule: PatternRule,
  matchedFiles: ReadonlySet<string>,
  entryLines: ReadonlyMap<string, number>,
): string[] {
  const unseen = (entries: readonly string[]): string[] =>
    entries.filter((entry) => !matchedFiles.has(entry));
  const coveredSource = rule.coveredSource ?? patternListsFile;
  return [
    ...unseen(rule.allowedEntries).map(
      (entry) =>
        `${patternListsFile}:${entryLines.get(entry) ?? 1} lists stale entry "${entry}" in ${rule.listName}, which no longer matches the ${rule.id} rule. Rule: ${rule.rule} Repair: delete "${entry}" from ${rule.listName} in ${patternListsFile}.`,
    ),
    ...unseen(rule.permanentEntries).map(
      (entry) =>
        `${patternListsFile}:1 lists permanent entry "${entry}" for ${rule.id}, which no longer matches the ${rule.id} pattern. Rule: ${rule.rule} Repair: update the permanent owner list in ${patternListsFile}.`,
    ),
    ...unseen(rule.coveredEntries ?? []).map(
      (entry) =>
        `${coveredSource}:1 lists stale covered entry "${entry}" for ${rule.id}, which no longer matches the ${rule.id} pattern. Rule: ${rule.rule} Repair: delete "${entry}" from ${coveredSource}.`,
    ),
  ];
}

export function patternRuleProblems(
  rule: PatternRule,
  fileContents: ReadonlyMap<string, string>,
  entryLines: ReadonlyMap<string, number>,
  context: PatternScanContext = emptyScanContext,
): string[] {
  const scan = scanRuleMatches(rule, fileContents, context);
  return [
    ...listOrderProblems(rule, entryLines),
    ...scan.unlistedProblems,
    ...staleEntryProblems(rule, scan.matchedFiles, entryLines),
  ];
}

function unwrapArrayExpression(
  node: ts.Expression,
): ts.ArrayLiteralExpression | null {
  if (ts.isArrayLiteralExpression(node)) return node;
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return unwrapArrayExpression(node.expression);
  }
  return null;
}

export function lineNumberOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return (
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  );
}

export function literalText(node: ts.Node | undefined): string | null {
  if (node === undefined) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return null;
}

function wrapperOf(node: ts.Node): ts.Expression | null {
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  ) {
    return node;
  }
  return null;
}

export function skipWrappers(node: ts.Expression): ts.Expression {
  let current = node;
  let wrapper = wrapperOf(current.parent);
  while (wrapper !== null) {
    current = wrapper;
    wrapper = wrapperOf(current.parent);
  }
  return current;
}

function propertyKeyText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) return literalText(name.expression);
  return null;
}

function bindingElementUses(
  element: ts.BindingElement,
  keys: ReadonlySet<string>,
): boolean {
  if (element.dotDotDotToken !== undefined) return true;
  const key = element.propertyName ?? element.name;
  if (ts.isIdentifier(key)) return keys.has(key.text);
  if (ts.isObjectBindingPattern(key) || ts.isArrayBindingPattern(key)) {
    return true;
  }
  const text = propertyKeyText(key);
  return text === null || keys.has(text);
}

export function bindingPatternUses(
  pattern: ts.ObjectBindingPattern,
  keys: ReadonlySet<string>,
): boolean {
  return pattern.elements.some((element) => bindingElementUses(element, keys));
}

export function parseTsSource(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
}

function readStringArrayLiteral(
  sourceFile: ts.SourceFile,
  listName: string,
  initializer: ts.Expression | undefined,
  fileLabel: string,
):
  | { readonly ok: true; readonly entries: readonly ParsedEntry[] }
  | { readonly ok: false; readonly message: string } {
  const arrayLiteral =
    initializer === undefined ? null : unwrapArrayExpression(initializer);
  if (arrayLiteral === null) {
    return {
      ok: false,
      message: `${fileLabel}: "${listName}" must be a literal string array. Repair: declare ${listName} as a literal array of file path strings in ${patternListsFile}.`,
    };
  }
  const entries: ParsedEntry[] = [];
  for (const element of arrayLiteral.elements) {
    if (
      !ts.isStringLiteral(element) &&
      !ts.isNoSubstitutionTemplateLiteral(element)
    ) {
      return {
        ok: false,
        message: `${fileLabel}:${lineNumberOf(sourceFile, element)} has a non-literal element in "${listName}". Repair: use plain string literals in ${listName} in ${patternListsFile}.`,
      };
    }
    entries.push({
      value: element.text,
      line: lineNumberOf(sourceFile, element),
    });
  }
  return { ok: true, entries };
}

export function parsePatternListsFile(
  sourceText: string,
  expectedNames: readonly string[],
  fileLabel: string,
  options?: { readonly allowMissing?: boolean },
): ParsedListsOutcome {
  const sourceFile = parseTsSource(patternListsFile, sourceText);
  const wanted = new Set(expectedNames);
  const found = new Map<string, readonly ParsedEntry[]>();
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (
        !ts.isIdentifier(declaration.name) ||
        !wanted.has(declaration.name.text)
      ) {
        continue;
      }
      const parsed = readStringArrayLiteral(
        sourceFile,
        declaration.name.text,
        declaration.initializer,
        fileLabel,
      );
      if (!parsed.ok) return parsed;
      found.set(declaration.name.text, parsed.entries);
    }
  }
  if (options?.allowMissing !== true) {
    const missing = expectedNames.find((name) => !found.has(name));
    if (missing !== undefined) {
      return {
        ok: false,
        message: `${fileLabel} is missing "${missing}". Repair: keep ${missing} declared at top level in ${patternListsFile}.`,
      };
    }
  }
  return { ok: true, lists: found };
}

function baseFail(
  detail: string,
  repair = "run git fetch origin main, then run the check again.",
): BaseListsOutcome {
  return {
    ok: false,
    message: `${patternListsFile}:1 ${detail} Repair: ${repair}`,
  };
}

export function readBasePatternLists(
  root: string,
  baseRef: string,
  listNames: readonly string[],
): BaseListsOutcome {
  if (
    runGit(root, "rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`)
      .exitCode !== 0
  ) {
    return baseFail(
      `cannot resolve base ref "${baseRef}" for the shrink-only list check.`,
    );
  }
  const mergeBaseResult = runGit(root, "merge-base", baseRef, "HEAD");
  const mergeBase = mergeBaseResult.stdout.trim();
  if (mergeBaseResult.exitCode !== 0 || mergeBase === "") {
    return baseFail(
      `cannot find merge base between "${baseRef}" and HEAD.`,
      "run git fetch --unshallow origin main (or git fetch origin main), then run the check again.",
    );
  }
  const listed = runGit(root, "ls-tree", mergeBase, "--", patternListsFile);
  if (listed.exitCode !== 0) {
    return baseFail(
      `git ls-tree failed at ${mergeBase}: ${listed.stderr.trim()}.`,
    );
  }
  if (listed.stdout.trim() === "") return { ok: true, mergeBase, lists: null };
  const shown = runGit(root, "show", `${mergeBase}:${patternListsFile}`);
  if (shown.exitCode !== 0) {
    return baseFail(
      `git show failed for ${mergeBase}:${patternListsFile}: ${shown.stderr.trim()}.`,
    );
  }
  const parsed = parsePatternListsFile(
    shown.stdout,
    listNames,
    `${mergeBase}:${patternListsFile}`,
    { allowMissing: true },
  );
  return parsed.ok ? { ok: true, mergeBase, lists: parsed.lists } : parsed;
}

function trackedListsForRule(rule: PatternRule): readonly {
  readonly listName: string;
  readonly entries: readonly string[];
}[] {
  const lists: {
    readonly listName: string;
    readonly entries: readonly string[];
  }[] = [{ listName: rule.listName, entries: rule.allowedEntries }];
  if (rule.permanentListName !== undefined) {
    lists.push({
      listName: rule.permanentListName,
      entries: rule.permanentEntries,
    });
  } else if (rule.permanentEntries.length > 0) {
    throw new Error(
      `Pattern rule "${rule.id}" declares permanent entries without permanentListName.`,
    );
  }
  return lists;
}

export function trackedListNames(rules: readonly PatternRule[]): string[] {
  return rules.flatMap((rule) =>
    trackedListsForRule(rule).map((list) => list.listName),
  );
}

export function listGrowthProblems(
  rules: readonly PatternRule[],
  baseLists: ParsedListsMap,
  currentLines: ReadonlyMap<string, ReadonlyMap<string, number>>,
  mergeBase: string,
): string[] {
  return rules.flatMap((rule) =>
    trackedListsForRule(rule).flatMap(({ listName, entries }) => {
      const baseList = baseLists.get(listName);
      if (baseList === undefined) return [];
      const baseEntries = new Set(baseList.map((entry) => entry.value));
      const lines = currentLines.get(listName) ?? new Map<string, number>();
      return entries
        .filter((entry) => !baseEntries.has(entry))
        .map(
          (entry) =>
            `${patternListsFile}:${lines.get(entry) ?? 1} adds "${entry}" to ${listName}, which is not in ${listName} at merge base ${mergeBase}. Rule: ${rule.rule} Shrink-only lists never grow. Repair: remove "${entry}" from ${listName} in ${patternListsFile} and ${rule.repair}`,
        );
    }),
  );
}

export function currentEntryLines(
  root: string,
  listNames: readonly string[],
): ReadonlyMap<string, ReadonlyMap<string, number>> {
  const parsed = parsePatternListsFile(
    readFileSync(join(root, patternListsFile), "utf8"),
    listNames,
    patternListsFile,
  );
  if (!parsed.ok) throw new Error(parsed.message);
  return new Map(
    [...parsed.lists.entries()].map(([name, entries]) => [
      name,
      new Map(entries.map((entry) => [entry.value, entry.line])),
    ]),
  );
}
