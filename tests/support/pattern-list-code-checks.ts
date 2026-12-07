import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import type { PatternRule } from "./pattern-lists.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";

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
]);

function collectBindingAliases(
  block: ts.Node,
  bindingName: string,
): ReadonlySet<string> {
  const aliases = new Set<string>([bindingName]);
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      ts.isIdentifier(node.initializer) &&
      aliases.has(node.initializer.text)
    ) {
      aliases.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(block);
  return aliases;
}

function blockClosesBinding(block: ts.Node, bindingName: string): boolean {
  const names = collectBindingAliases(block, bindingName);
  let closed = false;
  const visit = (node: ts.Node): void => {
    if (closed) return;
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "close" &&
      ts.isIdentifier(node.expression.expression) &&
      names.has(node.expression.expression.text)
    ) {
      closed = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(block);
  return closed;
}

function statementIsAfterEachClosing(
  statement: ts.Statement,
  bindingName: string,
): boolean {
  if (
    !ts.isExpressionStatement(statement) ||
    !ts.isCallExpression(statement.expression) ||
    !ts.isIdentifier(statement.expression.expression) ||
    statement.expression.expression.text !== "afterEach"
  ) {
    return false;
  }
  const callback = statement.expression.arguments[0];
  return callback !== undefined && blockClosesBinding(callback, bindingName);
}

function enclosingStatementIn(
  statements: ts.NodeArray<ts.Statement>,
  target: ts.Node,
): number {
  let current: ts.Node | undefined = target;
  while (current !== undefined) {
    const index = statements.findIndex((statement) => statement === current);
    if (index >= 0) return index;
    current = current.parent;
  }
  return -1;
}

function databaseBindingName(node: ts.NewExpression): string | null {
  const parent = node.parent;
  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(parent.left)
  ) {
    return parent.left.text;
  }
  return null;
}

function blockListClosesBinding(
  statements: ts.NodeArray<ts.Statement>,
  node: ts.NewExpression,
  bindingName: string,
): boolean {
  const statementIndex = enclosingStatementIn(statements, node);
  return statements.some(
    (statement, index) =>
      statementIsAfterEachClosing(statement, bindingName) ||
      (statementIndex >= 0 &&
        index > statementIndex &&
        ts.isTryStatement(statement) &&
        statement.finallyBlock !== undefined &&
        blockClosesBinding(statement.finallyBlock, bindingName)),
  );
}

function isDatabaseClosedInFinallyOrAfterEach(
  node: ts.NewExpression,
  bindingName: string,
): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (
      ts.isTryStatement(current) &&
      current.finallyBlock !== undefined &&
      blockClosesBinding(current.finallyBlock, bindingName)
    ) {
      return true;
    }
    if (
      (ts.isBlock(current) || ts.isSourceFile(current)) &&
      blockListClosesBinding(current.statements, node, bindingName)
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function isUnclosedDatabaseExpression(node: ts.Node): boolean {
  if (
    !ts.isNewExpression(node) ||
    !ts.isIdentifier(node.expression) ||
    node.expression.text !== "Database"
  ) {
    return false;
  }
  const bindingName = databaseBindingName(node);
  return (
    bindingName === null ||
    !isDatabaseClosedInFinallyOrAfterEach(node, bindingName)
  );
}

function findUnclosedSqliteDatabaseLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const collect = (node: ts.Node): void => {
    if (isUnclosedDatabaseExpression(node)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);
  return sortedUnique(lines);
}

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

function findProxyPlainTestImportLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines = sourceFile.statements.flatMap((statement) =>
    ts.isImportDeclaration(statement)
      ? proxyPlainImportLinesFor(sourceFile, statement)
      : [],
  );
  return sortedUnique(lines);
}

function isTestBaseIdentifier(node: ts.Expression): boolean {
  return ts.isIdentifier(node) && (node.text === "test" || node.text === "it");
}

function isTestRegistrationCall(node: ts.CallExpression): boolean {
  if (isTestBaseIdentifier(node.expression)) return true;
  if (
    ts.isPropertyAccessExpression(node.expression) &&
    isTestBaseIdentifier(node.expression.expression) &&
    testRegistrationModifiers.has(node.expression.name.text)
  ) {
    return true;
  }
  if (
    ts.isCallExpression(node.expression) &&
    ts.isPropertyAccessExpression(node.expression.expression) &&
    isTestBaseIdentifier(node.expression.expression.expression) &&
    node.expression.expression.name.text === "each"
  ) {
    return true;
  }
  return false;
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
      const callback = node.arguments[1];
      if (
        callback !== undefined &&
        (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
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

function repeatedExpects(count: number): string {
  return Array.from(
    { length: count },
    (_, index) => `expect(value).toBe(${String(index)});`,
  ).join("\n  ");
}

export const codePatternRuleSamples = [
  {
    ruleId: "sqlite-finally-close",
    sampleFile: "tests/sample-sqlite.test.ts",
    mustMatch: [
      'const db = new Database(path);\ndb.run("SELECT 1");\ndb.close();',
      'const db = new Database(path);\ntry { db.run("SELECT 1"); } catch (e) { db.close(); }',
      'new Database(path).run("SELECT 1");',
      'const db = new Database(path);\nconst other = new Database(otherPath);\ntry { other.run("SELECT 1"); } finally { other.close(); }',
    ],
    mustAllow: [
      'const db = new Database(path);\ntry { db.run("SELECT 1"); } finally { db.close(); }',
      "let db: Database | null = null;\ntry { db = new Database(path); } finally { if (db !== null) { const handle: Database = db; handle.close(); } }",
      "let db: Database | null = null;\nafterEach(() => { db?.close(); });\ndb = new Database(path);",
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
    ],
    mustAllow: [
      'import type { ChapterPlanWindow } from "../src/relationship/chapter-plan/rules.ts";',
      'import { readItemStore } from "../src/shared/item-store/read.ts";',
      'import { runStateReportPlain } from "./support/chapter-apply-settle.ts";',
    ],
  },
  {
    ruleId: "test-body-claims",
    sampleFile: "tests/sample-claims.test.ts",
    mustMatch: [
      `test("too many expects", () => {\n  ${repeatedExpects(21)}\n});`,
      `test.each([1, 2])("table too many", () => {\n  ${repeatedExpects(21)}\n});`,
    ],
    mustAllow: [
      `test("at boundary", () => {\n  ${repeatedExpects(20)}\n});`,
      `test("first", () => {\n  ${repeatedExpects(12)}\n});\ntest("second", () => {\n  ${repeatedExpects(12)}\n});`,
    ],
  },
] as const;
