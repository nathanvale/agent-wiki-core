import ts from "typescript";
import { nextFence } from "../../src/block-marker/rules.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import { isSupportOracleFile } from "./pattern-scopes.ts";
import type { PatternScanContext } from "./pattern-lists.ts";

const processModules = new Set<string>(["node:child_process", "child_process"]);

const extraRouteSubjects = new Set<string>(["note-name", "wiki"]);

const extraRouteVerbs = new Set<string>([
  "apply",
  "check",
  "drift",
  "example",
  "list",
  "plan",
  "push",
  "render",
  "report",
  "summary",
]);

const externalCommandTools = new Set<string>([
  "biome",
  "bun",
  "bunx",
  "changeset",
  "eslint",
  "fallow",
  "gh",
  "git",
  "node",
  "npm",
  "npx",
  "pnpm",
  "rumdl",
  "tsc",
  "turbo",
  "yarn",
]);

const lowercaseWordPattern = /^[a-z][a-z0-9-]*$/;
const expectedVariablePattern = /^expected(?:$|[A-Z0-9_])/;
const srcImportSpecifierPattern =
  /^(?:(?:\.\.\/)+src\/|agent-wiki-core(?:\/|$))/;

export function collectCommandRoutes(
  srcContents: ReadonlyMap<string, string>,
): ReadonlySet<string> {
  const routes = new Set<string>();
  for (const [file, text] of srcContents.entries()) {
    const sourceFile = parseTsSource(file, text);
    const visit = (node: ts.Node): void => {
      if (
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "route" &&
        ts.isArrayLiteralExpression(node.initializer)
      ) {
        const segments: string[] = [];
        let literalOnly = true;
        for (const element of node.initializer.elements) {
          if (ts.isStringLiteral(element)) {
            segments.push(element.text);
          } else {
            literalOnly = false;
          }
        }
        if (literalOnly && segments.length > 0) {
          routes.add(segments.join(" "));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  return routes;
}

function recordSrcImportStatement(
  statement: ts.Statement,
  direct: Set<string>,
  namespaces: Set<string>,
): void {
  if (
    !ts.isImportDeclaration(statement) ||
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    !srcImportSpecifierPattern.test(statement.moduleSpecifier.text)
  ) {
    return;
  }
  const clause = statement.importClause;
  if (clause === undefined || clause.isTypeOnly) return;
  if (clause.name !== undefined) direct.add(clause.name.text);
  const bindings = clause.namedBindings;
  if (bindings === undefined) return;
  if (ts.isNamespaceImport(bindings)) {
    namespaces.add(bindings.name.text);
    return;
  }
  for (const element of bindings.elements) {
    if (!element.isTypeOnly) direct.add(element.name.text);
  }
}

function collectSrcValueImports(sourceFile: ts.SourceFile): {
  readonly direct: ReadonlySet<string>;
  readonly namespaces: ReadonlySet<string>;
} {
  const direct = new Set<string>();
  const namespaces = new Set<string>();
  for (const statement of sourceFile.statements) {
    recordSrcImportStatement(statement, direct, namespaces);
  }
  return { direct, namespaces };
}

function callsSrcImport(
  node: ts.Node,
  direct: ReadonlySet<string>,
  namespaces: ReadonlySet<string>,
): boolean {
  if (ts.isCallExpression(node)) {
    if (ts.isIdentifier(node.expression) && direct.has(node.expression.text)) {
      return true;
    }
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      namespaces.has(node.expression.expression.text)
    ) {
      return true;
    }
  }
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && callsSrcImport(child, direct, namespaces)) {
      found = true;
    }
  });
  return found;
}

function isExpectAssertionCall(node: ts.CallExpression): boolean {
  if (!ts.isPropertyAccessExpression(node.expression)) return false;
  if (!node.expression.name.text.startsWith("to")) return false;
  let receiver: ts.Expression = node.expression.expression;
  while (
    ts.isPropertyAccessExpression(receiver) &&
    (receiver.name.text === "not" ||
      receiver.name.text === "resolves" ||
      receiver.name.text === "rejects")
  ) {
    receiver = receiver.expression;
  }
  return (
    ts.isCallExpression(receiver) &&
    ts.isIdentifier(receiver.expression) &&
    receiver.expression.text === "expect"
  );
}

function isSrcSpecifier(node: ts.Node | undefined): boolean {
  return (
    node !== undefined &&
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
    srcImportSpecifierPattern.test(node.text)
  );
}

function isSrcValueImport(statement: ts.Statement): boolean {
  const direct = new Set<string>();
  const namespaces = new Set<string>();
  recordSrcImportStatement(statement, direct, namespaces);
  return direct.size > 0 || namespaces.size > 0;
}

function exportClauseCarriesValue(
  clause: ts.NamedExportBindings | undefined,
): boolean {
  if (clause === undefined || !ts.isNamedExports(clause)) return true;
  return clause.elements.some((element) => !element.isTypeOnly);
}

function isSrcValueReexport(statement: ts.Statement): boolean {
  if (
    !ts.isExportDeclaration(statement) ||
    statement.isTypeOnly ||
    !isSrcSpecifier(statement.moduleSpecifier)
  ) {
    return false;
  }
  return exportClauseCarriesValue(statement.exportClause);
}

function isDynamicSrcImport(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    isSrcSpecifier(node.arguments[0])
  );
}

function srcValueImportLines(sourceFile: ts.SourceFile): readonly number[] {
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) && isSrcValueImport(node)) ||
      (ts.isExportDeclaration(node) && isSrcValueReexport(node)) ||
      isDynamicSrcImport(node)
    ) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

