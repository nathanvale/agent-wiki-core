import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";

type SqliteDatabaseImports = {
  readonly constructorNames: ReadonlySet<string>;
  readonly namespaceNames: ReadonlySet<string>;
};

function isNestedExecutableScope(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isClassExpression(node)
  );
}

function collectBindingAliases(
  block: ts.Node,
  bindingName: string,
): ReadonlySet<string> {
  const aliases = new Set<string>([bindingName]);
  const visit = (node: ts.Node): void => {
    if (isNestedExecutableScope(node)) return;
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
    if (closed || isNestedExecutableScope(node)) return;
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
  return (
    callback !== undefined &&
    (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
    blockClosesBinding(callback.body, bindingName)
  );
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
  let previous: ts.Node = node;
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (
      ts.isTryStatement(current) &&
      previous === current.tryBlock &&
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
    previous = current;
    current = current.parent;
  }
  return false;
}

function recordNamedSqliteImports(
  bindings: ts.NamedImports,
  constructorNames: Set<string>,
): void {
  for (const element of bindings.elements) {
    if (element.isTypeOnly) continue;
    const importedName = element.propertyName?.text ?? element.name.text;
    if (importedName === "Database" || importedName === "default") {
      constructorNames.add(element.name.text);
    }
  }
}

function recordSqliteImportStatement(
  statement: ts.Statement,
  constructorNames: Set<string>,
  namespaceNames: Set<string>,
): void {
  if (
    !ts.isImportDeclaration(statement) ||
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    statement.moduleSpecifier.text !== "bun:sqlite"
  ) {
    return;
  }
  const clause = statement.importClause;
  if (clause === undefined || clause.isTypeOnly) return;
  if (clause.name !== undefined) constructorNames.add(clause.name.text);
  const bindings = clause.namedBindings;
  if (bindings === undefined) return;
  if (ts.isNamespaceImport(bindings)) {
    namespaceNames.add(bindings.name.text);
  } else {
    recordNamedSqliteImports(bindings, constructorNames);
  }
}

function collectSqliteDatabaseImports(
  sourceFile: ts.SourceFile,
): SqliteDatabaseImports {
  const constructorNames = new Set<string>(["Database"]);
  const namespaceNames = new Set<string>();
  for (const statement of sourceFile.statements) {
    recordSqliteImportStatement(statement, constructorNames, namespaceNames);
  }
  return { constructorNames, namespaceNames };
}

function isSqliteDatabaseCallee(
  expression: ts.Expression,
  imports: SqliteDatabaseImports,
): boolean {
  if (ts.isIdentifier(expression)) {
    return imports.constructorNames.has(expression.text);
  }
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    imports.namespaceNames.has(expression.expression.text) &&
    (expression.name.text === "Database" || expression.name.text === "default")
  );
}

function isUnclosedDatabaseExpression(
  node: ts.Node,
  imports: SqliteDatabaseImports,
): boolean {
  if (
    !ts.isNewExpression(node) ||
    !isSqliteDatabaseCallee(node.expression, imports)
  ) {
    return false;
  }
  const bindingName = databaseBindingName(node);
  return (
    bindingName === null ||
    !isDatabaseClosedInFinallyOrAfterEach(node, bindingName)
  );
}

export function findUnclosedSqliteDatabaseLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const imports = collectSqliteDatabaseImports(sourceFile);
  const lines: number[] = [];
  const collect = (node: ts.Node): void => {
    if (isUnclosedDatabaseExpression(node, imports)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);
  return sortedUnique(lines);
}
