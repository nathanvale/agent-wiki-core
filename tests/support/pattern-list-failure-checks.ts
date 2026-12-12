import ts from "typescript";
import { collectMatchingLines } from "./pattern-list-calendar-checks.ts";
import { literalText } from "./pattern-lists.ts";
import type { PatternRule } from "./pattern-lists.ts";

const exitCodeNames = new Set<string>(["code", "exitCode"]);
const booleanMatchers = new Set<string>(["toBe", "toEqual", "toStrictEqual"]);
const collapsingOperators = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
]);

function innerExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function expectArguments(node: ts.Node): readonly ts.Expression[] | null {
  return ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "expect"
    ? node.arguments
    : null;
}

function exitCodeReceiver(node: ts.Expression): ts.Expression | null {
  if (ts.isPropertyAccessExpression(node)) {
    return exitCodeNames.has(node.name.text) ? node.expression : null;
  }
  const key = ts.isElementAccessExpression(node)
    ? literalText(node.argumentExpression)
    : null;
  return ts.isElementAccessExpression(node) &&
    key !== null &&
    exitCodeNames.has(key)
    ? node.expression
    : null;
}

function runNameOf(node: ts.Expression): string | null {
  let current = innerExpression(node);
  while (
    ts.isPropertyAccessExpression(current) ||
    ts.isElementAccessExpression(current) ||
    ts.isCallExpression(current)
  ) {
    current = innerExpression(current.expression);
  }
  if (ts.isIdentifier(current)) return current.text;
  return current.kind === ts.SyntaxKind.ThisKeyword ? "this" : null;
}

function isMemberNameNode(node: ts.Node): boolean {
  return (
    ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
  );
}

function readsName(node: ts.Node, name: string): boolean {
  const named =
    (ts.isIdentifier(node) && node.text === name && !isMemberNameNode(node)) ||
    (node.kind === ts.SyntaxKind.ThisKeyword && name === "this");
  return (
    named || ts.forEachChild(node, (child) => readsName(child, name)) === true
  );
}

function constInitializerIn(
  statements: readonly ts.Statement[],
  name: string,
  before: number,
): ts.Expression | null {
  for (const statement of statements) {
    if (statement.getEnd() > before) break;
    if (
      !ts.isVariableStatement(statement) ||
      (statement.declarationList.flags & ts.NodeFlags.Const) === 0
    ) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
        return declaration.initializer ?? null;
      }
    }
  }
  return null;
}

function constMessageText(message: ts.Expression): ts.Expression {
  const inner = innerExpression(message);
  if (!ts.isIdentifier(inner)) return message;
  let scope: ts.Node = inner.parent;
  while (!ts.isSourceFile(scope)) {
    if (ts.isBlock(scope)) {
      const found = constInitializerIn(scope.statements, inner.text, inner.pos);
      if (found !== null) return found;
    }
    scope = scope.parent;
  }
  return constInitializerIn(scope.statements, inner.text, inner.pos) ?? message;
}

function isExitCodeExpectWithoutRunText(node: ts.Node): boolean {
  const [subject, message] = expectArguments(node) ?? [];
  if (subject === undefined) return false;
  const receiver = exitCodeReceiver(innerExpression(subject));
  if (receiver === null) return false;
  if (message === undefined) return true;
  const run = runNameOf(receiver);
  return run === null || !readsName(constMessageText(message), run);
}

function isBooleanLiteral(node: ts.Expression | undefined): boolean {
  return (
    node !== undefined &&
    (node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword)
  );
}

function isCollapsedBooleanExpect(node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) return false;
  const matcher = node.expression;
  if (
    !ts.isPropertyAccessExpression(matcher) ||
    !booleanMatchers.has(matcher.name.text) ||
    node.arguments.length !== 1 ||
    !isBooleanLiteral(node.arguments[0])
  ) {
    return false;
  }
  let receiver = matcher.expression;
  if (ts.isPropertyAccessExpression(receiver) && receiver.name.text === "not") {
    receiver = receiver.expression;
  }
  const subject = expectArguments(receiver)?.[0];
  if (subject === undefined) return false;
  const inner = innerExpression(subject);
  return (
    ts.isBinaryExpression(inner) &&
    collapsingOperators.has(inner.operatorToken.kind)
  );
}

function findExitCodeExpectLines(
  file: string,
  text: string,
): readonly number[] {
  return collectMatchingLines(file, text, isExitCodeExpectWithoutRunText);
}

function findCollapsedBooleanLines(
  file: string,
  text: string,
): readonly number[] {
  return collectMatchingLines(file, text, isCollapsedBooleanExpect);
}

export type FailurePatternListSet = {
  readonly exitCodeMessagesPatternList: readonly string[];
  readonly collapsedBooleansPatternList: readonly string[];
};

const supersededBy =
  "The template's lint rules from agent-repo-template #426 supersede this rule once the template upgrade brings them.";

export function buildFailurePatternRules(
  lists: FailurePatternListSet,
): readonly PatternRule[] {
  return [
    {
      id: "exit-code-messages",
      listName: "exitCodeMessagesPatternList",
      scope: "tests-tree",
      match: { kind: "file", findLines: findExitCodeExpectLines },
      permanentEntries: [],
      allowedEntries: lists.exitCodeMessagesPatternList,
      rule: `Every expect(<run>.exitCode) or expect(<run>.code) in tests/ passes the run's own error text as its message, so a failing exit code prints why the run failed, not only "expected 0, received 1"; a message that does not read the run (a constant string, undefined or only a case label) carries no error text. ${supersededBy}`,
      repair:
        "pass the run's stderr, or the nearest error text the run holds (for an in-process run, run.envelope.message), as the second argument: expect(run.exitCode, run.stderr).toBe(0); if the helper keeps no text, make it capture the stderr.",
    },
    {
      id: "collapsed-booleans",
      listName: "collapsedBooleansPatternList",
      scope: "tests-tree",
      match: { kind: "file", findLines: findCollapsedBooleanLines },
      permanentEntries: [],
      allowedEntries: lists.collapsedBooleansPatternList,
      rule: `No expect(<logical or comparison expression>) in tests/ is matched with toBe, toEqual or toStrictEqual against true or false: a failure prints "expected true, received false" and neither side. ${supersededBy}`,
      repair:
        "assert each side of an && on its own, assert the whole value of an || or ?? with a matcher that keeps the claim, and turn a comparison into toBe, toEqual, toBeGreaterThan or the matching matcher on the value itself.",
    },
  ];
}