export function findNonIndependentOracleLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  if (isSupportOracleFile(file)) return srcValueImportLines(sourceFile);
  const { direct, namespaces } = collectSrcValueImports(sourceFile);
  if (direct.size === 0 && namespaces.size === 0) return [];
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      expectedVariablePattern.test(node.name.text) &&
      node.initializer !== undefined &&
      callsSrcImport(node.initializer, direct, namespaces)
    ) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    if (
      ts.isCallExpression(node) &&
      isExpectAssertionCall(node) &&
      node.arguments.some((arg) => callsSrcImport(arg, direct, namespaces))
    ) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

const bunProcessMembers = new Set<string>(["spawn", "spawnSync", "$"]);

function importsBunProcess(statement: ts.ImportDeclaration): boolean {
  if (
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    statement.moduleSpecifier.text !== "bun"
  ) {
    return false;
  }
  const clause = statement.importClause;
  if (clause === undefined || clause.isTypeOnly) return false;
  if (clause.name !== undefined) return true;
  const bindings = clause.namedBindings;
  if (bindings === undefined) return false;
  if (ts.isNamespaceImport(bindings)) return true;
  return bindings.elements.some(
    (element) =>
      !element.isTypeOnly &&
      bunProcessMembers.has(element.propertyName?.text ?? element.name.text),
  );
}

function isBunReference(expression: ts.Expression): boolean {
  if (ts.isIdentifier(expression)) return expression.text === "Bun";
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "globalThis" &&
    expression.name.text === "Bun"
  );
}

function readsBunProcessMember(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node)) {
    return (
      isBunReference(node.expression) && bunProcessMembers.has(node.name.text)
    );
  }
  if (ts.isElementAccessExpression(node)) {
    const member = node.argumentExpression;
    return (
      isBunReference(node.expression) &&
      (ts.isStringLiteral(member) ||
        ts.isNoSubstitutionTemplateLiteral(member)) &&
      bunProcessMembers.has(member.text)
    );
  }
  if (
    ts.isVariableDeclaration(node) &&
    ts.isObjectBindingPattern(node.name) &&
    node.initializer !== undefined &&
    isBunReference(node.initializer)
  ) {
    return node.name.elements.some((element) => {
      const name = element.propertyName ?? element.name;
      return ts.isIdentifier(name) && bunProcessMembers.has(name.text);
    });
  }
  return false;
}

function exportsProcessModule(statement: ts.ExportDeclaration): boolean {
  if (
    statement.isTypeOnly ||
    statement.moduleSpecifier === undefined ||
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    !processModules.has(statement.moduleSpecifier.text)
  ) {
    return false;
  }
  return exportClauseCarriesValue(statement.exportClause);
}

function isDynamicProcessImport(node: ts.CallExpression): boolean {
  const loadsModule =
    node.expression.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(node.expression) && node.expression.text === "require");
  if (!loadsModule) return false;
  const specifier = node.arguments[0];
  return (
    specifier !== undefined &&
    (ts.isStringLiteral(specifier) ||
      ts.isNoSubstitutionTemplateLiteral(specifier)) &&
    processModules.has(specifier.text)
  );
}

export function findDirectProcessLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ((ts.isStringLiteral(node.moduleSpecifier) &&
        processModules.has(node.moduleSpecifier.text) &&
        node.importClause?.isTypeOnly !== true) ||
        importsBunProcess(node))
    ) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    if (ts.isExportDeclaration(node) && exportsProcessModule(node)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    if (ts.isCallExpression(node) && isDynamicProcessImport(node)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    if (readsBunProcessMember(node)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

function buildRouteVocabulary(commandRoutes: ReadonlySet<string>): {
  readonly subjects: ReadonlySet<string>;
  readonly verbs: ReadonlySet<string>;
} {
  const subjects = new Set<string>(extraRouteSubjects);
  const verbs = new Set<string>(extraRouteVerbs);
  for (const route of commandRoutes) {
    const parts = route.split(" ");
    const first = parts[0];
    const second = parts[1];
    if (first !== undefined && parts.length >= 2) subjects.add(first);
    if (second !== undefined) verbs.add(second);
  }
  return { subjects, verbs };
}

const nonCommandDocPhrases = new Set<string>(["evidence basis"]);

function isUnknownDocCommandSpan(
  span: string,
  vocabulary: {
    readonly subjects: ReadonlySet<string>;
    readonly verbs: ReadonlySet<string>;
  },
  commandRoutes: ReadonlySet<string>,
): boolean {
  const [first, second] = span.trim().split(/\s+/);
  if (first === undefined || second === undefined) return false;
  if (!lowercaseWordPattern.test(first) || !lowercaseWordPattern.test(second)) {
    return false;
  }
  if (externalCommandTools.has(first)) return false;
  if (nonCommandDocPhrases.has(`${first} ${second}`)) return false;
  if (!vocabulary.subjects.has(first) && !vocabulary.verbs.has(second)) {
    return false;
  }
  return !commandRoutes.has(`${first} ${second}`);
}

export function findUnknownDocCommandLines(
  _file: string,
  text: string,
  context: PatternScanContext,
): readonly number[] {
  const vocabulary = buildRouteVocabulary(context.commandRoutes);
  const lines: number[] = [];
  let fence: string | null = null;
  const rawLines = text.split(/\r?\n/);
  for (let index = 0; index < rawLines.length; index += 1) {
    const line = rawLines[index] ?? "";
    const updatedFence = nextFence(fence, line);
    const inFence = fence !== null || updatedFence !== null;
    fence = updatedFence;
    if (inFence) continue;
    for (const match of line.matchAll(/`([^`]+)`/g)) {
      const span = match[1] ?? "";
      if (isUnknownDocCommandSpan(span, vocabulary, context.commandRoutes)) {
        lines.push(index + 1);
      }
    }
  }
  return sortedUnique(lines);
}
