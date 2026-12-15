import ts from "typescript";
import { lineNumberOf, parseTsSource } from "./pattern-lists.ts";
import { sortedUnique } from "./pattern-list-source-checks.ts";

const failureKinds = new Set<string>([
  "refused",
  "precondition",
  "precondition-unmet",
  "unavailable",
  "unconfirmed",
  "unreadable",
  "refuse",
  "problem",
  "owner-required",
  "held",
  "unresolved",
  "store-refused",
  "erasure-refused",
  "batch-refused",
  "epoch-stale",
  "target-changed",
  "surface-fault",
  "ineligible",
  "blocked",
]);

const refusalFunctionName = /Refusal(For|Text|Message)?$|^refusal[A-Z]/;
const successCause = /success|succeeded/i;
const textCarrierName =
  /(message|detail|repair|reason|normalized|summary|prefix|suffix|text)$/i;

type TextVerdict = "repair" | "none" | "dynamic";

export function objectPropertyInitializer(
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
    if (
      ts.isShorthandPropertyAssignment(property) &&
      property.name.text === name
    ) {
      return property.name;
    }
  }
  return undefined;
}

export function unwrapAs(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function literalParts(node: ts.Expression): readonly string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return [node.text];
  }
  if (ts.isTemplateExpression(node)) {
    return [
      node.head.text,
      ...node.templateSpans.map((span) => span.literal.text),
    ];
  }
  return [];
}

function calleeName(call: ts.CallExpression): string {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return "";
}

function carriesText(node: ts.Expression): boolean {
  if (ts.isIdentifier(node)) return textCarrierName.test(node.text);
  if (ts.isPropertyAccessExpression(node)) {
    return textCarrierName.test(node.name.text);
  }
  if (!ts.isCallExpression(node)) return false;
  const name = calleeName(node);
  return refusalFunctionName.test(name) || /repair|text$/i.test(name);
}

function isAssignmentOperator(kind: ts.SyntaxKind): boolean {
  return (
    kind === ts.SyntaxKind.EqualsToken || kind === ts.SyntaxKind.PlusEqualsToken
  );
}

export function sameFileVariableInitializers(
  sourceFile: ts.SourceFile,
  constOnly: boolean,
): ReadonlyMap<string, ts.Expression> {
  const values = new Map<string, ts.Expression>();
  const disqualified = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      const isConst =
        ts.isVariableDeclarationList(node.parent) &&
        (node.parent.flags & ts.NodeFlags.Const) !== 0;
      if (
        values.has(name) ||
        node.initializer === undefined ||
        (constOnly && !isConst)
      ) {
        disqualified.add(name);
      } else {
        values.set(name, node.initializer);
      }
    } else if (
      ts.isBinaryExpression(node) &&
      isAssignmentOperator(node.operatorToken.kind) &&
      ts.isIdentifier(node.left)
    ) {
      disqualified.add(node.left.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  for (const name of disqualified) {
    values.delete(name);
  }
  return values;
}

function repairNamesOf(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer !== undefined &&
      literalParts(unwrapAs(node.initializer)).some((part) =>
        part.includes("Repair:"),
      )
    ) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

function conditionalVerdict(sides: readonly TextVerdict[]): TextVerdict {
  if (sides.includes("none")) return "none";
  return sides.includes("dynamic") ? "dynamic" : "repair";
}

function templateVerdict(
  node: ts.TemplateExpression,
  repairNames: ReadonlySet<string>,
  variables: ReadonlyMap<string, ts.Expression>,
  visiting: ReadonlySet<string>,
): TextVerdict | undefined {
  const spans = node.templateSpans.map((span) => span.expression);
  if (spans.some((span) => ts.isIdentifier(span) && repairNames.has(span.text)))
    return "repair";
  if (
    spans.some((span) => {
      if (!ts.isIdentifier(span) || visiting.has(span.text)) return false;
      const resolved = variables.get(span.text);
      if (resolved === undefined) return false;
      const nextVisiting = new Set(visiting);
      nextVisiting.add(span.text);
      return (
        textVerdict(resolved, repairNames, variables, nextVisiting) === "repair"
      );
    })
  ) {
    return "repair";
  }
  if (!spans.some(carriesText)) return undefined;
  return literalParts(node).join("").includes("Repair:") ? "repair" : "dynamic";
}

function textVerdict(
  node: ts.Expression,
  repairNames: ReadonlySet<string>,
  variables: ReadonlyMap<string, ts.Expression>,
  visiting: ReadonlySet<string> = new Set<string>(),
): TextVerdict {
  const unwrapped = unwrapAs(node);
  if (ts.isConditionalExpression(unwrapped)) {
    return conditionalVerdict([
      textVerdict(unwrapped.whenTrue, repairNames, variables, visiting),
      textVerdict(unwrapped.whenFalse, repairNames, variables, visiting),
    ]);
  }
  if (ts.isIdentifier(unwrapped) && !visiting.has(unwrapped.text)) {
    const resolved = variables.get(unwrapped.text);
    if (resolved !== undefined) {
      const nextVisiting = new Set(visiting);
      nextVisiting.add(unwrapped.text);
      return textVerdict(resolved, repairNames, variables, nextVisiting);
    }
  }
  const template = ts.isTemplateExpression(unwrapped)
    ? templateVerdict(unwrapped, repairNames, variables, visiting)
    : undefined;
  if (template !== undefined) return template;
  const parts = literalParts(unwrapped);
  if (parts.length === 0) return "dynamic";
  return parts.join("").includes("Repair:") ? "repair" : "none";
}

function importsWikiRefused(file: string, sourceFile: ts.SourceFile): boolean {
  if (file === "src/shared/wiki-command.ts") return true;
  return sourceFile.statements.some((statement) => {
    if (!ts.isImportDeclaration(statement)) return false;
    if (!ts.isStringLiteral(statement.moduleSpecifier)) return false;
    if (!statement.moduleSpecifier.text.endsWith("wiki-command.ts"))
      return false;
    const bindings = statement.importClause?.namedBindings;
    return (
      bindings !== undefined &&
      ts.isNamedImports(bindings) &&
      bindings.elements.some((element) => element.name.text === "refused")
    );
  });
}

function functionNameOf(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node)) return node.name?.text;
  const parent = node.parent;
  if (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isVariableDeclaration(parent) &&
    ts.isIdentifier(parent.name)
  ) {
    return parent.name.text;
  }
  return undefined;
}

