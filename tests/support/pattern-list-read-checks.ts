import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import type { PatternRule } from "./pattern-lists.ts";
import {
  fsValueImportClause,
  sortedUnique,
} from "./pattern-list-source-checks.ts";
import { findUncheckedProgramsInspectLines } from "./pattern-list-programs-inspect.ts";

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
        if (messageText !== null && !messageText.includes("Repair:")) {
          lines.push(lineNumberOf(sourceFile, messageInit));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}

type FsImportBindings = {
  readonly namespaces: Set<string>;
  readonly readers: Set<string>;
};

function fsReadImportLines(
  sourceFile: ts.SourceFile,
  statement: ts.ImportDeclaration,
  bindingsState: FsImportBindings,
): readonly number[] {
  const clause = fsValueImportClause(statement);
  if (clause === undefined) return [];
  if (clause.name !== undefined) {
    bindingsState.namespaces.add(clause.name.text);
  }
  const bindings = clause.namedBindings;
  if (bindings === undefined) return [];
  if (ts.isNamespaceImport(bindings)) {
    bindingsState.namespaces.add(bindings.name.text);
    return [];
  }
  const lines: number[] = [];
  for (const element of bindings.elements) {
    if (element.isTypeOnly) continue;
    const imported = element.propertyName?.text ?? element.name.text;
    const local = element.name.text;
    if (imported === "promises") {
      bindingsState.namespaces.add(local);
    } else if (bannedFsReaders.has(imported)) {
      bindingsState.readers.add(local);
      lines.push(lineNumberOf(sourceFile, element));
    }
  }
  return lines;
}

function isFsNamespaceReadCall(
  callee: ts.PropertyAccessExpression,
  fsNamespaces: ReadonlySet<string>,
): boolean {
  if (!bannedFsReaders.has(callee.name.text)) return false;
  if (
    ts.isIdentifier(callee.expression) &&
    fsNamespaces.has(callee.expression.text)
  ) {
    return true;
  }
  return (
    ts.isPropertyAccessExpression(callee.expression) &&
    callee.expression.name.text === "promises" &&
    ts.isIdentifier(callee.expression.expression) &&
    fsNamespaces.has(callee.expression.expression.text)
  );
}

function findUnboundedFileReadLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const bindingsState: FsImportBindings = {
    namespaces: new Set<string>(),
    readers: new Set<string>(),
  };
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      lines.push(...fsReadImportLines(sourceFile, statement, bindingsState));
    }
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && bindingsState.readers.has(callee.text)) {
        lines.push(lineNumberOf(sourceFile, node));
      } else if (ts.isPropertyAccessExpression(callee)) {
        if (
          (ts.isIdentifier(callee.expression) &&
            callee.expression.text === "Bun" &&
            callee.name.text === "file") ||
          isFsNamespaceReadCall(callee, bindingsState.namespaces)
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

const numericPropertyNames = new Set<string>([
  "length",
  "size",
  "index",
  "line",
  "count",
]);

function isNumberTypeNode(type: ts.TypeNode | undefined): boolean {
  let current = type;
  while (current !== undefined && ts.isParenthesizedTypeNode(current)) {
    current = current.type;
  }
  return current !== undefined && current.kind === ts.SyntaxKind.NumberKeyword;
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (ts.isParenthesizedExpression(current)) {
    current = current.expression;
  }
  return current;
}

function isNumericOperand(
  node: ts.Expression,
  numericNames: ReadonlySet<string>,
): boolean {
  const target = unwrapExpression(node);
  if (numericLiteralValue(target) !== null) return true;
  if (ts.isIdentifier(target)) return numericNames.has(target.text);
  return (
    ts.isPropertyAccessExpression(target) &&
    numericPropertyNames.has(target.name.text)
  );
}

function isNonNumericOrderingComparison(
  node: ts.Expression,
  numericNames: ReadonlySet<string>,
): boolean {
  const target = unwrapExpression(node);
  if (
    !ts.isBinaryExpression(target) ||
    (target.operatorToken.kind !== ts.SyntaxKind.LessThanToken &&
      target.operatorToken.kind !== ts.SyntaxKind.GreaterThanToken)
  ) {
    return false;
  }
  return !(
    isNumericOperand(target.left, numericNames) &&
    isNumericOperand(target.right, numericNames)
  );
}

function isCodeUnitTernary(
  node: ts.ConditionalExpression,
  numericNames: ReadonlySet<string>,
): boolean {
  if (!isNonNumericOrderingComparison(node.condition, numericNames)) {
    return false;
  }
  const trueValue = numericLiteralValue(node.whenTrue);
  if (trueValue !== -1 && trueValue !== 1) return false;
  const falseValue = numericLiteralValue(node.whenFalse);
  if (falseValue === -trueValue) return true;
  if (ts.isConditionalExpression(node.whenFalse)) {
    return (
      isNonNumericOrderingComparison(node.whenFalse.condition, numericNames) &&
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
  numericNames: ReadonlySet<string>,
): { readonly value: -1 | 1 } | null {
  if (!ts.isIfStatement(statement) || statement.elseStatement !== undefined) {
    return null;
  }
  if (!isNonNumericOrderingComparison(statement.expression, numericNames)) {
    return null;
  }
  const returned = returnNumericValue(statement.thenStatement);
  if (returned === -1 || returned === 1) return { value: returned };
  return null;
}

function numericNamesForScope(
  node: ts.Node,
  outer: ReadonlySet<string>,
): ReadonlySet<string> {
  if (!ts.isFunctionLike(node)) return outer;
  const next = new Set(outer);
  for (const parameter of node.parameters) {
    if (!ts.isIdentifier(parameter.name)) continue;
    if (isNumberTypeNode(parameter.type)) {
      next.add(parameter.name.text);
    } else {
      next.delete(parameter.name.text);
    }
  }
  return next;
}

function findCodeUnitCompareLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines: number[] = [];
  const visit = (node: ts.Node, numericNames: ReadonlySet<string>): void => {
    const scopeNames = numericNamesForScope(node, numericNames);
    if (
      ts.isConditionalExpression(node) &&
      isCodeUnitTernary(node, scopeNames)
    ) {
      lines.push(lineNumberOf(sourceFile, node));
    }
    if (ts.isBlock(node)) {
      for (let index = 0; index + 1 < node.statements.length; index += 1) {
        const first = node.statements[index];
        const second = node.statements[index + 1];
        if (first === undefined || second === undefined) continue;
        const firstCheck = isComparisonReturnIf(first, scopeNames);
        const secondCheck = isComparisonReturnIf(second, scopeNames);
        if (
          firstCheck !== null &&
          secondCheck !== null &&
          firstCheck.value === -secondCheck.value
        ) {
          lines.push(lineNumberOf(sourceFile, first));
        }
      }
    }
    ts.forEachChild(node, (child) => {
      visit(child, scopeNames);
    });
  };
  visit(sourceFile, new Set<string>());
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
