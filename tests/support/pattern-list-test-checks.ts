import ts from "typescript";
import {
  lineNumberOf,
  literalText,
  parseTsSource,
  skipWrappers,
} from "./pattern-lists.ts";
import type { PatternRule } from "./pattern-lists.ts";
import {
  type PropertyReadRule,
  propertyReadHits,
} from "./pattern-list-property-reads.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";

const skipReasonPattern = /\[skip: (\S[^\]]*)\]$/;
const reasonPlaceholderPattern = /%[#%dfijopsO]|\$[\w.]+/g;
const reasonWordPattern = /[\p{L}\p{N}]/u;

const testModule = "bun:test";
const testFunctions = new Set<string>(["describe", "it", "test"]);
const skippedTestFunctions = new Set<string>(["xdescribe", "xit", "xtest"]);

const processExitReach: PropertyReadRule = {
  objects: new Set(["process"]),
  members: new Set(["exit", "reallyExit"]),
  memberModules: new Set(["node:process", "process"]),
  objectModules: new Set(),
  refuseBuiltLoads: false,
};

const bunSleepReach: PropertyReadRule = {
  objects: new Set(["Bun"]),
  members: new Set(["sleep", "sleepSync"]),
  memberModules: new Set(["bun"]),
  objectModules: new Set(),
  refuseBuiltLoads: false,
};

const mockModuleReaches: readonly PropertyReadRule[] = [
  {
    objects: new Set(["mock"]),
    members: new Set(["module"]),
    memberModules: new Set(),
    objectModules: new Set([testModule]),
    refuseBuiltLoads: false,
  },
  {
    objects: new Set(["vi"]),
    members: new Set(["mock"]),
    memberModules: new Set(),
    objectModules: new Set([testModule]),
    refuseBuiltLoads: false,
  },
];

const promiseRaceReach: PropertyReadRule = {
  objects: new Set(["Promise"]),
  members: new Set(["race"]),
  memberModules: new Set(),
  objectModules: new Set(),
  refuseBuiltLoads: false,
};

const testModifierProperties = [
  "concurrent",
  "failing",
  "only",
  "serial",
  "skip",
  "todo",
] as const;
const testModifierCalls = [
  "concurrentIf",
  "each",
  "failingIf",
  "if",
  "serialIf",
  "skipIf",
  "todoIf",
] as const;

function testReach(members: ReadonlySet<string>): PropertyReadRule {
  const passing = (name: string): boolean => !members.has(name);
  return {
    objects: testFunctions,
    members,
    memberModules: new Set(),
    objectModules: new Set([testModule]),
    refuseBuiltLoads: false,
    chain: {
      properties: new Set(testModifierProperties.filter(passing)),
      calls: new Set(testModifierCalls.filter(passing)),
    },
  };
}

const committedOnlyReach = testReach(new Set(["only"]));

const skipReach = testReach(
  new Set(["if", "skip", "skipIf", "todo", "todoIf"]),
);

const builtLoadReach: PropertyReadRule = {
  objects: new Set(),
  members: new Set(),
  memberModules: new Set(),
  objectModules: new Set(),
  refuseBuiltLoads: true,
};

function reachLines(
  file: string,
  text: string,
  reaches: readonly PropertyReadRule[],
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  return sortedUnique(
    reaches.flatMap((reach) =>
      propertyReadHits(sourceFile, reach).map((use) => use.line),
    ),
  );
}

function findProcessExitLines(file: string, text: string): readonly number[] {
  return reachLines(file, text, [processExitReach]);
}

function findBunSleepLines(file: string, text: string): readonly number[] {
  return reachLines(file, text, [bunSleepReach]);
}

function findMockModuleLines(file: string, text: string): readonly number[] {
  return reachLines(file, text, mockModuleReaches);
}

function findPromiseRaceLines(file: string, text: string): readonly number[] {
  return reachLines(file, text, [promiseRaceReach]);
}

function findCommittedOnlyLines(file: string, text: string): readonly number[] {
  return reachLines(file, text, [committedOnlyReach]);
}

function findBuiltLoadLines(file: string, text: string): readonly number[] {
  return reachLines(file, text, [builtLoadReach]);
}

const asyncExpectModifiers = new Set<string>(["rejects", "resolves"]);

function isAsyncExpectAssertion(node: ts.CallExpression): boolean {
  if (!ts.isPropertyAccessExpression(node.expression)) return false;
  let receiver: ts.Expression = node.expression.expression;
  let settlesLater = false;
  while (ts.isPropertyAccessExpression(receiver)) {
    if (asyncExpectModifiers.has(receiver.name.text)) settlesLater = true;
    receiver = receiver.expression;
  }
  return (
    settlesLater &&
    ts.isCallExpression(receiver) &&
    ts.isIdentifier(receiver.expression) &&
    receiver.expression.text === "expect"
  );
}

const settlingCombinator = "all";
const testCallbackHosts = new Set<string>([
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
  "describe",
  "it",
  "test",
]);

function calleeRoot(call: ts.CallExpression): string | null {
  let callee: ts.Expression = call.expression;
  while (ts.isPropertyAccessExpression(callee) || ts.isCallExpression(callee)) {
    callee = callee.expression;
  }
  return ts.isIdentifier(callee) ? callee.text : null;
}

function testHostsOf(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const hosts = new Set<string>(testCallbackHosts);
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      literalText(statement.moduleSpecifier) !== testModule
    ) {
      continue;
    }
    const named = statement.importClause?.namedBindings;
    if (named === undefined || !ts.isNamedImports(named)) continue;
    for (const element of named.elements) {
      const imported = element.propertyName?.text ?? element.name.text;
      if (testCallbackHosts.has(imported)) hosts.add(element.name.text);
    }
  }
  return hosts;
}