function enclosingFunctionName(node: ts.Node): string | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current !== undefined && !ts.isFunctionLike(current)) {
    current = current.parent;
  }
  return current === undefined ? undefined : functionNameOf(current);
}

type RefusalTextMatch = {
  readonly expression: ts.Expression;
  readonly resolveVariables: boolean;
};

type RefusalTextReader = (
  node: ts.Node,
  context: {
    readonly wikiRefused: boolean;
    readonly sourceFile: ts.SourceFile;
  },
) => RefusalTextMatch | undefined;

const refusedCallText: RefusalTextReader = (node, context) => {
  if (
    !context.wikiRefused ||
    !ts.isCallExpression(node) ||
    calleeName(node) !== "refused" ||
    !ts.isIdentifier(node.expression)
  ) {
    return undefined;
  }
  const argument = node.arguments[0];
  return argument === undefined
    ? undefined
    : { expression: argument, resolveVariables: true };
};

const failureObjectText: RefusalTextReader = (node) => {
  if (!ts.isObjectLiteralExpression(node)) return undefined;
  const kind = objectPropertyInitializer(node, "kind");
  if (kind === undefined) return undefined;
  const unwrappedKind = unwrapAs(kind);
  if (!ts.isStringLiteral(unwrappedKind)) return undefined;
  if (!failureKinds.has(unwrappedKind.text)) return undefined;
  const message = objectPropertyInitializer(node, "message");
  return message === undefined
    ? undefined
    : { expression: message, resolveVariables: true };
};

const resultBodyText: RefusalTextReader = (node, context) => {
  if (!ts.isCallExpression(node) || calleeName(node) !== "result")
    return undefined;
  if (!ts.isPropertyAccessExpression(node.expression)) return undefined;
  const [cause, body] = node.arguments;
  if (cause === undefined || body === undefined) return undefined;
  const unwrappedBody = unwrapAs(body);
  if (!ts.isObjectLiteralExpression(unwrappedBody)) return undefined;
  if (successCause.test(cause.getText(context.sourceFile))) return undefined;
  const message = objectPropertyInitializer(unwrappedBody, "message");
  return message === undefined
    ? undefined
    : { expression: message, resolveVariables: true };
};

const refusalReturnText: RefusalTextReader = (node) =>
  ts.isReturnStatement(node) &&
  node.expression !== undefined &&
  refusalFunctionName.test(enclosingFunctionName(node) ?? "")
    ? { expression: node.expression, resolveVariables: false }
    : undefined;

const assertThrowText: RefusalTextReader = (node) => {
  if (!ts.isThrowStatement(node) || !ts.isNewExpression(node.expression))
    return undefined;
  const created = node.expression;
  if (!ts.isIdentifier(created.expression)) return undefined;
  if (created.expression.text !== "Error") return undefined;
  if (!/^assert[A-Z]/.test(enclosingFunctionName(node) ?? "")) {
    return undefined;
  }
  const argument = created.arguments?.[0];
  return argument === undefined
    ? undefined
    : { expression: argument, resolveVariables: true };
};

const refusalTextReaders: readonly RefusalTextReader[] = [
  refusedCallText,
  failureObjectText,
  resultBodyText,
  refusalReturnText,
  assertThrowText,
];

export function findRefusalMessageWithoutRepairLines(
  file: string,
  text: string,
): readonly number[] {
  const sourceFile = parseTsSource(file, text);
  const repairNames = repairNamesOf(sourceFile);
  const variables = sameFileVariableInitializers(sourceFile, false);
  const context = {
    wikiRefused: importsWikiRefused(file, sourceFile),
    sourceFile,
  };
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    for (const read of refusalTextReaders) {
      const refusal = read(node, context);
      if (
        refusal !== undefined &&
        textVerdict(
          refusal.expression,
          repairNames,
          refusal.resolveVariables
            ? variables
            : new Map<string, ts.Expression>(),
        ) === "none"
      ) {
        lines.push(lineNumberOf(sourceFile, refusal.expression));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sortedUnique(lines);
}
