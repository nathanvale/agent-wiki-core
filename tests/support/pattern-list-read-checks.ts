import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import type { PatternRule } from "./pattern-lists.ts";
import {
  fsValueImportClause,
  sortedUnique,
} from "./pattern-list-source-checks.ts";

const bannedFsReaders = new Set<string>(["readFileSync", "readFile"]);

function staticTextOf(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    const parts = [
      node.head.text,
      ...node.templateSpans.map((span) => span.literal.text),
    ];
    return parts.join("");
  }
  return null;
}

function objectPropertyInitializer(
  literal: ts.ObjectLiteralExpression,
  name: string,
): ts.Expression | undefined {
  for (const property of literal.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text === name
    ) {
      return property.initializer;
    }
  }
  return undefined;
}

function findOutcomeRefusalWithoutRepairLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const kindInit = objectPropertyInitializer(node, "kind");
      const messageInit = objectPropertyInitializer(node, "message");
      if (
        kindInit !== undefined &&
        ts.isStringLiteral(kindInit) &&
        kindInit.text === "refused" &&
        messageInit !== undefined
      ) {
        const messageText = staticTextOf(messageInit);
        if (
          messageText !== null &&
          messageText.trim().length > 0 &&
          !messageText.includes("Repair:")
        ) {
          lines.push(lineNumberOf(sourceFile, messageInit));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

function fsReadImportLines(
  sourceFile: ts.SourceFile,
  statement: ts.ImportDeclaration,
  fsNamespaces: Set<string>,
): readonly number[] {
  const clause = fsValueImportClause(statement);
  if (clause === undefined) return [];
  if (clause.name !== undefined) {
    fsNamespaces.add(clause.name.text);
  }
  const bindings = clause.namedBindings;
  if (bindings === undefined) return [];
  if (ts.isNamespaceImport(bindings)) {
    fsNamespaces.add(bindings.name.text);
    return [];
  }
  return bindings.elements.flatMap((element) => {
    if (element.isTypeOnly) return [];
    const imported = element.propertyName?.text ?? element.name.text;
    return bannedFsReaders.has(imported)
      ? [lineNumberOf(sourceFile, element)]
      : [];
  });
}

function findUnboundedFileReadLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const fsNamespaces = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      lines.push(...fsReadImportLines(sourceFile, statement, fsNamespaces));
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && bannedFsReaders.has(callee.text)) {
        lines.push(lineNumberOf(sourceFile, node));
      } else if (ts.isPropertyAccessExpression(callee)) {
        if (
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === "Bun" &&
          callee.name.text === "file"
        ) {
          lines.push(lineNumberOf(sourceFile, node));
        } else if (
          ts.isIdentifier(callee.expression) &&
          fsNamespaces.has(callee.expression.text) &&
          bannedFsReaders.has(callee.name.text)
        ) {
          lines.push(lineNumberOf(sourceFile, node));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

function numericLiteralValue(node: ts.Expression): number | null {
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  ) {
    return -Number(node.operand.text);
  }
  return null;
}

function isOrderingComparison(node: ts.Expression): boolean {
  return (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.LessThanToken ||
      node.operatorToken.kind === ts.SyntaxKind.GreaterThanToken)
  );
}

function isCodeUnitTernary(node: ts.ConditionalExpression): boolean {
  if (!isOrderingComparison(node.condition)) return false;
  const trueValue = numericLiteralValue(node.whenTrue);
  if (trueValue !== -1 && trueValue !== 1) return false;
  const falseValue = numericLiteralValue(node.whenFalse);
  if (falseValue === -trueValue) return true;
  if (ts.isConditionalExpression(node.whenFalse)) {
    return (
      isOrderingComparison(node.whenFalse.condition) &&
      numericLiteralValue(node.whenFalse.whenTrue) === -trueValue &&
      numericLiteralValue(node.whenFalse.whenFalse) === 0
    );
  }
  return false;
}

function returnNumericValue(statement: ts.Statement): number | null {
  if (ts.isReturnStatement(statement) && statement.expression !== undefined) {
    return numericLiteralValue(statement.expression);
  }
  if (ts.isBlock(statement) && statement.statements.length === 1) {
    const only = statement.statements[0];
    if (only !== undefined) return returnNumericValue(only);
  }
  return null;
}

function isComparisonReturnIf(
  statement: ts.Statement,
): { readonly value: -1 | 1 } | null {
  if (!ts.isIfStatement(statement) || statement.elseStatement !== undefined) {
    return null;
  }
  if (!isOrderingComparison(statement.expression)) return null;
  const returned = returnNumericValue(statement.thenStatement);
  if (returned === -1 || returned === 1) return { value: returned };
  return null;
}

function findCodeUnitCompareLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isConditionalExpression(node) && isCodeUnitTernary(node)) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    if (ts.isBlock(node)) {
      for (let index = 0; index + 1 < node.statements.length; index += 1) {
        const first = node.statements[index];
        const second = node.statements[index + 1];
        if (first === undefined || second === undefined) continue;
        const firstCheck = isComparisonReturnIf(first);
        const secondCheck = isComparisonReturnIf(second);
        if (
          firstCheck !== null &&
          secondCheck !== null &&
          firstCheck.value === -secondCheck.value
        ) {
          lines.push(lineNumberOf(sourceFile, first));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

function isProgramsInspectCall(node: ts.CallExpression): boolean {
  if (!ts.isPropertyAccessExpression(node.expression)) return false;
  if (node.expression.name.text !== "inspect") return false;
  const receiver = node.expression.expression;
  return (
    (ts.isPropertyAccessExpression(receiver) &&
      receiver.name.text === "programs") ||
    (ts.isIdentifier(receiver) && receiver.text === "programs")
  );
}

function enclosingFunctionBody(node: ts.Node): ts.Node {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined) {
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isArrowFunction(current) ||
      ts.isFunctionExpression(current) ||
      ts.isMethodDeclaration(current)
    ) {
      return current.body ?? current;
    }
    current = current.parent;
  }
  return node.getSourceFile();
}

function topLevelFunctionsByName(
  sourceFile: ts.SourceFile,
): ReadonlyMap<string, ts.Node> {
  const functions = new Map<string, ts.Node>();
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      functions.set(statement.name.text, statement.body ?? statement);
    }
  }
  return functions;
}

