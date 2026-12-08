import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";

type ConsumptionMode = "decision" | "value";

type SignalScanResult = {
  readonly hasOutputTruncated: boolean;
  readonly hasProgramDetails: boolean;
};

type HelperScanContext = {
  readonly localFunctions: ReadonlyMap<string, ts.FunctionDeclaration>;
  readonly resultVar: string;
  readonly visited: Set<string>;
};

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
): ReadonlyMap<string, ts.FunctionDeclaration> {
  const functions = new Map<string, ts.FunctionDeclaration>();
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      functions.set(statement.name.text, statement);
    }
  }
  return functions;
}

function inspectResultVariableName(node: ts.CallExpression): string | null {
  let current: ts.Node = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isAwaitExpression(current.parent)
  ) {
    current = current.parent;
  }
  return assignedIdentifierName(current.parent, current);
}

function assignedIdentifierName(
  parent: ts.Node,
  valueNode: ts.Node,
): string | null {
  if (
    ts.isVariableDeclaration(parent) &&
    parent.initializer === valueNode &&
    ts.isIdentifier(parent.name)
  ) {
    return parent.name.text;
  }
  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === valueNode &&
    ts.isIdentifier(parent.left)
  ) {
    return parent.left.text;
  }
  return null;
}

function isIdentifierReference(node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
    return false;
  }
  if (ts.isPropertyAssignment(parent) && parent.name === node) {
    return false;
  }
  if (ts.isVariableDeclaration(parent) && parent.name === node) {
    return false;
  }
  if (ts.isParameter(parent) && parent.name === node) {
    return false;
  }
  if (ts.isFunctionDeclaration(parent) && parent.name === node) {
    return false;
  }
  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.left === node
  ) {
    return false;
  }
  if (
    ts.isBindingElement(parent) &&
    (parent.propertyName === node || parent.name === node)
  ) {
    return false;
  }
  return !ts.isTypeReferenceNode(parent);
}

function isDiscardedInParent(parent: ts.Node, current: ts.Node): boolean {
  return (
    ts.isExpressionStatement(parent) ||
    ts.isVoidExpression(parent) ||
    (ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.CommaToken &&
      parent.left === current)
  );
}

function isTransparentWrapper(parent: ts.Node, current: ts.Node): boolean {
  return (
    ts.isParenthesizedExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isSatisfiesExpression(parent) ||
    ts.isNonNullExpression(parent) ||
    ts.isTypeAssertionExpression(parent) ||
    (ts.isPropertyAccessExpression(parent) && parent.expression === current) ||
    (ts.isElementAccessExpression(parent) && parent.expression === current) ||
    ts.isPrefixUnaryExpression(parent)
  );
}

function isBooleanCombination(parent: ts.Node): boolean {
  if (!ts.isBinaryExpression(parent)) return false;
  const kind = parent.operatorToken.kind;
  return (
    kind === ts.SyntaxKind.AmpersandAmpersandToken ||
    kind === ts.SyntaxKind.BarBarToken ||
    kind === ts.SyntaxKind.QuestionQuestionToken ||
    kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
    kind === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
    kind === ts.SyntaxKind.EqualsEqualsToken ||
    kind === ts.SyntaxKind.ExclamationEqualsToken
  );
}

function isControlFlowCondition(parent: ts.Node, current: ts.Node): boolean {
  return (
    (ts.isIfStatement(parent) && parent.expression === current) ||
    (ts.isConditionalExpression(parent) && parent.condition === current) ||
    (ts.isWhileStatement(parent) && parent.expression === current) ||
    (ts.isDoStatement(parent) && parent.expression === current) ||
    (ts.isForStatement(parent) && parent.condition === current) ||
    (ts.isSwitchStatement(parent) && parent.expression === current)
  );
}

function isDirectValueConsumer(parent: ts.Node, current: ts.Node): boolean {
  return (
    isControlFlowCondition(parent, current) ||
    (ts.isReturnStatement(parent) && parent.expression === current) ||
    (ts.isThrowStatement(parent) && parent.expression === current) ||
    (ts.isArrowFunction(parent) && parent.body === current) ||
    (ts.isCallExpression(parent) &&
      parent.arguments.some((arg) => arg === current)) ||
    (ts.isNewExpression(parent) &&
      parent.arguments !== undefined &&
      parent.arguments.some((arg) => arg === current)) ||
    (ts.isPropertyAssignment(parent) && parent.initializer === current) ||
    ts.isShorthandPropertyAssignment(parent) ||
    ts.isArrayLiteralExpression(parent) ||
    ts.isTemplateSpan(parent) ||
    ts.isSpreadElement(parent) ||
    ts.isConditionalExpression(parent)
  );
}

function isDirectDecisionConsumer(parent: ts.Node, current: ts.Node): boolean {
  return (
    isControlFlowCondition(parent, current) ||
    (ts.isReturnStatement(parent) && parent.expression === current) ||
    (ts.isArrowFunction(parent) && parent.body === current) ||
    (ts.isCallExpression(parent) &&
      parent.arguments.some((arg) => arg === current))
  );
}