function isPromiseCombinator(call: ts.CallExpression): boolean {
  const callee = call.expression;
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "Promise" &&
    callee.name.text === settlingCombinator
  );
}

function combinatorHolding(
  outer: ts.Expression,
  parent: ts.Node,
): ts.CallExpression | null {
  const inArray = ts.isArrayLiteralExpression(parent);
  const argument = inArray ? skipWrappers(parent) : outer;
  const call = argument.parent;
  return ts.isCallExpression(call) &&
    isPromiseCombinator(call) &&
    call.arguments.some((item) => item === argument)
    ? call
    : null;
}

function enclosingFunction(node: ts.Node): ts.SignatureDeclaration | null {
  let current = node.parent;
  while (!ts.isSourceFile(current)) {
    if (ts.isFunctionLike(current)) return current;
    current = current.parent;
  }
  return null;
}

function isResultUsed(
  fn: ts.SignatureDeclaration | null,
  hosts: ReadonlySet<string>,
): boolean {
  if (fn === null) return true;
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return true;
  const outer = skipWrappers(fn);
  const call = outer.parent;
  if (!ts.isCallExpression(call)) return true;
  if (call.expression === outer) return isSettledByCaller(call, hosts);
  const root = calleeRoot(call);
  if (root !== null && hosts.has(root)) return true;
  const carried = skipWrappers(call);
  const combinator = carried.parent;
  return (
    ts.isCallExpression(combinator) &&
    isPromiseCombinator(combinator) &&
    combinator.arguments.some((item) => item === carried) &&
    isSettledByCaller(combinator, hosts)
  );
}

function isSettledByCaller(
  node: ts.Expression,
  hosts: ReadonlySet<string>,
): boolean {
  const outer = skipWrappers(node);
  const parent = outer.parent;
  if (ts.isAwaitExpression(parent)) return true;
  if (ts.isReturnStatement(parent)) {
    return isResultUsed(enclosingFunction(parent), hosts);
  }
  if (ts.isArrowFunction(parent) && parent.body === outer) {
    return isResultUsed(parent, hosts);
  }
  const holder = combinatorHolding(outer, parent);
  return holder !== null && isSettledByCaller(holder, hosts);
}

function linesWhere(
  sourceFile: ts.SourceFile,
  matches: (node: ts.Node) => boolean,
): number[] {
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (matches(node)) lines.push(lineNumberOf(sourceFile, node));
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return lines;
}

function findUnawaitedAsyncExpectLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const hosts = testHostsOf(sourceFile);
  return sortedUnique(
    linesWhere(
      sourceFile,
      (node) =>
        ts.isCallExpression(node) &&
        isAsyncExpectAssertion(node) &&
        !isSettledByCaller(node, hosts),
    ),
  );
}