function inspectResultVariableName(node: ts.CallExpression): string | null {
  let current: ts.Node = node;
  if (ts.isAwaitExpression(current.parent)) {
    current = current.parent;
  }
  if (
    ts.isVariableDeclaration(current.parent) &&
    ts.isIdentifier(current.parent.name)
  ) {
    return current.parent.name.text;
  }
  return null;
}

function scanTruncationSignals(
  root: ts.Node,
  localFunctions: ReadonlyMap<string, ts.Node>,
  resultVar: string | null,
  visited: Set<ts.Node>,
): { hasOutputTruncated: boolean; hasProgramDetails: boolean } {
  let hasOutputTruncated = false;
  let hasProgramDetails = false;
  if (visited.has(root)) {
    return { hasOutputTruncated, hasProgramDetails };
  }
  visited.add(root);
  const matchesTarget = (expr: ts.Expression): boolean =>
    resultVar === null || (ts.isIdentifier(expr) && expr.text === resultVar);
  const visit = (node: ts.Node): void => {
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "outputTruncated" &&
      matchesTarget(node.expression)
    ) {
      hasOutputTruncated = true;
    }
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "programDetails" &&
      node.arguments.some(matchesTarget)
    ) {
      hasProgramDetails = true;
    }
    if (
      resultVar !== null &&
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression)
    ) {
      const targetBody = localFunctions.get(node.expression.text);
      const passesResult = node.arguments.some(
        (arg) => ts.isIdentifier(arg) && arg.text === resultVar,
      );
      if (targetBody !== undefined && passesResult) {
        const nested = scanTruncationSignals(
          targetBody,
          localFunctions,
          null,
          visited,
        );
        hasOutputTruncated = hasOutputTruncated || nested.hasOutputTruncated;
        hasProgramDetails = hasProgramDetails || nested.hasProgramDetails;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return { hasOutputTruncated, hasProgramDetails };
}

function findUncheckedProgramsInspectLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const localFunctions = topLevelFunctionsByName(sourceFile);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isProgramsInspectCall(node)) {
      const body = enclosingFunctionBody(node);
      const resultVar = inspectResultVariableName(node);
      const signals = scanTruncationSignals(
        body,
        localFunctions,
        resultVar,
        new Set(),
      );
      if (!signals.hasOutputTruncated || !signals.hasProgramDetails) {
        lines.push(lineNumberOf(sourceFile, node));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

export type ReadPatternListSet = {
  readonly outcomeRefusalRepairPatternList: readonly string[];
  readonly boundedFileReadsPatternList: readonly string[];
  readonly codeUnitCompareOwnerEntries: readonly string[];
  readonly codeUnitComparePatternList: readonly string[];
  readonly programsInspectTruncationPatternList: readonly string[];
};

export function buildReadPatternRules(
  lists: ReadPatternListSet,
): readonly PatternRule[] {
  return [
    {
      id: "outcome-refusal-repair",
      listName: "outcomeRefusalRepairPatternList",
      scope: "src",
      match: {
        kind: "file",
        findLines: findOutcomeRefusalWithoutRepairLines,
      },
      permanentEntries: [],
      allowedEntries: lists.outcomeRefusalRepairPatternList,
      rule: 'Every inline refusal outcome object ({ kind: "refused", message: ... }) with a string or template literal message in src/ includes Repair:.',
      repair: "add a Repair: sentence to the refusal message literal.",
    },
    {
      id: "bounded-file-reads",
      listName: "boundedFileReadsPatternList",
      scope: "src",
      match: { kind: "file", findLines: findUnboundedFileReadLines },
      permanentEntries: [],
      allowedEntries: lists.boundedFileReadsPatternList,
      rule: "No uncapped readFileSync, readFile or Bun.file calls in src/.",
      repair:
        "use readBoundedUtf8File in src/shared/bounded-file.ts or readRootedTextOptional in src/shared/wiki-read.ts with an explicit byte limit.",
    },
    {
      id: "code-unit-compare",
      listName: "codeUnitComparePatternList",
      permanentListName: "codeUnitCompareOwnerEntries",
      scope: "src",
      match: { kind: "file", findLines: findCodeUnitCompareLines },
      permanentEntries: lists.codeUnitCompareOwnerEntries,
      allowedEntries: lists.codeUnitComparePatternList,
      rule: "Code-unit string comparison lives once, in src/shared/text/rules.ts.",
      repair: "import textOrder from src/shared/text/rules.ts.",
    },
    {
      id: "programs-inspect-truncation",
      listName: "programsInspectTruncationPatternList",
      scope: "src",
      match: {
        kind: "file",
        findLines: findUncheckedProgramsInspectLines,
      },
      permanentEntries: [],
      allowedEntries: lists.programsInspectTruncationPatternList,
      rule: "Every *.programs.inspect(...) caller in src/ checks both .outputTruncated and programDetails(...).",
      repair:
        "check outputTruncated and programDetails(run) on the inspect result before trusting stdout.",
    },
  ];
}

export const readPatternRuleSamples = [
  {
    ruleId: "outcome-refusal-repair",
    sampleFile: "src/sample/outcome-refusal.ts",
    mustMatch: [
      'return { kind: "refused", message: "Missing settings file." };',
      'return { kind: "refused", causeCode: "DOMAIN_PRECONDITION_UNMET", message: `Missing file at ${path}.` };',
    ],
    mustAllow: [
      'return { kind: "refused", message: "Missing settings file. Repair: create the file and retry." };',
      'return { kind: "refused", message: `Missing ${path}. Repair: restore ${path} and retry.` };',
      'return { kind: "refused", message: existingMessage };',
      'return { kind: "ok", message: "Completed cleanly." };',
    ],
  },
  {
    ruleId: "bounded-file-reads",
    sampleFile: "src/sample/reads.ts",
    mustMatch: [
      'import { readFileSync } from "node:fs";\nconst raw = readFileSync(path, "utf8");',
      'import { readFile } from "node:fs/promises";\nconst raw = await readFile(path, "utf8");',
      'import * as fs from "node:fs";\nconst raw = fs.readFileSync(path, "utf8");',
      'import fs from "node:fs";\nconst raw = fs.readFileSync(path, "utf8");',
      "const raw = await Bun.file(path).text();",
    ],
    mustAllow: [
      'import { lstatSync } from "node:fs";\nconst info = lstatSync(path);',
      'import { readBoundedUtf8File } from "./bounded-file.ts";\nconst read = readBoundedUtf8File(root, file, 65_536);',
    ],
  },
  {
    ruleId: "code-unit-compare",
    sampleFile: "src/sample/order.ts",
    mustMatch: [
      "const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);",
      "const desc = (a: string, b: string) => (a > b ? -1 : a < b ? 1 : 0);",
      "const pair = (a: string, b: string) => (a < b ? -1 : 1);",
      "function cmp(a: string, b: string): number {\n  if (a < b) return -1;\n  if (a > b) return 1;\n  return 0;\n}",
    ],
    mustAllow: [
      'import { textOrder } from "../shared/text/rules.ts";\nconst sorted = items.toSorted(textOrder);',
      "const sign = flag ? -1 : 1;",
      "const num = (a: number, b: number) => a - b;",
    ],
  },
  {
    ruleId: "programs-inspect-truncation",
    sampleFile: "src/sample/programs.ts",
    mustMatch: [
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  return res.stdout;\n}",
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  if (res.outputTruncated) return null;\n  return res.stdout;\n}",
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(res)?.timedOut === true;\n  return timedOut ? null : res.stdout;\n}",
      "async function run(tools: Tools) {\n  const first = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(first)?.timedOut === true;\n  if (timedOut || first.outputTruncated) return null;\n  const second = await tools.programs.inspect({ executable: 'y', args: [] });\n  return second.stdout;\n}",
    ],
    mustAllow: [
      "async function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  const timedOut = programDetails(res)?.timedOut === true;\n  if (timedOut || res.outputTruncated) return null;\n  return res.stdout;\n}",
      "function judge(res: Run) {\n  const timedOut = programDetails(res)?.timedOut === true;\n  return !timedOut && !res.outputTruncated ? res.stdout : null;\n}\nasync function run(tools: Tools) {\n  const res = await tools.programs.inspect({ executable: 'x', args: [] });\n  return judge(res);\n}",
    ],
  },
] as const;
