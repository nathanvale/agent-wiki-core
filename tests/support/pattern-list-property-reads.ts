import ts from "typescript";
import {
  bindingPatternUses,
  lineNumberOf,
  literalText,
  skipWrappers,
} from "./pattern-lists.ts";

export type PropertyReadRule = {
  readonly objects: ReadonlySet<string>;
  readonly members: ReadonlySet<string>;
  readonly memberModules: ReadonlySet<string>;
  readonly objectModules: ReadonlySet<string>;
  readonly refuseBuiltLoads: boolean;
  readonly chain?: ModifierChain;
};

type ModifierChain = {
  readonly properties: ReadonlySet<string>;
  readonly calls: ReadonlySet<string>;
};

type PropertyReadHit =
  | {
      readonly kind: "member";
      readonly line: number;
      readonly access: ts.Expression;
    }
  | { readonly kind: "escape"; readonly line: number }
  | { readonly kind: "load"; readonly line: number };

type Bindings = {
  readonly objects: Set<string>;
  readonly holders: Set<string>;
};

type ParentSlot =
  | {
      readonly kind: "keyed";
      readonly key: string | null;
      readonly access: ts.Expression;
    }
  | { readonly kind: "destructured"; readonly pattern: ts.ObjectBindingPattern }
  | { readonly kind: "harmless" }
  | { readonly kind: "escaped" };

const globalHolder = "globalThis";
const loaderNames = new Set<string>(["require"]);
const builtinLoaderMember = "getBuiltinModule";
const builtLoaderImports = new Set<string>(["createRequire"]);
const builtLoaderModules = new Set<string>(["module", "node:module"]);
const keyAccessHolder = "Reflect";
const keyAccessFunction = "spyOn";

function importedName(
  element: ts.ImportSpecifier | ts.ExportSpecifier,
): string {
  return element.propertyName?.text ?? element.name.text;
}

function isKeyAccessCall(node: ts.Node, target: ts.Expression): boolean {
  if (!ts.isCallExpression(node) || node.arguments[0] !== target) return false;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return callee.text === keyAccessFunction;
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const holdsKeys =
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === keyAccessHolder;
  return holdsKeys || callee.name.text === keyAccessFunction;
}

function recordMemberModuleImport(
  clause: ts.ImportClause,
  bindings: Bindings,
): void {
  if (clause.name !== undefined) bindings.objects.add(clause.name.text);
  const named = clause.namedBindings;
  if (named !== undefined && ts.isNamespaceImport(named)) {
    bindings.objects.add(named.name.text);
  }
}

function recordObjectModuleImport(
  clause: ts.ImportClause,
  reach: PropertyReadRule,
  bindings: Bindings,
): void {
  const named = clause.namedBindings;
  if (named === undefined) return;
  if (ts.isNamespaceImport(named)) {
    bindings.holders.add(named.name.text);
    return;
  }
  for (const element of named.elements) {
    if (!element.isTypeOnly && reach.objects.has(importedName(element))) {
      bindings.objects.add(element.name.text);
    }
  }
}

function bindingsOf(
  sourceFile: ts.SourceFile,
  reach: PropertyReadRule,
): Bindings {
  const bindings: Bindings = {
    objects: new Set<string>(reach.objects),
    holders: new Set<string>([globalHolder]),
  };
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = literalText(statement.moduleSpecifier);
    const clause = statement.importClause;
    if (specifier === null || clause === undefined || clause.isTypeOnly) {
      continue;
    }
    if (reach.memberModules.has(specifier)) {
      recordMemberModuleImport(clause, bindings);
    }
    if (reach.objectModules.has(specifier)) {
      recordObjectModuleImport(clause, reach, bindings);
    }
  }
  return bindings;
}

function isNameSlot(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isShorthandPropertyAssignment(parent)) return false;
  return (
    Reflect.get(parent, "name") === node ||
    Reflect.get(parent, "propertyName") === node ||
    ts.isTypeNode(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isLabeledStatement(parent) ||
    ts.isBreakOrContinueStatement(parent)
  );
}

function keyedSlot(outer: ts.Expression, parent: ts.Node): ParentSlot | null {
  if (ts.isPropertyAccessExpression(parent) && parent.expression === outer) {
    return { kind: "keyed", key: parent.name.text, access: parent };
  }
  if (ts.isElementAccessExpression(parent) && parent.expression === outer) {
    return {
      kind: "keyed",
      key: literalText(parent.argumentExpression),
      access: parent,
    };
  }
  if (ts.isCallExpression(parent) && isKeyAccessCall(parent, outer)) {
    return {
      kind: "keyed",
      key: literalText(parent.arguments[1]),
      access: parent,
    };
  }
  return null;
}