function registrationCall(access: ts.Expression): ts.CallExpression | null {
  let node = access;
  let call: ts.CallExpression | null = null;
  for (;;) {
    const outer = skipWrappers(node);
    const parent = outer.parent;
    if (
      (ts.isPropertyAccessExpression(parent) ||
        ts.isElementAccessExpression(parent)) &&
      parent.expression === outer
    ) {
      node = parent;
      continue;
    }
    if (ts.isCallExpression(parent) && parent.expression === outer) {
      call = parent;
      node = parent;
      continue;
    }
    if (ts.isTaggedTemplateExpression(parent) && parent.tag === outer) {
      node = parent;
      continue;
    }
    return call;
  }
}

function titleTail(title: ts.Expression | undefined): string | null {
  if (title === undefined) return null;
  if (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title)) {
    return title.text;
  }
  if (ts.isTemplateExpression(title)) {
    return title.templateSpans.at(-1)?.literal.text ?? title.head.text;
  }
  return null;
}

function statesSkipReason(access: ts.Expression): boolean {
  const call = registrationCall(access);
  const reason = skipReasonPattern.exec(titleTail(call?.arguments[0]) ?? "");
  const words = reason?.[1]?.replaceAll(reasonPlaceholderPattern, "") ?? "";
  return reasonWordPattern.test(words);
}

function isSkippedFunctionReach(node: ts.Node): boolean {
  if (ts.isImportSpecifier(node)) {
    return (
      !node.isTypeOnly &&
      !node.parent.parent.isTypeOnly &&
      skippedTestFunctions.has(node.propertyName?.text ?? node.name.text)
    );
  }
  return (
    ts.isIdentifier(node) &&
    skippedTestFunctions.has(node.text) &&
    (ts.isCallExpression(node.parent) ||
      ts.isPropertyAccessExpression(node.parent)) &&
    node.parent.expression === node
  );
}

function findUnstatedSkipLines(file: string, text: string): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const lines = propertyReadHits(sourceFile, skipReach).flatMap((use) =>
    use.kind === "member" && statesSkipReason(use.access) ? [] : [use.line],
  );
  return sortedUnique([
    ...lines,
    ...linesWhere(sourceFile, isSkippedFunctionReach),
  ]);
}

export type TestPatternListSet = {
  readonly processExitOwnerEntries: readonly string[];
  readonly processExitPatternList: readonly string[];
  readonly bunSleepPatternList: readonly string[];
  readonly testApiOwnerEntries: readonly string[];
  readonly mockModulePatternList: readonly string[];
  readonly promiseRaceOwnerEntries: readonly string[];
  readonly promiseRacePatternList: readonly string[];
  readonly committedOnlyPatternList: readonly string[];
  readonly skipReasonPatternList: readonly string[];
  readonly builtModuleLoadsPatternList: readonly string[];
  readonly awaitedAsyncExpectsPatternList: readonly string[];
};

