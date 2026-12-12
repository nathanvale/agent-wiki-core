import ts from "typescript";
import { collectMatchingLines } from "./pattern-list-calendar-checks.ts";
import { literalText } from "./pattern-lists.ts";
import type { PatternRule } from "./pattern-lists.ts";

const exitCodeNames = new Set<string>(["code", "exitCode"]);
const exitCodeCalleePart = "exitCode";
const runTextKeys = new Set<string>([
  "stderr",
  "stdout",
  "output",
  "text",
  "message",
]);
const booleanMatchers = new Set<string>(["toBe", "toEqual", "toStrictEqual"]);
const truthMatchers = new Set<string>([
  "toBeTruthy",
  "toBeFalsy",
  "toBeTrue",
  "toBeFalse",
]);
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

function calleeNameOf(node: ts.CallExpression): string | null {
  const callee = innerExpression(node.expression);
  if (ts.isIdentifier(callee)) return callee.text;
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
}

function exitCodeCallOf(node: ts.Expression): ts.CallExpression | null {
  return ts.isCallExpression(node) &&
    calleeNameOf(node)?.includes(exitCodeCalleePart) === true
    ? node
    : null;
}

function exitCodeReceiver(node: ts.Expression): ts.Expression | null {
  const call = exitCodeCallOf(node);
  if (call !== null) return call.arguments[0] ?? null;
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

function pathSegmentsOf(node: ts.Expression): readonly string[] | null {
  const inner = innerExpression(node);
  if (ts.isIdentifier(inner)) return [inner.text];
  if (inner.kind === ts.SyntaxKind.ThisKeyword) return ["this"];
  if (ts.isPropertyAccessExpression(inner)) {
    const base = pathSegmentsOf(inner.expression);
    return base === null ? null : [...base, inner.name.text];
  }
  if (!ts.isElementAccessExpression(inner)) return null;
  const base = pathSegmentsOf(inner.expression);
  if (base === null) return null;
  const key = literalText(inner.argumentExpression);
  return [...base, key ?? `[${inner.argumentExpression.getText()}]`];
}

function pathKeyOf(node: ts.Expression): string | null {
  return pathSegmentsOf(node)?.join(".") ?? null;
}

function runPathsAlong(receiver: ts.Expression): readonly string[] {
  const segments = pathSegmentsOf(receiver);
  if (segments === null) return [];
  if (segments.length === 1) return [segments.join(".")];
  return segments
    .slice(1)
    .map((_, index) => segments.slice(0, index + 2).join("."));
}

function isMemberNameNode(node: ts.Node): boolean {
  return (
    ts.isPropertyAccessExpression(node.parent) && node.parent.name === node
  );
}

function pathNodeKey(node: ts.Node): string | null {
  if (ts.isIdentifier(node)) return isMemberNameNode(node) ? null : node.text;
  if (node.kind === ts.SyntaxKind.ThisKeyword) return "this";
  return ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node)
    ? pathKeyOf(node)
    : null;
}

function readsAnyPath(node: ts.Node, paths: ReadonlySet<string>): boolean {
  const key = pathNodeKey(node);
  if (key !== null && paths.has(key)) return true;
  return ts.forEachChild(node, (child) => readsAnyPath(child, paths)) === true;
}

function boundNames(name: ts.BindingName): readonly ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : boundNames(element.name),
  );
}

type Declaration = ts.VariableDeclaration | ts.ParameterDeclaration;

function declarationsIn(scope: ts.Node): readonly Declaration[] {
  if (ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isCaseClause(scope)) {
    return scope.statements.flatMap((statement) =>
      ts.isVariableStatement(statement)
        ? [...statement.declarationList.declarations]
        : [],
    );
  }
  if (ts.isFunctionLike(scope)) return [...scope.parameters];
  if (
    (ts.isForStatement(scope) ||
      ts.isForOfStatement(scope) ||
      ts.isForInStatement(scope)) &&
    scope.initializer !== undefined &&
    ts.isVariableDeclarationList(scope.initializer)
  ) {
    return [...scope.initializer.declarations];
  }
  return [];
}

type Binding = {
  readonly declaration: Declaration;
  readonly name: ts.Identifier;
};

function bindingOf(use: ts.Identifier): Binding | null {
  let scope: ts.Node = use.parent;
  for (;;) {
    let found: Binding | null = null;
    for (const declaration of declarationsIn(scope)) {
      if (declaration.getEnd() > use.getStart()) break;
      const name = boundNames(declaration.name).find(
        (bound) => bound.text === use.text,
      );
      if (name !== undefined) found = { declaration, name };
    }
    if (found !== null || ts.isSourceFile(scope)) return found;
    scope = scope.parent;
  }
}

function propertyNameOf(element: ts.BindingElement): string | null {
  const property = element.propertyName ?? element.name;
  return ts.isIdentifier(property) ? property.text : literalText(property);
}

function destructuredRunPaths(binding: Binding): readonly string[] | null {
  const element = binding.name.parent;
  if (
    !ts.isBindingElement(element) ||
    !ts.isObjectBindingPattern(element.parent)
  ) {
    return null;
  }
  const property = propertyNameOf(element);
  if (property === null || !exitCodeNames.has(property)) return null;
  const siblings = boundNames(binding.declaration.name)
    .filter((bound) => bound !== binding.name)
    .map((bound) => bound.text);
  const initializer = binding.declaration.initializer;
  return initializer === undefined
    ? siblings
    : [...siblings, ...runPathsAlong(initializer)];
}

