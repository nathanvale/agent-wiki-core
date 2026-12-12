import { posix } from "node:path";
import ts from "typescript";
import { sortedUnique } from "./pattern-list-source-checks.ts";
import { lineNumberOf, literalText, parseTsSource } from "./pattern-lists.ts";
import type { PatternScanContext } from "./pattern-lists.ts";
import { isOracleFile } from "./pattern-scopes.ts";

const expectedVariablePattern = /^expected(?:$|[A-Z0-9_])/;
const srcImportSpecifierPattern =
  /^(?:(?:\.\.\/)+src\/|agent-wiki-core(?:\/|$))/;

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

function loadedSrcModule(node: ts.Node): boolean {
  let loaded = node;
  while (ts.isAwaitExpression(loaded) || ts.isParenthesizedExpression(loaded)) {
    loaded = loaded.expression;
  }
  const load = oracleLoadSpecifier(loaded);
  return (
    load.loads &&
    load.specifier !== null &&
    srcImportSpecifierPattern.test(load.specifier)
  );
}

function recordSrcLoadBinding(
  name: ts.BindingName,
  direct: Set<string>,
  namespaces: Set<string>,
): void {
  if (ts.isIdentifier(name)) {
    direct.add(name.text);
    namespaces.add(name.text);
    return;
  }
  for (const element of name.elements) {
    if (!ts.isOmittedExpression(element)) {
      recordSrcLoadBinding(element.name, direct, namespaces);
    }
  }
}

function recordSrcLoad(
  node: ts.Node,
  direct: Set<string>,
  namespaces: Set<string>,
): void {
  if (
    ts.isVariableDeclaration(node) &&
    node.initializer !== undefined &&
    loadedSrcModule(node.initializer)
  ) {
    recordSrcLoadBinding(node.name, direct, namespaces);
  }
  if (ts.isImportEqualsDeclaration(node) && loadedSrcModule(node)) {
    recordSrcLoadBinding(node.name, direct, namespaces);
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
  const visit = (node: ts.Node): void => {
    recordSrcLoad(node, direct, namespaces);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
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

export function exportClauseCarriesValue(
  clause: ts.NamedExportBindings | undefined,
): boolean {
  if (clause === undefined || !ts.isNamedExports(clause)) return true;
  return clause.elements.some((element) => !element.isTypeOnly);
}

function resolvedTestModule(file: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  return posix.normalize(posix.join(posix.dirname(file), specifier));
}

function isOracleImportAllowed(
  file: string,
  specifier: string | null,
): boolean {
  if (specifier === null) return false;
  if (specifier.startsWith("node:")) return true;
  const resolved = resolvedTestModule(file, specifier);
  return resolved !== null && isOracleFile(resolved);
}

function importCarriesValue(statement: ts.ImportDeclaration): boolean {
  const clause = statement.importClause;
  if (clause === undefined) return true;
  if (clause.isTypeOnly) return false;
  if (clause.name !== undefined) return true;
  const bindings = clause.namedBindings;
  if (bindings === undefined || ts.isNamespaceImport(bindings)) return true;
  return bindings.elements.some((element) => !element.isTypeOnly);
}

function oracleLoadSpecifier(node: ts.Node): {
  readonly loads: boolean;
  readonly specifier: string | null;
} {
  if (ts.isImportDeclaration(node)) {
    return {
      loads: importCarriesValue(node),
      specifier: literalText(node.moduleSpecifier),
    };
  }
  if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
    return {
      loads: !node.isTypeOnly && exportClauseCarriesValue(node.exportClause),
      specifier: literalText(node.moduleSpecifier),
    };
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    ts.isExternalModuleReference(node.moduleReference)
  ) {
    return {
      loads: !node.isTypeOnly,
      specifier: literalText(node.moduleReference.expression),
    };
  }
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) &&
        node.expression.text === "require") ||
      (ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "getBuiltinModule"))
  ) {
    return { loads: true, specifier: literalText(node.arguments[0]) };
  }
  return { loads: false, specifier: null };
}

function oracleImportLines(
  file: string,
  sourceFile: ts.SourceFile,
): readonly number[] {
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    const load = oracleLoadSpecifier(node);
    if (load.loads && !isOracleImportAllowed(file, load.specifier)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

type HelperImport = {
  readonly module: string;
  readonly name: string;
};

const helperTraceDepth = 4;

type HelperImports = {
  readonly direct: Map<string, HelperImport>;
  readonly namespaces: Map<string, string>;
};

function helperImportModule(
  file: string,
  statement: ts.ImportDeclaration,
): string | null {
  const specifier = literalText(statement.moduleSpecifier);
  return specifier === null ? null : resolvedTestModule(file, specifier);
}

function recordHelperBindings(
  module: string,
  clause: ts.ImportClause,
  imports: HelperImports,
): void {
  if (clause.name !== undefined) {
    imports.direct.set(clause.name.text, { module, name: "default" });
  }
  const bindings = clause.namedBindings;
  if (bindings === undefined) return;
  if (ts.isNamespaceImport(bindings)) {
    imports.namespaces.set(bindings.name.text, module);
    return;
  }
  for (const element of bindings.elements) {
    if (element.isTypeOnly) continue;
    imports.direct.set(element.name.text, {
      module,
      name: element.propertyName?.text ?? element.name.text,
    });
  }
}

function helperImportsOf(
  file: string,
  sourceFile: ts.SourceFile,
): HelperImports {
  const imports: HelperImports = { direct: new Map(), namespaces: new Map() };
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const module = helperImportModule(file, statement);
    const clause = statement.importClause;
    if (module === null || clause === undefined || clause.isTypeOnly) {
      continue;
    }
    recordHelperBindings(module, clause, imports);
  }
  return imports;
}

function declaredBody(sourceFile: ts.SourceFile, name: string): ts.Node | null {
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name) {
      return statement;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
        return declaration.initializer ?? null;
      }
    }
  }
  return null;
}