function isHarmlessSlot(outer: ts.Expression, parent: ts.Node): boolean {
  if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
    return parent.expression === outer;
  }
  if (ts.isTypeOfExpression(parent)) return true;
  return (
    ts.isBinaryExpression(parent) &&
    parent.right === outer &&
    parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword
  );
}

function parentSlot(outer: ts.Expression): ParentSlot {
  const parent = outer.parent;
  const keyed = keyedSlot(outer, parent);
  if (keyed !== null) return keyed;
  if (isHarmlessSlot(outer, parent)) return { kind: "harmless" };
  if (
    ts.isVariableDeclaration(parent) &&
    parent.initializer === outer &&
    ts.isObjectBindingPattern(parent.name)
  ) {
    return { kind: "destructured", pattern: parent.name };
  }
  return { kind: "escaped" };
}

function chainedReference(
  access: ts.Expression,
  key: string,
  chain: ModifierChain | undefined,
): ts.Expression | null {
  if (chain === undefined) return null;
  if (chain.properties.has(key)) return access;
  if (!chain.calls.has(key)) return null;
  const outer = skipWrappers(access);
  const call = outer.parent;
  return ts.isCallExpression(call) && call.expression === outer ? call : access;
}

function readKeys(reach: PropertyReadRule): ReadonlySet<string> {
  if (reach.chain === undefined) return reach.members;
  return new Set<string>([
    ...reach.members,
    ...reach.chain.properties,
    ...reach.chain.calls,
  ]);
}

function objectHit(
  sourceFile: ts.SourceFile,
  reference: ts.Expression,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  const outer = skipWrappers(reference);
  const line = lineNumberOf(sourceFile, outer);
  const slot = parentSlot(outer);
  switch (slot.kind) {
    case "keyed": {
      if (slot.key === null) return { kind: "escape", line };
      if (reach.members.has(slot.key)) {
        return { kind: "member", line, access: slot.access };
      }
      const next = chainedReference(slot.access, slot.key, reach.chain);
      return next === null ? null : objectHit(sourceFile, next, reach);
    }
    case "destructured":
      return bindingPatternUses(slot.pattern, readKeys(reach))
        ? { kind: "escape", line }
        : null;
    case "harmless":
      return null;
    case "escaped":
      return { kind: "escape", line };
    default: {
      const unhandled: never = slot;
      return unhandled;
    }
  }
}

function holderHit(
  sourceFile: ts.SourceFile,
  holder: ts.Identifier,
  objects: ReadonlySet<string>,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  const outer = skipWrappers(holder);
  const line = lineNumberOf(sourceFile, outer);
  const slot = parentSlot(outer);
  switch (slot.kind) {
    case "keyed":
      if (slot.key === null) return { kind: "escape", line };
      return objects.has(slot.key)
        ? objectHit(sourceFile, slot.access, reach)
        : null;
    case "destructured":
      return bindingPatternUses(slot.pattern, objects)
        ? { kind: "escape", line }
        : null;
    case "harmless":
      return null;
    case "escaped":
      return { kind: "escape", line };
    default: {
      const unhandled: never = slot;
      return unhandled;
    }
  }
}

function reachedModules(reach: PropertyReadRule): ReadonlySet<string> {
  return new Set<string>([...reach.memberModules, ...reach.objectModules]);
}

function specifierHit(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  specifier: string | null,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  const reached =
    specifier === null
      ? reach.refuseBuiltLoads
      : reachedModules(reach).has(specifier);
  return reached
    ? { kind: "load", line: lineNumberOf(sourceFile, node) }
    : null;
}

function importsBuiltLoader(statement: ts.ImportDeclaration): boolean {
  const specifier = literalText(statement.moduleSpecifier);
  const clause = statement.importClause;
  const named = clause?.namedBindings;
  return (
    specifier !== null &&
    builtLoaderModules.has(specifier) &&
    clause?.isTypeOnly === false &&
    named !== undefined &&
    ts.isNamedImports(named) &&
    named.elements.some(
      (element) =>
        !element.isTypeOnly && builtLoaderImports.has(importedName(element)),
    )
  );
}

function importsReachedMember(
  statement: ts.ImportDeclaration,
  reach: PropertyReadRule,
): boolean {
  const specifier = literalText(statement.moduleSpecifier);
  const clause = statement.importClause;
  const named = clause?.namedBindings;
  if (specifier === null || clause === undefined || clause.isTypeOnly) {
    return false;
  }
  if (!reach.memberModules.has(specifier)) return false;
  if (named === undefined || !ts.isNamedImports(named)) return false;
  return named.elements.some(
    (element) =>
      !element.isTypeOnly && reach.members.has(importedName(element)),
  );
}