type RunText =
  | { readonly kind: "run"; readonly paths: readonly string[] }
  | { readonly kind: "untraced" };

function untracedOrNone(subject: ts.Identifier): RunText | null {
  return exitCodeNames.has(subject.text) ? { kind: "untraced" } : null;
}

function boundRunText(subject: ts.Identifier): RunText | null {
  const binding = bindingOf(subject);
  if (binding === null) return untracedOrNone(subject);
  const destructured = destructuredRunPaths(binding);
  if (destructured !== null) return { kind: "run", paths: destructured };
  const initializer = binding.declaration.initializer;
  const receiver =
    binding.name === binding.declaration.name && initializer !== undefined
      ? exitCodeReceiver(innerExpression(initializer))
      : null;
  return receiver === null
    ? untracedOrNone(subject)
    : { kind: "run", paths: runPathsAlong(receiver) };
}

function objectKeyOf(property: ts.ObjectLiteralElementLike): string | null {
  if (ts.isShorthandPropertyAssignment(property)) return property.name.text;
  if (!ts.isPropertyAssignment(property)) return null;
  return ts.isIdentifier(property.name)
    ? property.name.text
    : literalText(property.name);
}

function objectRunText(subject: ts.ObjectLiteralExpression): RunText | null {
  const keys = subject.properties.map(objectKeyOf);
  const holdsExitCode = keys.some(
    (key) => key !== null && exitCodeNames.has(key),
  );
  const holdsRunText = keys.some((key) => key !== null && runTextKeys.has(key));
  return holdsExitCode && !holdsRunText ? { kind: "untraced" } : null;
}

function runTextOf(subject: ts.Expression): RunText | null {
  if (ts.isIdentifier(subject)) return boundRunText(subject);
  if (ts.isObjectLiteralExpression(subject)) return objectRunText(subject);
  if (exitCodeCallOf(subject)?.arguments.length === 0) {
    return { kind: "untraced" };
  }
  const receiver = exitCodeReceiver(subject);
  return receiver === null
    ? null
    : { kind: "run", paths: runPathsAlong(receiver) };
}

function readsAnyName(node: ts.Node): boolean {
  const named =
    (ts.isIdentifier(node) &&
      !isMemberNameNode(node) &&
      node.text !== "undefined") ||
    node.kind === ts.SyntaxKind.ThisKeyword;
  return named || ts.forEachChild(node, readsAnyName) === true;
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
  const runText = runTextOf(innerExpression(subject));
  if (runText === null) return false;
  if (message === undefined) return true;
  const text = constMessageText(message);
  return runText.kind === "untraced"
    ? !readsAnyName(text)
    : !readsAnyPath(text, new Set(runText.paths));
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
  if (!ts.isPropertyAccessExpression(matcher)) return false;
  const comparesToBoolean =
    booleanMatchers.has(matcher.name.text) &&
    node.arguments.length === 1 &&
    isBooleanLiteral(node.arguments[0]);
  const assertsTruth =
    truthMatchers.has(matcher.name.text) && node.arguments.length === 0;
  if (!comparesToBoolean && !assertsTruth) return false;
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
      rule: `Every expect(<run>.exitCode), expect(<run>.code) or expect(<call whose callee name holds exitCode>(<run>, ...)) in tests/, every expect on an object holding an exitCode or code key with no stderr, stdout, output, text or message key beside it, and every expect on a name bound to a run's exitCode or code (by destructuring, a rename or a const), passes the run's own error text as its message, so a failing exit code prints why the run failed, not only "expected 0, received 1"; the message must read the same run the exit code came from (the same receiver path, or a name destructured beside the exit code), and a message that does not (a constant string, undefined, only a case label or another run under the same root) carries no error text. ${supersededBy}`,
      repair:
        "pass the run's stderr, or the nearest error text the run holds, as the second argument: expect(run.exitCode, run.stderr).toBe(0); for a process run whose refusal can go to stdout (a --json run), pass both streams: expect(run.exitCode, `${run.stderr}${run.stdout}`).toBe(0); for an in-process run, pass run.envelope.message; for a destructured exit code, destructure the text beside it: const { exitCode, envelope } = run; expect(exitCode, envelope.message).toBe(0); if the helper keeps no text, make it capture the stderr.",
    },
    {
      id: "collapsed-booleans",
      listName: "collapsedBooleansPatternList",
      scope: "tests-tree",
      match: { kind: "file", findLines: findCollapsedBooleanLines },
      permanentEntries: [],
      allowedEntries: lists.collapsedBooleansPatternList,
      rule: `No expect(<logical or comparison expression>) in tests/ is matched with toBe, toEqual or toStrictEqual against true or false, or with toBeTruthy, toBeFalsy, toBeTrue or toBeFalse: a failure prints "expected true, received false" and neither side. ${supersededBy}`,
      repair:
        "assert each side of an && on its own, assert the whole value of an || or ?? with a matcher that keeps the claim, and turn a comparison into toBe, toEqual, toBeGreaterThan or the matching matcher on the value itself.",
    },
  ];
}