export function buildTestPatternRules(
  lists: TestPatternListSet,
): readonly PatternRule[] {
  return [
    {
      id: "process-exit",
      listName: "processExitPatternList",
      permanentListName: "processExitOwnerEntries",
      scope: "code",
      match: { kind: "file", findLines: findProcessExitLines },
      permanentEntries: lists.processExitOwnerEntries,
      allowedEntries: lists.processExitPatternList,
      rule: "No file in src/ or tests/ calls process.exit or process.reallyExit, reaches them through an alias, destructuring, a computed member or node:process, or lets process escape into a value; the kernel's runProcess, started from src/cli.ts, owns the exit.",
      repair:
        "set process.exitCode and return, so pending writes flush and the test runner keeps running; a child script entry ends by returning from its main function.",
    },
    {
      id: "bun-sleep",
      listName: "bunSleepPatternList",
      scope: "tests-tree",
      match: { kind: "file", findLines: findBunSleepLines },
      permanentEntries: [],
      allowedEntries: lists.bunSleepPatternList,
      rule: "No file in tests/ reaches Bun.sleep or Bun.sleepSync, by member, alias, destructuring, computed member or the bun module.",
      repair:
        "wait on the event the test is about (a ready file, a barrier or the process exit), bounded through boundedWait in the bounded-wait owner tests/support/bounded-wait.ts.",
    },
    {
      id: "mock-module",
      listName: "mockModulePatternList",
      permanentListName: "testApiOwnerEntries",
      scope: "tests-tree",
      match: { kind: "file", findLines: findMockModuleLines },
      permanentEntries: lists.testApiOwnerEntries,
      allowedEntries: lists.mockModulePatternList,
      rule: "No file in tests/ replaces a module with mock.module or vi.mock: the replacement outlives mock.restore() and leaks into every later test file in the same process. Only the template's test output wrapper, tests/support/quiet-test-output.ts, may.",
      repair:
        "pass the volatile dependency in through a seam from the test's wiring point instead of replacing its module.",
    },
    {
      id: "promise-race",
      listName: "promiseRacePatternList",
      permanentListName: "promiseRaceOwnerEntries",
      scope: "code",
      match: { kind: "file", findLines: findPromiseRaceLines },
      permanentEntries: lists.promiseRaceOwnerEntries,
      allowedEntries: lists.promiseRacePatternList,
      rule: "Promise.race abandons the losing work without stopping it, so it lives only in the bounded-wait owner tests/support/bounded-wait.ts, whose boundedWait clears its timer and names the limit when it runs out.",
      repair:
        "wait through the bounded-wait owner, or pass an AbortSignal into the work and await its settlement after the bound.",
    },
    {
      id: "committed-only",
      listName: "committedOnlyPatternList",
      permanentListName: "testApiOwnerEntries",
      scope: "tests-tree",
      match: { kind: "file", findLines: findCommittedOnlyLines },
      permanentEntries: lists.testApiOwnerEntries,
      allowedEntries: lists.committedOnlyPatternList,
      rule: "No file in tests/ outside the template's test API wrapper tests/support/quiet-test-output.ts commits test.only, it.only or describe.only, or reaches .only through an alias, destructuring or computed member: under --only the rest of the suite stops running.",
      repair: "delete .only before committing.",
    },
    {
      id: "skip-reason",
      listName: "skipReasonPatternList",
      permanentListName: "testApiOwnerEntries",
      scope: "tests-tree",
      match: { kind: "file", findLines: findUnstatedSkipLines },
      permanentEntries: lists.testApiOwnerEntries,
      allowedEntries: lists.skipReasonPatternList,
      rule: 'Outside the template\'s test API wrapper tests/support/quiet-test-output.ts, every .skip, .todo, .skipIf, .todoIf or .if registration in tests/ ends its literal title with "[skip: <reason>]", so the run output names why it did not run; xtest, xit and xdescribe are refused.',
      repair:
        'end the title with "[skip: <reason>]", for example "reads the firmlink [skip: macOS only]".',
    },
    {
      id: "built-module-loads",
      listName: "builtModuleLoadsPatternList",
      scope: "tests-tree",
      match: { kind: "file", findLines: findBuiltLoadLines },
      permanentEntries: [],
      allowedEntries: lists.builtModuleLoadsPatternList,
      rule: "No file in tests/ loads a module or a global by a built name (import() or require() of a non-literal, import x = require(non-literal), process.getBuiltinModule(non-literal), createRequire, globalThis[name]), since no gate can see what it reaches.",
      repair:
        "import the module by a literal specifier, or read the global by its literal name.",
    },
    {
      id: "awaited-async-expects",
      listName: "awaitedAsyncExpectsPatternList",
      scope: "tests-tree",
      match: { kind: "file", findLines: findUnawaitedAsyncExpectLines },
      permanentEntries: [],
      allowedEntries: lists.awaitedAsyncExpectsPatternList,
      rule: "Every expect(...).resolves or expect(...).rejects assertion in tests/ is awaited, returned from a test callback, or passed through an awaited or returned Promise.all: bun-types gives its matchers a void type, so no-floating-promises cannot see one left floating, and the test passes before it settles. Promise.allSettled never rejects, so it swallows a failing assertion.",
      repair:
        "await the assertion, return it from the test body, or collect several with await Promise.all(...), never Promise.allSettled.",
    },
  ];
}