function isPassthroughParent(
  parent: ts.Node,
  current: ts.Node,
  mode: ConsumptionMode,
): boolean {
  if (isTransparentWrapper(parent, current)) return true;
  if (mode === "decision") return isBooleanCombination(parent);
  return (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind !== ts.SyntaxKind.CommaToken &&
    parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken
  );
}

function isIdentifierConsumed(
  root: ts.Node,
  name: string,
  mode: ConsumptionMode,
  visitedVars: Set<string>,
): boolean {
  const key = `${mode}:${name}`;
  if (visitedVars.has(key)) return false;
  visitedVars.add(key);
  let consumed = false;
  const visit = (node: ts.Node): void => {
    if (consumed) return;
    if (
      ts.isIdentifier(node) &&
      node.text === name &&
      isIdentifierReference(node)
    ) {
      consumed = isExpressionConsumed(node, root, mode, visitedVars);
    }
    if (!consumed) {
      ts.forEachChild(node, visit);
    }
  };
  visit(root);
  return consumed;
}

function isExpressionConsumed(
  node: ts.Node,
  root: ts.Node,
  mode: ConsumptionMode,
  visitedVars: Set<string>,
): boolean {
  let current: ts.Node = node;
  while (current !== root) {
    const { parent } = current;
    if (isDiscardedInParent(parent, current)) return false;
    const consumedDirectly =
      mode === "decision"
        ? isDirectDecisionConsumer(parent, current)
        : isDirectValueConsumer(parent, current);
    if (consumedDirectly) return true;
    const targetName = assignedIdentifierName(parent, current);
    if (targetName !== null) {
      if (
        ts.isBinaryExpression(parent) &&
        isExpressionConsumed(parent, root, mode, visitedVars)
      ) {
        return true;
      }
      return isIdentifierConsumed(root, targetName, mode, visitedVars);
    }
    if (!isPassthroughParent(parent, current, mode)) return false;
    current = parent;
  }
  return false;
}

function isConsumedOutputTruncated(
  node: ts.Node,
  root: ts.Node,
  resultVar: string,
): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "outputTruncated" &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === resultVar &&
    isExpressionConsumed(node, root, "decision", new Set())
  );
}

function isConsumedProgramDetails(
  node: ts.Node,
  root: ts.Node,
  resultVar: string,
): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "programDetails" &&
    node.arguments.some(
      (arg) => ts.isIdentifier(arg) && arg.text === resultVar,
    ) &&
    isExpressionConsumed(node, root, "value", new Set())
  );
}

function scanHelperCallSignals(
  node: ts.Node,
  context: HelperScanContext,
): SignalScanResult {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) {
    return { hasOutputTruncated: false, hasProgramDetails: false };
  }
  const targetFn = context.localFunctions.get(node.expression.text);
  if (targetFn?.body === undefined) {
    return { hasOutputTruncated: false, hasProgramDetails: false };
  }
  let hasOutputTruncated = false;
  let hasProgramDetails = false;
  for (let index = 0; index < node.arguments.length; index += 1) {
    const arg = node.arguments[index];
    const param = targetFn.parameters[index];
    if (
      arg !== undefined &&
      ts.isIdentifier(arg) &&
      arg.text === context.resultVar &&
      param !== undefined &&
      ts.isIdentifier(param.name)
    ) {
      const nested = scanTruncationSignals(targetFn.body, {
        localFunctions: context.localFunctions,
        resultVar: param.name.text,
        visited: context.visited,
      });
      hasOutputTruncated = hasOutputTruncated || nested.hasOutputTruncated;
      hasProgramDetails = hasProgramDetails || nested.hasProgramDetails;
    }
  }
  return { hasOutputTruncated, hasProgramDetails };
}

function scanTruncationSignals(
  root: ts.Node,
  context: HelperScanContext,
): SignalScanResult {
  const visitKey = `${String(root.pos)}:${context.resultVar}`;
  if (context.visited.has(visitKey)) {
    return { hasOutputTruncated: false, hasProgramDetails: false };
  }
  context.visited.add(visitKey);
  let hasOutputTruncated = false;
  let hasProgramDetails = false;
  const visit = (node: ts.Node): void => {
    if (isConsumedOutputTruncated(node, root, context.resultVar)) {
      hasOutputTruncated = true;
    }
    if (isConsumedProgramDetails(node, root, context.resultVar)) {
      hasProgramDetails = true;
    }
    const nested = scanHelperCallSignals(node, context);
    hasOutputTruncated = hasOutputTruncated || nested.hasOutputTruncated;
    hasProgramDetails = hasProgramDetails || nested.hasProgramDetails;
    ts.forEachChild(node, visit);
  };
  visit(root);
  return { hasOutputTruncated, hasProgramDetails };
}

export function findUncheckedProgramsInspectLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const localFunctions = topLevelFunctionsByName(sourceFile);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isProgramsInspectCall(node)) {
      const resultVar = inspectResultVariableName(node);
      if (resultVar === null) {
        lines.push(lineNumberOf(sourceFile, node));
      } else {
        const signals = scanTruncationSignals(enclosingFunctionBody(node), {
          localFunctions,
          resultVar,
          visited: new Set(),
        });
        if (!signals.hasOutputTruncated || !signals.hasProgramDetails) {
          lines.push(lineNumberOf(sourceFile, node));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}
