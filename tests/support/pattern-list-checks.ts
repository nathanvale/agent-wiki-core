import ts from "typescript";
import { nextFence } from "../../src/block-marker/rules.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import { exportClauseCarriesValue } from "./pattern-list-expected-checks.ts";
import {
  type PropertyReadRule,
  propertyReadHits,
} from "./pattern-list-property-reads.ts";
import type { PatternScanContext } from "./pattern-lists.ts";

const processModules = new Set<string>(["node:child_process", "child_process"]);

const spawnReach: PropertyReadRule = {
  objects: new Set(["Bun"]),
  members: new Set(["spawn", "spawnSync", "$"]),
  memberModules: new Set(["bun"]),
  objectModules: new Set(),
  refuseBuiltLoads: false,
};

const processModuleLoadReach: PropertyReadRule = {
  objects: new Set(),
  members: new Set(),
  memberModules: new Set(),
  objectModules: processModules,
  refuseBuiltLoads: false,
};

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

const processRunnerStarts = new Set<string>([
  "startChild",
  "startChildSession",
  "runChildAndWait",
  "runWithOwnTools",
]);

function importsProcessRunnerStart(statement: ts.ImportDeclaration): boolean {
  if (
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    !statement.moduleSpecifier.text.endsWith("scripts/process-runner.ts")
  ) {
    return false;
  }
  const clause = statement.importClause;
  if (clause === undefined || clause.isTypeOnly) return false;
  const bindings = clause.namedBindings;
  if (bindings === undefined) return false;
  if (ts.isNamespaceImport(bindings)) return true;
  return bindings.elements.some(
    (element) =>
      !element.isTypeOnly &&
      processRunnerStarts.has(element.propertyName?.text ?? element.name.text),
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
        importsBunProcess(node) ||
        importsProcessRunnerStart(node))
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
  for (const reach of [spawnReach, processModuleLoadReach]) {
    lines.push(...propertyReadHits(sourceFile, reach).map((use) => use.line));
  }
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

function matchesDeclaredRoute(
  tokens: readonly string[],
  commandRoutes: ReadonlySet<string>,
): boolean {
  let prefixLength = 0;
  for (const token of tokens) {
    if (!lowercaseWordPattern.test(token)) break;
    prefixLength += 1;
  }
  for (let length = prefixLength; length >= 2; length -= 1) {
    if (commandRoutes.has(tokens.slice(0, length).join(" "))) {
      return true;
    }
  }
  return false;
}

function isUnknownDocCommandSpan(
  span: string,
  vocabulary: {
    readonly subjects: ReadonlySet<string>;
    readonly verbs: ReadonlySet<string>;
  },
  commandRoutes: ReadonlySet<string>,
): boolean {
  const tokens = span.trim().split(/\s+/);
  const [first, second] = tokens;
  if (first === undefined || second === undefined) return false;
  if (!lowercaseWordPattern.test(first) || !lowercaseWordPattern.test(second)) {
    return false;
  }
  if (externalCommandTools.has(first)) return false;
  if (nonCommandDocPhrases.has(`${first} ${second}`)) return false;
  if (!vocabulary.subjects.has(first) && !vocabulary.verbs.has(second)) {
    return false;
  }
  return !matchesDeclaredRoute(tokens, commandRoutes);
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