function reexportReaches(
  statement: ts.ExportDeclaration,
  module: string,
  name: string,
  helperReachesSrc: (target: HelperImport, depth: number) => boolean,
  depth: number,
): boolean {
  const specifier = literalText(statement.moduleSpecifier);
  if (specifier === null || statement.isTypeOnly) return false;
  const clause = statement.exportClause;
  const imported =
    clause === undefined
      ? name
      : ts.isNamedExports(clause)
        ? clause.elements.find(
            (element) => !element.isTypeOnly && element.name.text === name,
          )
        : undefined;
  if (imported === undefined) return false;
  const importedName =
    typeof imported === "string"
      ? imported
      : (imported.propertyName?.text ?? imported.name.text);
  if (srcImportSpecifierPattern.test(specifier)) return true;
  const target = resolvedTestModule(module, specifier);
  return (
    target !== null &&
    helperReachesSrc({ module: target, name: importedName }, depth + 1)
  );
}

function localExportName(sourceFile: ts.SourceFile, name: string): string {
  for (const statement of sourceFile.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.moduleSpecifier !== undefined ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause)
    ) {
      continue;
    }
    for (const element of statement.exportClause.elements) {
      if (element.name.text === name) {
        return element.propertyName?.text ?? element.name.text;
      }
    }
  }
  return name;
}

function makeHelperTrace(
  testsTree: ReadonlyMap<string, string>,
): (target: HelperImport, depth: number) => boolean {
  const parsed = new Map<string, ts.SourceFile>();
  const parsedModule = (module: string): ts.SourceFile | null => {
    const known = parsed.get(module);
    if (known !== undefined) return known;
    const text = testsTree.get(module);
    if (text === undefined) return null;
    const sourceFile = parseTsSource(module, text);
    parsed.set(module, sourceFile);
    return sourceFile;
  };
  const helperReachesSrc = (target: HelperImport, depth: number): boolean => {
    if (isOracleFile(target.module)) return false;
    if (depth > helperTraceDepth) return true;
    const sourceFile = parsedModule(target.module);
    if (sourceFile === null) return false;
    for (const statement of sourceFile.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier !== undefined &&
        reexportReaches(
          statement,
          target.module,
          target.name,
          helperReachesSrc,
          depth,
        )
      ) {
        return true;
      }
    }
    const local = localExportName(sourceFile, target.name);
    const srcImports = collectSrcValueImports(sourceFile);
    if (srcImports.direct.has(local) || srcImports.namespaces.has(local)) {
      return true;
    }
    const helperImports = helperImportsOf(target.module, sourceFile);
    const forwarded = helperImports.direct.get(local);
    if (forwarded !== undefined) {
      return helperReachesSrc(forwarded, depth + 1);
    }
    const body = declaredBody(sourceFile, local);
    return (
      body !== null &&
      (callsSrcImport(body, srcImports.direct, srcImports.namespaces) ||
        callsTracedHelper(body, helperImports, (next) =>
          helperReachesSrc(next, depth + 1),
        ))
    );
  };
  return helperReachesSrc;
}

function callsTracedHelper(
  node: ts.Node,
  imports: HelperImports,
  reaches: (target: HelperImport) => boolean,
): boolean {
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (ts.isIdentifier(callee)) {
      const target = imports.direct.get(callee.text);
      if (target !== undefined && reaches(target)) return true;
    }
    if (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression)
    ) {
      const module = imports.namespaces.get(callee.expression.text);
      if (module !== undefined && reaches({ module, name: callee.name.text })) {
        return true;
      }
    }
  }
  let found = false;
  ts.forEachChild(node, (child) => {
    if (!found && callsTracedHelper(child, imports, reaches)) found = true;
  });
  return found;
}

function expectedValueSources(sourceFile: ts.SourceFile): readonly ts.Node[] {
  const sources: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      expectedVariablePattern.test(node.name.text) &&
      node.initializer !== undefined
    ) {
      sources.push(node);
    }
    if (ts.isCallExpression(node) && isExpectAssertionCall(node)) {
      sources.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sources;
}

function expectedValueParts(node: ts.Node): readonly ts.Node[] {
  if (ts.isVariableDeclaration(node)) {
    return node.initializer === undefined ? [] : [node.initializer];
  }
  return ts.isCallExpression(node) ? node.arguments : [];
}

export function findNonIndependentOracleLines(
  file: string,
  text: string,
  context: PatternScanContext,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  if (isOracleFile(file)) return oracleImportLines(file, sourceFile);
  const { direct, namespaces } = collectSrcValueImports(sourceFile);
  const helperImports = helperImportsOf(file, sourceFile);
  const trace = makeHelperTrace(context.testsTree);
  const reaches = (target: HelperImport): boolean => trace(target, 0);
  const lines: number[] = [];
  for (const source of expectedValueSources(sourceFile)) {
    const parts = expectedValueParts(source);
    if (
      parts.some(
        (part) =>
          callsSrcImport(part, direct, namespaces) ||
          callsTracedHelper(part, helperImports, reaches),
      )
    ) {
      lines.push(lineNumberOf(sourceFile, source));
    }
  }
  return sortedUnique(lines);
}
