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
