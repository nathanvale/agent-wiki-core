import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import type { PatternRule } from "./pattern-lists.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";
import { findUnclosedSqliteDatabaseLines } from "./pattern-list-item-store-checks.ts";

const maxDirectExpectsPerTest = 20;
const maxPositionalParams = 4;

const srcRelativeImportPattern = /^(?:\.\.\/)+src\//;
const plainModuleSpecifierPattern = /\/plain(?:\/rules)?\.ts$/;
const plainFormatterImportPattern =
  /(?:PlainLines|RefusalText|RefusalMessage)$/;
const testRegistrationModifiers = new Set<string>([
  "only",
  "skip",
  "todo",
  "concurrent",
  "failing",
  "serial",
]);
const testRegistrationFactories = new Set<string>(["each", "skipIf", "if"]);

function isAllowlistedPositionalClump(file: string, name: string): boolean {
  return file === "src/note-section/section.ts" && name === "intentKeyFor";
}

function variableDeclarationClumpLines(
  sourceFile: ts.SourceFile,
  file: string,
  statement: ts.VariableStatement,
): readonly number[] {
  const lines: number[] = [];
  for (const declaration of statement.declarationList.declarations) {
    const init = declaration.initializer;
    if (
      init === undefined ||
      (!ts.isArrowFunction(init) && !ts.isFunctionExpression(init))
    ) {
      continue;
    }
    const name = ts.isIdentifier(declaration.name) ? declaration.name.text : "";
    if (
      !isAllowlistedPositionalClump(file, name) &&
      init.parameters.length > maxPositionalParams
    ) {
      lines.push(lineNumberOf(sourceFile, declaration));
    }
  }
  return lines;
}

function findPositionalParamClumpLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      const name = statement.name?.text ?? "";
      if (
        !isAllowlistedPositionalClump(file, name) &&
        statement.parameters.length > maxPositionalParams
      ) {
        lines.push(lineNumberOf(sourceFile, statement));
      }
    } else if (ts.isVariableStatement(statement)) {
      lines.push(...variableDeclarationClumpLines(sourceFile, file, statement));
    }
  }
  return sortedUnique(lines);
}

function proxyPlainImportLinesFor(
  sourceFile: ts.SourceFile,
  statement: ts.ImportDeclaration,
): readonly number[] {
  if (!ts.isStringLiteral(statement.moduleSpecifier)) return [];
  const specifier = statement.moduleSpecifier.text;
  if (!srcRelativeImportPattern.test(specifier)) return [];
  const clause = statement.importClause;
  if (clause === undefined || clause.isTypeOnly) return [];
  if (plainModuleSpecifierPattern.test(specifier)) {
    return [lineNumberOf(sourceFile, statement)];
  }
  const bindings = clause.namedBindings;
  if (bindings === undefined || !ts.isNamedImports(bindings)) return [];
  return bindings.elements.flatMap((element) => {
    if (element.isTypeOnly) return [];
    const importedName = element.propertyName?.text ?? element.name.text;
    return plainFormatterImportPattern.test(importedName)
      ? [lineNumberOf(sourceFile, element)]
      : [];
  });
}

function collectSrcNamespaceImports(
  sourceFile: ts.SourceFile,
): ReadonlySet<string> {
  const namespaces = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    if (
      !srcRelativeImportPattern.test(specifier) ||
      plainModuleSpecifierPattern.test(specifier)
    ) {
      continue;
    }
    const clause = statement.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    const bindings = clause.namedBindings;
    if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text);
    }
  }
  return namespaces;
}

function isPlainNamespaceAccess(
  node: ts.Node,
  namespaces: ReadonlySet<string>,
): boolean {
  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    namespaces.has(node.expression.text)
  ) {
    return plainFormatterImportPattern.test(node.name.text);
  }
  return (
    ts.isElementAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    namespaces.has(node.expression.text) &&
    ts.isStringLiteral(node.argumentExpression) &&
    plainFormatterImportPattern.test(node.argumentExpression.text)
  );
}

function bindingElementImportedName(element: ts.BindingElement): string {
  if (
    element.propertyName !== undefined &&
    ts.isIdentifier(element.propertyName)
  ) {
    return element.propertyName.text;
  }
  return ts.isIdentifier(element.name) ? element.name.text : "";
}

function destructuredNamespacePlainLines(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  namespaces: ReadonlySet<string>,
): readonly number[] {
  if (
    !ts.isVariableDeclaration(node) ||
    !ts.isObjectBindingPattern(node.name) ||
    node.initializer === undefined ||
    !ts.isIdentifier(node.initializer) ||
    !namespaces.has(node.initializer.text)
  ) {
    return [];
  }
  return node.name.elements.flatMap((element) =>
    plainFormatterImportPattern.test(bindingElementImportedName(element))
      ? [lineNumberOf(sourceFile, element)]
      : [],
  );
}