function importHit(
  sourceFile: ts.SourceFile,
  statement: ts.ImportDeclaration,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  const loads =
    (reach.refuseBuiltLoads && importsBuiltLoader(statement)) ||
    importsReachedMember(statement, reach);
  return loads
    ? { kind: "load", line: lineNumberOf(sourceFile, statement) }
    : null;
}

function exportHit(
  sourceFile: ts.SourceFile,
  statement: ts.ExportDeclaration,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  const specifier = literalText(statement.moduleSpecifier);
  if (statement.isTypeOnly || specifier === null) return null;
  if (!reachedModules(reach).has(specifier)) return null;
  const clause = statement.exportClause;
  const exported = new Set<string>([...reach.members, ...reach.objects]);
  const carries =
    clause === undefined ||
    !ts.isNamedExports(clause) ||
    clause.elements.some(
      (element) => !element.isTypeOnly && exported.has(importedName(element)),
    );
  return carries
    ? { kind: "load", line: lineNumberOf(sourceFile, statement) }
    : null;
}

function isLoaderCall(node: ts.CallExpression): boolean {
  if (node.expression.kind === ts.SyntaxKind.ImportKeyword) return true;
  if (ts.isIdentifier(node.expression)) {
    return loaderNames.has(node.expression.text);
  }
  return (
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === builtinLoaderMember
  );
}

function loadHit(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  if (ts.isImportEqualsDeclaration(node)) {
    const reference = node.moduleReference;
    if (!ts.isExternalModuleReference(reference) || node.isTypeOnly) {
      return null;
    }
    return specifierHit(
      sourceFile,
      node,
      literalText(reference.expression),
      reach,
    );
  }
  if (!ts.isCallExpression(node) || !isLoaderCall(node)) return null;
  return specifierHit(sourceFile, node, literalText(node.arguments[0]), reach);
}

function identifierHit(
  sourceFile: ts.SourceFile,
  node: ts.Identifier,
  bindings: Bindings,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  if (isNameSlot(node)) return null;
  if (bindings.objects.has(node.text)) {
    return objectHit(sourceFile, node, reach);
  }
  if (bindings.holders.has(node.text)) {
    return holderHit(sourceFile, node, bindings.objects, reach);
  }
  return null;
}

function entityPath(name: ts.EntityName): readonly string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return [...entityPath(name.left), name.right.text];
}

function aliasedObjectKey(
  path: readonly string[],
  bindings: Bindings,
): { readonly key: string | undefined } | null {
  const [first, second, third] = path;
  if (first !== undefined && bindings.objects.has(first)) {
    return { key: second };
  }
  if (first === undefined || !bindings.holders.has(first)) return null;
  if (second === undefined) return { key: undefined };
  return bindings.objects.has(second) ? { key: third } : null;
}

function importAliasHit(
  sourceFile: ts.SourceFile,
  node: ts.ImportEqualsDeclaration,
  bindings: Bindings,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  if (ts.isExternalModuleReference(node.moduleReference)) return null;
  const aliased = aliasedObjectKey(entityPath(node.moduleReference), bindings);
  if (aliased === null) return null;
  const unreadable = aliased.key === undefined || aliased.key === "";
  if (!unreadable && !reach.members.has(aliased.key)) return null;
  return { kind: "escape", line: lineNumberOf(sourceFile, node) };
}

function nodeHit(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  bindings: Bindings,
  reach: PropertyReadRule,
): PropertyReadHit | null {
  if (ts.isImportDeclaration(node)) return importHit(sourceFile, node, reach);
  if (ts.isImportEqualsDeclaration(node)) {
    const aliased = importAliasHit(sourceFile, node, bindings, reach);
    if (aliased !== null) return aliased;
  }
  if (ts.isExportDeclaration(node)) return exportHit(sourceFile, node, reach);
  if (ts.isIdentifier(node)) {
    return identifierHit(sourceFile, node, bindings, reach);
  }
  return loadHit(sourceFile, node, reach);
}

export function propertyReadHits(
  sourceFile: ts.SourceFile,
  reach: PropertyReadRule,
): readonly PropertyReadHit[] {
  const bindings = bindingsOf(sourceFile, reach);
  const hits: PropertyReadHit[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node)) return;
    const found = nodeHit(sourceFile, node, bindings, reach);
    if (found !== null) hits.push(found);
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isEntityName(node.moduleReference)
    ) {
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return hits;
}