function namespacePlainAccessLines(
  sourceFile: ts.SourceFile,
  namespaces: ReadonlySet<string>,
): readonly number[] {
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (isPlainNamespaceAccess(node, namespaces)) {
      lines.push(lineNumberOf(sourceFile, node));
    } else {
      lines.push(
        ...destructuredNamespacePlainLines(sourceFile, node, namespaces),
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return lines;
}

function findProxyPlainTestImportLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const importLines = sourceFile.statements.flatMap((statement) =>
    ts.isImportDeclaration(statement)
      ? proxyPlainImportLinesFor(sourceFile, statement)
      : [],
  );
  const namespaces = collectSrcNamespaceImports(sourceFile);
  const accessLines =
    namespaces.size > 0
      ? namespacePlainAccessLines(sourceFile, namespaces)
      : [];
  return sortedUnique([...importLines, ...accessLines]);
}

function isTestBaseIdentifier(node: ts.Expression): boolean {
  return ts.isIdentifier(node) && (node.text === "test" || node.text === "it");
}

function isTestRegistrationCallee(expression: ts.Expression): boolean {
  if (isTestBaseIdentifier(expression)) return true;
  if (ts.isPropertyAccessExpression(expression)) {
    return (
      testRegistrationModifiers.has(expression.name.text) &&
      isTestRegistrationCallee(expression.expression)
    );
  }
  if (
    ts.isCallExpression(expression) &&
    ts.isPropertyAccessExpression(expression.expression)
  ) {
    return (
      testRegistrationFactories.has(expression.expression.name.text) &&
      isTestRegistrationCallee(expression.expression.expression)
    );
  }
  return false;
}

function isTestRegistrationCall(node: ts.CallExpression): boolean {
  return isTestRegistrationCallee(node.expression);
}

function testCallbackArgument(
  node: ts.CallExpression,
): ts.ArrowFunction | ts.FunctionExpression | undefined {
  for (const argument of node.arguments.slice(1)) {
    if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) {
      return argument;
    }
  }
  return undefined;
}

function countDirectExpectCalls(body: ts.Node): number {
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      if (isTestRegistrationCall(node)) return;
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "expect"
      ) {
        count += 1;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return count;
}

function findTestBodyClaimLines(file: string, text: string): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isTestRegistrationCall(node)) {
      const callback = testCallbackArgument(node);
      if (
        callback !== undefined &&
        countDirectExpectCalls(callback.body) > maxDirectExpectsPerTest
      ) {
        lines.push(lineNumberOf(sourceFile, node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

export type CodePatternListSet = {
  readonly sqliteFinallyCloseOwnerEntries: readonly string[];
  readonly sqliteFinallyClosePatternList: readonly string[];
  readonly positionalParamClumpsPatternList: readonly string[];
  readonly noProxyPlainTestsPatternList: readonly string[];
  readonly testBodyClaimsPatternList: readonly string[];
};

export function buildCodePatternRules(
  lists: CodePatternListSet,
): readonly PatternRule[] {
  return [
    {
      id: "sqlite-finally-close",
      listName: "sqliteFinallyClosePatternList",
      permanentListName: "sqliteFinallyCloseOwnerEntries",
      scope: "code",
      match: { kind: "file", findLines: findUnclosedSqliteDatabaseLines },
      permanentEntries: lists.sqliteFinallyCloseOwnerEntries,
      allowedEntries: lists.sqliteFinallyClosePatternList,
      rule: "Every new Database(...) handle closes inside a finally block or afterEach.",
      repair:
        "wrap the Database use in try { ... } finally { db.close(); } (or close it in afterEach).",
    },
    {
      id: "positional-param-clumps",
      listName: "positionalParamClumpsPatternList",
      scope: "src",
      match: { kind: "file", findLines: findPositionalParamClumpLines },
      permanentEntries: [],
      allowedEntries: lists.positionalParamClumpsPatternList,
      rule: "Top-level functions in src/ take at most 4 positional parameters (public-surface intentKeyFor is allowlisted).",
      repair:
        "collapse the positional parameters into a single readonly named options object.",
    },
    {
      id: "no-proxy-plain-tests",
      listName: "noProxyPlainTestsPatternList",
      scope: "tests",
      match: { kind: "file", findLines: findProxyPlainTestImportLines },
      permanentEntries: [],
      allowedEntries: lists.noProxyPlainTestsPatternList,
      rule: "Test files verify plain output through the real CLI seam instead of importing internal plain formatters or refusal text builders from src/.",
      repair:
        "run the real command through spawnCliPlain (or fixtureWiki process) and assert its stdout directly.",
    },
    {
      id: "test-body-claims",
      listName: "testBodyClaimsPatternList",
      scope: "tests",
      match: { kind: "file", findLines: findTestBodyClaimLines },
      permanentEntries: [],
      allowedEntries: lists.testBodyClaimsPatternList,
      rule: "A single test(...) callback contains at most 20 direct expect(...) calls.",
      repair:
        "split unrelated assertions into focused tests or use a table-driven loop with a small helper.",
    },
  ];
}
